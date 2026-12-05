const amqp = require('amqplib');

const QUEUE_NAME = 'notifications.message-created.v1';

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isMessageEvent(event) {
    return Boolean(
        event &&
        typeof event.eventId === 'string' &&
        event.type === 'message.created.v1' &&
        event.data &&
        typeof event.data.channelId === 'string' &&
        typeof event.data.id === 'string' &&
        typeof event.data.authorId === 'string' &&
        typeof event.data.text === 'string'
    );
}

function startRabbitConsumer({
    url,
    onEvent,
    onConnectionChange = () => {},
    connect = amqp.connect,
    retryDelayMs = 3000
}) {
    let stopping = false;
    let connection;
    let channel;

    async function consumeMessage(message) {
        if (!message) return;
        let event;
        try {
            event = JSON.parse(message.content.toString());
        } catch (error) {
            console.error('[Notification Service] Evento JSON inválido descartado');
            channel.ack(message);
            return;
        }

        if (!isMessageEvent(event)) {
            console.error('[Notification Service] Evento incompatível descartado');
            channel.ack(message);
            return;
        }

        // Guarda o canal da entrega: se a conexão cair durante o processamento,
        // o RabbitMQ reentrega a mensagem e o ack/nack antigo deve ser ignorado.
        const deliveryChannel = channel;
        try {
            await onEvent(event, { redelivered: Boolean(message.fields?.redelivered) });
            deliveryChannel.ack(message);
        } catch (error) {
            console.error('[Notification Service] Falha ao distribuir evento:', error.message);
            await delay(retryDelayMs);
            try {
                deliveryChannel.nack(message, false, true);
            } catch (nackError) {
                // Canal já fechado: o broker reentrega a mensagem sozinho.
            }
        }
    }

    async function run() {
        while (!stopping) {
            try {
                connection = await connect(url);
                connection.on('error', () => {});
                channel = await connection.createChannel();
                channel.on('error', () => {});
                await channel.assertQueue(QUEUE_NAME, { durable: true });
                await channel.prefetch(100);
                onConnectionChange(true);

                await new Promise((resolve, reject) => {
                    const disconnected = () => resolve();
                    connection.once('close', disconnected);
                    channel.once('close', disconnected);
                    channel.consume(QUEUE_NAME, consumeMessage, { noAck: false }).catch(reject);
                });
            } catch (error) {
                if (!stopping) {
                    console.error('[Notification Service] RabbitMQ indisponível:', error.message);
                }
            } finally {
                onConnectionChange(false);
                await channel?.close().catch(() => {});
                await connection?.close().catch(() => {});
                channel = undefined;
                connection = undefined;
            }

            if (!stopping) await delay(retryDelayMs);
        }
    }

    const worker = run();
    return async () => {
        stopping = true;
        await channel?.close().catch(() => {});
        await connection?.close().catch(() => {});
        await worker;
    };
}

module.exports = { QUEUE_NAME, isMessageEvent, startRabbitConsumer };