const os = require('node:os');
const { Pool } = require('pg');
const { createAuthClient } = require('./src/auth-client');
const { createNotificationStore } = require('./src/notification-store');
const { createNotificationServer } = require('./src/server');
const { startRabbitConsumer } = require('./src/rabbit-consumer');
const { startBroadcastBus } = require('./src/broadcast-bus');

const PORT = Number(process.env.PORT || 8083);
const INSTANCE = process.env.INSTANCE_NAME || os.hostname();
// Atraso artificial antes do ack, usado apenas na demonstração de reentrega.
const PROCESSING_DELAY_MS = Number(process.env.NOTIFICATION_PROCESSING_DELAY_MS || 0);
// Tentativas antes de mandar o evento para a DLQ, e intervalo entre elas.
const MAX_ATTEMPTS = Number(process.env.NOTIFICATION_MAX_ATTEMPTS || 3);
const RETRY_DELAY_MS = Number(process.env.NOTIFICATION_RETRY_DELAY_MS || 2000);
// Usado só pela demo da DLQ: eventos cujo texto contém este marcador falham sempre.
const FAIL_ON_TEXT = process.env.NOTIFICATION_FAIL_ON_TEXT || '';
const RABBITMQ_URL = process.env.RABBITMQ_URL || `amqp://${process.env.RABBITMQ_USER || 'guest'}:${process.env.RABBITMQ_PASSWORD || 'guest'}@${process.env.RABBITMQ_HOST || 'localhost'}:${process.env.RABBITMQ_PORT || 5672}`;
const authClient = createAuthClient({
    url: process.env.AUTH_URL || 'http://localhost:8081/api/auth/validate'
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
// Conexões ociosas derrubadas pelo banco (ex.: failover) não devem encerrar o processo.
pool.on('error', (error) => {
    console.error(`[Notification ${INSTANCE}] Conexão com o banco perdida:`, error.message);
});
const notificationStore = createNotificationStore(pool);
const notificationServer = createNotificationServer({
    authClient,
    notificationStore,
    allowedOrigins: (process.env.WS_ALLOWED_ORIGINS || '')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
});

const server = notificationServer.server.listen(PORT, () => {
    console.log(`Notification Service (${INSTANCE}) rodando na porta ${PORT}`);
});

// Saúde do broker = consumidor da fila de trabalho E barramento de broadcast conectados.
const brokerState = { consumer: false, bus: false };
function updateBrokerState(part, ready) {
    brokerState[part] = ready;
    notificationServer.setBrokerReady(brokerState.consumer && brokerState.bus);
}

// Evita entregar duas vezes o mesmo evento aos clientes desta instância
// (a fila garante entrega "pelo menos uma vez", então reentregas podem ocorrer).
const recentEventIds = new Set();
function alreadyDelivered(eventId) {
    if (recentEventIds.has(eventId)) return true;
    recentEventIds.add(eventId);
    if (recentEventIds.size > 1000) recentEventIds.delete(recentEventIds.values().next().value);
    return false;
}

const bus = startBroadcastBus({
    url: RABBITMQ_URL,
    onBroadcast: async (event) => {
        if (!event?.eventId || alreadyDelivered(event.eventId)) return;
        const memberIds = await notificationStore.listChannelMemberIds(event.data.channelId);
        notificationServer.broadcast(event, memberIds);
    },
    onConnectionChange: (ready) => updateBrokerState('bus', ready)
});

const stopConsumer = startRabbitConsumer({
    url: RABBITMQ_URL,
    maxAttempts: MAX_ATTEMPTS,
    retryDelayMs: RETRY_DELAY_MS,
    onEvent: async (event, { redelivered, attempts = 1 } = {}) => {
        console.log(`[Notification ${INSTANCE}] Evento ${event.eventId} recebido da fila${redelivered ? ' (REENTREGA)' : ''} (tentativa ${attempts}/${MAX_ATTEMPTS})`);
        if (FAIL_ON_TEXT && event.data.text.includes(FAIL_ON_TEXT)) {
            throw new Error(`falha simulada: texto contém '${FAIL_ON_TEXT}'`);
        }
        if (PROCESSING_DELAY_MS > 0) {
            console.log(`[Notification ${INSTANCE}] Processando por ${PROCESSING_DELAY_MS} ms antes do ack...`);
            await new Promise((resolve) => setTimeout(resolve, PROCESSING_DELAY_MS));
        }
        await bus.publish(event);
        console.log(`[Notification ${INSTANCE}] Evento ${event.eventId} distribuído e confirmado (ack)`);
    },
    onConnectionChange: (ready) => updateBrokerState('consumer', ready)
});

async function shutdown() {
    await stopConsumer();
    await bus.stop();
    await notificationServer.close();
    await pool.end();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
