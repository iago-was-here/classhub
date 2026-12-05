const amqp = require('amqplib');

// Exchange fanout que replica cada evento para TODAS as instâncias do serviço.
// A fila de trabalho (notifications.message-created.v1) entrega cada evento a
// apenas uma instância; esta instância republica o evento aqui para que todas
// as réplicas possam entregá-lo aos clientes WebSocket conectados a elas.
const EXCHANGE_NAME = 'notifications.broadcast.v1';

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function startBroadcastBus({
    url,
    onBroadcast,
    onConnectionChange = () => {},
    connect = amqp.connect,
    retryDelayMs = 3000
}) {
    let stopping = false;
    let connection;
    let channel;
    let readyChannel = null;

    async function run() {
        while (!stopping) {
            try {
                connection = await connect(url);
                connection.on('error', () => {});
                channel = await connection.createConfirmChannel();
                channel.on('error', () => {});
                await channel.assertExchange(EXCHANGE_NAME, 'fanout', { durable: false });
                // Fila exclusiva desta instância: some junto com a conexão.
                const { queue } = await channel.assertQueue('', { exclusive: true, autoDelete: true });
                await channel.bindQueue(queue, EXCHANGE_NAME, '');

                await new Promise((resolve, reject) => {
                    connection.once('close', resolve);
                    channel.once('close', resolve);
                    channel.consume(queue, (message) => {
                        if (!message) return;
                        let event;
                        try {
                            event = JSON.parse(message.content.toString());
                        } catch (error) {
                            return;
                        }
                        Promise.resolve(onBroadcast(event)).catch((error) => {
                            console.error('[Notification Service] Falha no broadcast local:', error.message);
                        });
                    }, { noAck: true }).then(() => {
                        readyChannel = channel;
                        onConnectionChange(true);
                    }, reject);
                });
            } catch (error) {
                if (!stopping) {
                    console.error('[Notification Service] Barramento de broadcast indisponível:', error.message);
                }
            } finally {
                readyChannel = null;
                onConnectionChange(false);
                await channel?.close().catch(() => {});
                await connection?.close().catch(() => {});
                channel = undefined;
                connection = undefined;
            }

            if (!stopping) await delay(retryDelayMs);
        }
    }

    function publish(event) {
        const target = readyChannel;
        if (!target) return Promise.reject(new Error('Barramento de broadcast indisponível'));
        return new Promise((resolve, reject) => {
            target.publish(
                EXCHANGE_NAME,
                '',
                Buffer.from(JSON.stringify(event)),
                { contentType: 'application/json', messageId: event.eventId },
                (error) => error ? reject(error) : resolve()
            );
        });
    }

    const worker = run();
    async function stop() {
        stopping = true;
        await channel?.close().catch(() => {});
        await connection?.close().catch(() => {});
        await worker;
    }

    return { publish, stop };
}

module.exports = { EXCHANGE_NAME, startBroadcastBus };
