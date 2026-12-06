/**
 * Leitura centralizada das variáveis de ambiente. Função pura (recebe `env`)
 * para poder ser testada sem alterar process.env.
 */
const os = require('node:os');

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
    return {
        port: toNumber(env.PORT, 8083),
        instanceName: env.INSTANCE_NAME || os.hostname(),
        db: {
            host: env.DB_HOST || 'localhost',
            port: toNumber(env.DB_PORT, 5432),
            database: env.DB_NAME || 'communication',
            user: env.DB_USER || 'postgres',
            password: env.DB_PASSWORD || 'postgres',
            max: toNumber(env.DB_POOL_MAX, 10),
            connectionTimeoutMillis: 5000
        },
        authUrl: env.AUTH_URL || 'http://localhost:8081/api/auth/validate',
        rabbitmqUrl: env.RABBITMQ_URL
            || `amqp://${env.RABBITMQ_USER || 'guest'}:${env.RABBITMQ_PASSWORD || 'guest'}@${env.RABBITMQ_HOST || 'localhost'}:${env.RABBITMQ_PORT || 5672}`,
        // Origens aceitas no handshake WebSocket. Vazio = qualquer origem.
        allowedOrigins: splitList(env.WS_ALLOWED_ORIGINS),
        processing: {
            // Atraso artificial antes do ack, usado apenas na demonstração de reentrega.
            delayMs: toNumber(env.NOTIFICATION_PROCESSING_DELAY_MS, 0),
            // Tentativas antes de mandar o evento para a DLQ, e intervalo entre elas.
            maxAttempts: toNumber(env.NOTIFICATION_MAX_ATTEMPTS, 3),
            retryDelayMs: toNumber(env.NOTIFICATION_RETRY_DELAY_MS, 2000),
            // Usado só pela demo da DLQ: eventos cujo texto contém este marcador falham sempre.
            failOnText: env.NOTIFICATION_FAIL_ON_TEXT || ''
        }
    };
}

module.exports = { loadConfig };
