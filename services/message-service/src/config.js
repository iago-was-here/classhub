/**
 * Leitura centralizada das variáveis de ambiente. Função pura (recebe `env`)
 * para poder ser testada sem alterar process.env.
 */
const os = require('node:os');
const { parseNodeId, parsePeerNodes } = require('./distributed/bully-election');

function toNumber(value, fallback) {
    return Number(value || fallback);
}

function splitList(value) {
    return String(value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

function loadConfig(env = process.env) {
    const instanceId = env.INSTANCE_ID || os.hostname();
    const db = {
        host: env.DB_HOST || 'localhost',
        port: toNumber(env.DB_PORT, 5432),
        database: env.DB_NAME || 'communication',
        user: env.DB_USER || 'postgres',
        password: env.DB_PASSWORD || 'postgres',
        max: toNumber(env.DB_POOL_MAX, 10),
        connectionTimeoutMillis: 5000
    };

    return {
        port: toNumber(env.PORT, 8082),
        instanceId,
        nodeId: parseNodeId(env.NODE_ID, instanceId),
        peerUrls: splitList(env.PEER_URLS),
        peerNodes: parsePeerNodes({
            peerNodesEnv: env.PEER_NODES || '',
            peerUrlsEnv: env.PEER_URLS || ''
        }),
        db,
        // Réplica de leitura (histórico de mensagens). Sem DB_READ_HOST, tudo fica no primário.
        readDb: env.DB_READ_HOST
            ? {
                ...db,
                host: env.DB_READ_HOST,
                port: toNumber(env.DB_READ_PORT || env.DB_PORT, 5432),
                connectionTimeoutMillis: 2000
            }
            : null,
        authUrl: env.AUTH_URL || 'http://localhost:8081/api/auth/validate',
        rabbitmqUrl: env.RABBITMQ_URL
            || `amqp://${env.RABBITMQ_USER || 'guest'}:${env.RABBITMQ_PASSWORD || 'guest'}@${env.RABBITMQ_HOST || 'localhost'}:${env.RABBITMQ_PORT || 5672}`,
        election: {
            heartbeatIntervalMs: toNumber(env.ELECTION_HEARTBEAT_INTERVAL_MS, 1000),
            electionTimeoutMs: toNumber(env.ELECTION_TIMEOUT_MS, 3000),
            requestTimeoutMs: toNumber(env.ELECTION_REQUEST_TIMEOUT_MS, 800),
            coordinatorTimeoutMs: toNumber(env.ELECTION_COORDINATOR_TIMEOUT_MS, 2000)
        }
    };
}

module.exports = { loadConfig };
