const { buildMessageCreatedEvent } = require('../messaging/events');
const { assertChannelMembership } = require('./channel-repository');
const { mapMessage } = require('./mappers');
const { withTransaction } = require('./transaction');

/**
 * readPool: conexão com a réplica (postgres-replica), usada só para o histórico
 * de mensagens. A replicação é assíncrona, então essa leitura tem consistência
 * eventual. Se a réplica falhar, a leitura é repetida no primário (pool).
 */
function createMessageRepository(pool, { readPool = pool, log = console } = {}) {
    async function queryForRead(sql, params) {
        if (readPool === pool) return pool.query(sql, params);
        try {
            return await readPool.query(sql, params);
        } catch (error) {
            log.warn(`[Message Service] Réplica indisponível (${error.message}); lendo no primário.`);
            return pool.query(sql, params);
        }
    }

    return {
        /**
         * Transactional outbox: a mensagem e o evento message.created.v1 são
         * gravados na mesma transação; o outbox-publisher (só no líder) publica depois.
         */
        create({ channelId, authorId, text, kind = 'message', lamportTimestamp = null, instanceId = null }) {
            return withTransaction(pool, async (client) => {
                await assertChannelMembership(client, channelId, authorId);
                const result = await client.query(
                    `INSERT INTO messages (channel_id, user_id, text, kind, lamport_timestamp, instance_id)
                     VALUES ($1, $2, $3, $4, $5, $6)
                     RETURNING id, channel_id, user_id, text, kind, lamport_timestamp, instance_id, created_at`,
                    [channelId, authorId, text, kind, lamportTimestamp, instanceId]
                );
                const row = result.rows[0];
                const author = await client.query('SELECT username FROM users WHERE id = $1', [authorId]);
                const message = mapMessage({ ...row, author: author.rows[0]?.username || null });

                const event = buildMessageCreatedEvent(message, { instanceId, lamportTimestamp });
                await client.query(
                    `INSERT INTO message_outbox (id, message_id, event_type, payload)
                     VALUES ($1, $2, $3, $4::jsonb)`,
                    [event.eventId, message.id, event.type, JSON.stringify(event)]
                );
                return message;
            });
        },

        async list({ channelId, userId, limit, before, kind = null }) {
            // Inscrição verificada no primário (consistência forte): quem acabou de
            // entrar no canal já pode ler e quem saiu perde o acesso na hora.
            await assertChannelMembership(pool, channelId, userId);
            // Histórico lido na réplica (consistência eventual).
            const result = await queryForRead(
                `SELECT m.id, m.user_id, u.username AS author, m.text, m.kind,
                        m.lamport_timestamp, m.instance_id, m.created_at
                 FROM messages m
                 JOIN users u ON u.id = m.user_id
                 WHERE m.channel_id = $1
                   AND ($3::timestamptz IS NULL OR m.created_at < $3)
                   AND ($4::varchar IS NULL OR m.kind = $4)
                 ORDER BY m.created_at DESC, m.id DESC
                 LIMIT $2`,
                [channelId, limit, before || null, kind]
            );
            return result.rows.map(mapMessage).reverse();
        }
    };
}

module.exports = { createMessageRepository };
