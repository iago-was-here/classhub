const amqp = require('amqplib');

const QUEUE_NAME = 'notifications.message-created.v1';
// Fila de mensagens mortas (dead letter queue): recebe eventos inválidos e
// eventos que falharam em todas as tentativas, para análise posterior sem
// bloquear a fila principal.
const DEAD_LETTER_QUEUE = `${QUEUE_NAME}.dlq`;
const ATTEMPTS_HEADER = 'x-attempts';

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
    retryDelayMs = 3000,
    maxAttempts = 3,
    log = console
}) {
    let stopping = false;
    let connection;
    let channel;

    function deadLetter(deliveryChannel, message, reason, attempts) {
        const headers = { ...(message.properties?.headers || {}) };
        headers[ATTEMPTS_HEADER] = attempts;
        headers['x-dead-letter-reason'] = reason;
        headers['x-dead-lettered-at'] = new Date().toISOString();
        deliveryChannel.sendToQueue(DEAD_LETTER_QUEUE, message.content, {
            ...(message.properties || {}),
            persistent: true,
            headers
        });
        deliveryChannel.ack(message);
        log.error(`[Notification Service] Evento enviado para a DLQ ${DEAD_LETTER_QUEUE}: ${reason}`);
    }

    async function consumeMessage(message) {
        if (!message) return;
        // Guarda o canal da entrega: se a conexão cair durante o processamento,
        // o RabbitMQ reentrega a mensagem e o ack/nack antigo deve ser ignorado.
        const deliveryChannel = channel;
        let event;
        try {
            event = JSON.parse(message.content.toString());
        } catch (error) {
            deadLetter(deliveryChannel, message, 'JSON inválido', 0);
            return;
        }

        if (!isMessageEvent(event)) {
            deadLetter(deliveryChannel, message, 'evento incompatível com message.created.v1', 0);
            return;
        }

        const previousAttempts = Number(message.properties?.headers?.[ATTEMPTS_HEADER] || 0);
        const attempts = previousAttempts + 1;
        try {
            await onEvent(event, { redelivered: Boolean(message.fields?.redelivered), attempts });
            deliveryChannel.ack(message);
        } catch (error) {
            log.error(`[Notification Service] Falha ao distribuir evento ${event.eventId} (tentativa ${attempts}/${maxAttempts}):`, error.message);
            try {
                if (attempts >= maxAttempts) {
                    deadLetter(deliveryChannel, message, `falhou ${attempts} vezes: ${error.message}`, attempts);
                    return;
                }
                await delay(retryDelayMs);
                // Republica no fim da fila com o contador de tentativas e confirma a
                // entrega atual. Uma queda entre as duas operações pode gerar uma
                // cópia extra, que o consumidor tolera (entrega "pelo menos uma vez").
                deliveryChannel.sendToQueue(QUEUE_NAME, message.content, {
                    ...(message.properties || {}),
                    persistent: true,
                    headers: { ...(message.properties?.headers || {}), [ATTEMPTS_HEADER]: attempts }
                });
                deliveryChannel.ack(message);
            } catch (retryError) {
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
                await channel.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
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
                    log.error('[Notification Service] RabbitMQ indisponível:', error.message);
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

module.exports = { QUEUE_NAME, DEAD_LETTER_QUEUE, isMessageEvent, startRabbitConsumer };
