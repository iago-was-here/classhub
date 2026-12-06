const QUEUE_NAME = 'notifications.message-created.v1';
const OUTBOX_ADVISORY_LOCK_KEY = 8082001;

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function sendConfirmed(channel, event) {
    const metadata = event.payload?.metadata;
    const headers = {};
    if (metadata?.lamportTimestamp != null) headers['x-lamport-timestamp'] = metadata.lamportTimestamp;
    if (metadata?.instanceId) headers['x-instance-id'] = metadata.instanceId;

    return new Promise((resolve, reject) => {
        channel.sendToQueue(
            QUEUE_NAME,
            Buffer.from(JSON.stringify(event.payload)),
            {
                persistent: true,
                contentType: 'application/json',
                messageId: event.id,
                timestamp: Date.now(),
                headers
            },
            (error) => error ? reject(error) : resolve()
        );
    });
}

async function publishNext(pool, channel, { isLeader = () => true, instanceId = 'message', log = console } = {}) {
    if (!isLeader()) return false;

    const client = await pool.connect();
    let event;
    try {
        await client.query('BEGIN');
        // Garante exclusão mútua entre instâncias durante eventuais janelas de transição de liderança.
        const lockResult = await client.query(
            'SELECT pg_try_advisory_xact_lock($1) AS acquired',
            [OUTBOX_ADVISORY_LOCK_KEY]
        );
        if (!lockResult.rows[0]?.acquired || !isLeader()) {
            await client.query('ROLLBACK');
            return false;
        }

        const result = await client.query(
            `SELECT id, payload
             FROM message_outbox
             WHERE published_at IS NULL AND available_at <= NOW()
             ORDER BY created_at, id
             FOR UPDATE SKIP LOCKED
             LIMIT 1`
        );
        event = result.rows[0];
        if (!event) {
            await client.query('COMMIT');
            return false;
        }

        if (!isLeader()) {
            await client.query('ROLLBACK');
            return false;
        }

        await sendConfirmed(channel, event);
        await client.query('UPDATE message_outbox SET published_at = NOW() WHERE id = $1', [event.id]);
        await client.query('COMMIT');
        log.log(`[Outbox ${instanceId}] Evento ${event.id} publicado pelo líder`);
        return true;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (event) {
            await pool.query(
                `UPDATE message_outbox
                 SET attempts = attempts + 1,
                     available_at = NOW() + LEAST(INTERVAL '5 minutes', INTERVAL '1 second' * power(2, LEAST(attempts, 8))),
                     last_error = $2
                 WHERE id = $1`,
                [event.id, error.message.slice(0, 1000)]
            ).catch(() => {});
        }
        throw error;
    } finally {
        client.release();
    }
}

function startOutboxPublisher(pool, {
    url,
    connect = (targetUrl) => require('amqplib').connect(targetUrl),
    isLeader = () => true,
    instanceId = 'message',
    pollIntervalMs = 1000,
    log = console
}) {
    let stopped = false;
    let connection;
    let wasLeader = false;

    const run = async () => {
        while (!stopped) {
            try {
                connection = await connect(url);
                connection.on('error', () => {});
                const channel = await connection.createConfirmChannel();
                channel.on('error', () => {});
                await channel.assertQueue(QUEUE_NAME, { durable: true });

                while (!stopped) {
                    if (!isLeader()) {
                        if (wasLeader) {
                            log.log(`[Outbox ${instanceId}] Liderança perdida; publicação do outbox pausada`);
                            wasLeader = false;
                        }
                        await delay(Math.min(pollIntervalMs, 500));
                        continue;
                    }
                    if (!wasLeader) {
                        log.log(`[Outbox ${instanceId}] Instância eleita líder; publicação do outbox ativa`);
                        wasLeader = true;
                    }
                    if (!(await publishNext(pool, channel, { isLeader, instanceId, log }))) {
                        await delay(pollIntervalMs);
                    }
                }
                await channel.close().catch(() => {});
                await connection.close().catch(() => {});
            } catch (error) {
                log.error(`[Outbox ${instanceId}] Publisher RabbitMQ indisponível:`, error.message);
                await connection?.close().catch(() => {});
                connection = undefined;
                if (!stopped) await delay(3000);
            }
        }
    };

    const worker = run();
    return async () => {
        stopped = true;
        await connection?.close().catch(() => {});
        await worker;
    };
}

module.exports = { OUTBOX_ADVISORY_LOCK_KEY, publishNext, startOutboxPublisher };