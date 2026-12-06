const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Pool } = require('pg');
const { createApp } = require('./src/http/app');
const { createAuthClient } = require('./src/clients/auth-client');
const { createBullyCoordinator, parseNodeId, parsePeerNodes } = require('./src/distributed/bully-election');
const { LamportClock } = require('./src/distributed/lamport-clock');
const { createPeerNotifier } = require('./src/distributed/peer-notifier');
const { createMessageStore } = require('./src/repositories');
const { startOutboxPublisher } = require('./src/messaging/outbox-publisher');

const PORT = Number(process.env.PORT || 8082);
const INSTANCE_ID = process.env.INSTANCE_ID || os.hostname();
const NODE_ID = parseNodeId(process.env.NODE_ID, INSTANCE_ID);
const PEER_URLS = (process.env.PEER_URLS || '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
const PEER_NODES = parsePeerNodes({
    peerNodesEnv: process.env.PEER_NODES || '',
    peerUrlsEnv: process.env.PEER_URLS || ''
});
const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME || 'communication',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
    max: Number(process.env.DB_POOL_MAX || 10),
    connectionTimeoutMillis: 5000
});
// Pool de leitura na réplica, usado só para o histórico de mensagens.
// Sem DB_READ_HOST, todas as leituras ficam no primário.
const readPool = process.env.DB_READ_HOST
    ? new Pool({
        host: process.env.DB_READ_HOST,
        port: Number(process.env.DB_READ_PORT || process.env.DB_PORT || 5432),
        database: process.env.DB_NAME || 'communication',
        user: process.env.DB_USER || 'postgres',
        password: process.env.DB_PASSWORD || 'postgres',
        max: Number(process.env.DB_POOL_MAX || 10),
        connectionTimeoutMillis: 2000
    })
    : pool;
// Conexões ociosas derrubadas pelo banco (ex.: failover) não devem encerrar o processo.
pool.on('error', (error) => {
    console.error('[Message Service] Conexão com o banco perdida:', error.message);
});
if (readPool !== pool) {
    readPool.on('error', (error) => {
        console.error('[Message Service] Conexão com a réplica perdida:', error.message);
    });
}

async function start() {
    const migrationsPath = path.join(__dirname, 'migrations');
    const migrationFiles = (await fs.readdir(migrationsPath))
        .filter((file) => file.endsWith('.sql'))
        .sort();
    for (const migrationFile of migrationFiles) {
        const migration = await fs.readFile(path.join(migrationsPath, migrationFile), 'utf8');
        await pool.query(migration);
    }

    const lamportClock = new LamportClock();
    const peerNotifier = createPeerNotifier({
        instanceId: INSTANCE_ID,
        peerUrls: PEER_URLS
    });
    const electionCoordinator = createBullyCoordinator({
        nodeId: NODE_ID,
        instanceId: INSTANCE_ID,
        peers: PEER_NODES,
        heartbeatIntervalMs: Number(process.env.ELECTION_HEARTBEAT_INTERVAL_MS || 1000),
        electionTimeoutMs: Number(process.env.ELECTION_TIMEOUT_MS || 3000),
        requestTimeoutMs: Number(process.env.ELECTION_REQUEST_TIMEOUT_MS || 800),
        coordinatorTimeoutMs: Number(process.env.ELECTION_COORDINATOR_TIMEOUT_MS || 2000)
    });

    const app = createApp({
        authClient: createAuthClient({
            url: process.env.AUTH_URL || 'http://localhost:8081/api/auth/validate'
        }),
        messageStore: createMessageStore(pool, { readPool }),
        instanceId: INSTANCE_ID,
        lamportClock,
        peerNotifier,
        electionCoordinator
    });
    const server = app.listen(PORT, () => {
        console.log(`Message Service (${INSTANCE_ID}, nodeId=${NODE_ID}) rodando na porta ${PORT}`);
        electionCoordinator.start();
    });
    const stopPublisher = startOutboxPublisher(pool, {
        url: process.env.RABBITMQ_URL || `amqp://${process.env.RABBITMQ_USER || 'guest'}:${process.env.RABBITMQ_PASSWORD || 'guest'}@${process.env.RABBITMQ_HOST || 'localhost'}:${process.env.RABBITMQ_PORT || 5672}`,
        instanceId: INSTANCE_ID,
        isLeader: () => electionCoordinator.getState().isLeader
    });

    async function shutdown() {
        electionCoordinator.stop();
        await stopPublisher();
        server.close();
        await pool.end();
        if (readPool !== pool) await readPool.end();
    }

    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
}

start().catch(async (error) => {
    console.error('[Message Service] Falha ao iniciar:', error.message);
    await pool.end();
    process.exitCode = 1;
});