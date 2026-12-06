/**
 * Composition root: cria a infraestrutura (banco, RabbitMQ, servidor HTTP/WS),
 * liga as peças e cuida do encerramento gracioso.
 *
 * Fluxo de um evento:
 *   fila durável (1 instância recebe) -> event-processor -> fanout
 *   notifications.broadcast.v1 (todas as instâncias) -> channel-delivery
 *   -> clientes WebSocket que são membros do canal.
 */
const { createAuthClient } = require('./clients/auth-client');
const { createNotificationServer } = require('./http/server');
const { createPool } = require('./infra/db');
const { startBroadcastBus } = require('./messaging/broadcast-bus');
const { startWorkQueueConsumer } = require('./messaging/work-queue-consumer');
const { createChannelMemberRepository } = require('./repositories/channel-member-repository');
const { createChannelDelivery } = require('./services/channel-delivery');
const { createEventProcessor } = require('./services/event-processor');

async function start(config, {
    log = console,
    connect // opcional: substitui amqp.connect nos testes
} = {}) {
    const { instanceName } = config;
    const pool = createPool(config.db, { instanceName, log });
    const channelMembers = createChannelMemberRepository(pool);

    const notificationServer = createNotificationServer({
        authClient: createAuthClient({ url: config.authUrl }),
        channelMembers,
        allowedOrigins: config.allowedOrigins,
        log
    });

    await new Promise((resolve, reject) => {
        notificationServer.server.once('error', reject);
        notificationServer.server.listen(config.port, () => {
            notificationServer.server.off('error', reject);
            log.log(`Notification Service (${instanceName}) rodando na porta ${config.port}`);
            resolve();
        });
    }).catch(async (error) => {
        await notificationServer.close().catch(() => {});
        await pool.end().catch(() => {});
        throw error;
    });

    // Saúde do broker = consumidor da fila de trabalho E barramento de broadcast conectados.
    const brokerState = { consumer: false, bus: false };
    function updateBrokerState(part, ready) {
        brokerState[part] = ready;
        notificationServer.setBrokerReady(brokerState.consumer && brokerState.bus);
    }

    const connectOption = connect ? { connect } : {};

    const broadcastBus = startBroadcastBus({
        url: config.rabbitmqUrl,
        onBroadcast: createChannelDelivery({
            channelMembers,
            clientHub: { broadcast: notificationServer.broadcast }
        }),
        onConnectionChange: (ready) => updateBrokerState('bus', ready),
        log,
        ...connectOption
    });

    const stopConsumer = startWorkQueueConsumer({
        url: config.rabbitmqUrl,
        maxAttempts: config.processing.maxAttempts,
        retryDelayMs: config.processing.retryDelayMs,
        onEvent: createEventProcessor({
            broadcastBus,
            instanceName,
            maxAttempts: config.processing.maxAttempts,
            processingDelayMs: config.processing.delayMs,
            failOnText: config.processing.failOnText,
            log
        }),
        onConnectionChange: (ready) => updateBrokerState('consumer', ready),
        log,
        ...connectOption
    });

    let shuttingDown = null;
    function shutdown() {
        // Idempotente: SIGINT seguido de SIGTERM não encerra os recursos duas vezes.
        if (!shuttingDown) {
            shuttingDown = (async () => {
                await stopConsumer();
                await broadcastBus.stop();
                await notificationServer.close();
                await pool.end();
            })();
        }
        return shuttingDown;
    }

    return { server: notificationServer.server, shutdown };
}

module.exports = { start };
