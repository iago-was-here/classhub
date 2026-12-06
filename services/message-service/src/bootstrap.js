/**
 * Composition root: cria a infraestrutura (banco, RabbitMQ, eleição, relógio),
 * injeta as dependências na aplicação HTTP e cuida do encerramento gracioso.
 */
const path = require('node:path');
const { createAuthClient } = require('./clients/auth-client');
const { createBullyCoordinator } = require('./distributed/bully-election');
const { LamportClock } = require('./distributed/lamport-clock');
const { createPeerNotifier } = require('./distributed/peer-notifier');
const { createApp } = require('./http/app');
const { createPools, runMigrations } = require('./infra/db');
const { startOutboxPublisher } = require('./messaging/outbox-publisher');
const { createMessageStore } = require('./repositories');

const MIGRATIONS_PATH = path.join(__dirname, '..', 'migrations');

async function start(config, { log = console } = {}) {
    const db = createPools(config, log);

    try {
        await runMigrations(db.pool, MIGRATIONS_PATH);
    } catch (error) {
        await db.end().catch(() => {});
        throw error;
    }

    const electionCoordinator = createBullyCoordinator({
        nodeId: config.nodeId,
        instanceId: config.instanceId,
        peers: config.peerNodes,
        ...config.election,
        log
    });

    const app = createApp({
        authClient: createAuthClient({ url: config.authUrl }),
        messageStore: createMessageStore(db.pool, { readPool: db.readPool, log }),
        instanceId: config.instanceId,
        lamportClock: new LamportClock(),
        peerNotifier: createPeerNotifier({ instanceId: config.instanceId, peerUrls: config.peerUrls, log }),
        electionCoordinator,
        log
    });

    const server = app.listen(config.port, () => {
        log.log(`Message Service (${config.instanceId}, nodeId=${config.nodeId}) rodando na porta ${config.port}`);
        electionCoordinator.start();
    });

    // O outbox só é publicado pela instância líder (Bully); o advisory lock cobre
    // as janelas de transição de liderança.
    const stopPublisher = startOutboxPublisher(db.pool, {
        url: config.rabbitmqUrl,
        instanceId: config.instanceId,
        isLeader: () => electionCoordinator.getState().isLeader,
        log
    });

    let shuttingDown = false;
    async function shutdown() {
        if (shuttingDown) return;
        shuttingDown = true;
        electionCoordinator.stop();
        await stopPublisher();
        await new Promise((resolve) => server.close(() => resolve()));
        await db.end();
    }

    return { server, shutdown };
}

module.exports = { start };
