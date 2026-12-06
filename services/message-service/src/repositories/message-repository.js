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
        create({
            channelId,
            authorId,
            text,
            kind = 'message',
            attachment = null,
            lamportTimestamp = null,
            instanceId = null
        }) {
            return withTransaction(pool, async (client) => {
                await assertChannelMembership(client, channelId, authorId);
                // Anexo, mensagem e evento do outbox: tudo ou nada.
                let attachmentRow = {};
                if (attachment) {
                    const stored = await client.query(
                        `INSERT INTO attachments (channel_id, uploader_id, filename, mime_type, size_bytes, sha256, data)
                         VALUES ($1, $2, $3, $4, $5, $6, $7)
                         RETURNING id`,
                        [channelId, authorId, attachment.filename, attachment.mimeType,
                            attachment.size, attachment.sha256, attachment.data]
                    );
                    attachmentRow = {
                        attachment_id: stored.rows[0].id,
                        attachment_filename: attachment.filename,
                        attachment_mime_type: attachment.mimeType,
                        attachment_size: attachment.size
                    };
                }
                const result = await client.query(
                    `INSERT INTO messages (channel_id, user_id, text, kind, attachment_id, lamport_timestamp, instance_id)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)
                     RETURNING id, channel_id, user_id, text, kind, lamport_timestamp, instance_id, created_at`,
                    [channelId, authorId, text, kind, attachmentRow.attachment_id || null, lamportTimestamp, instanceId]
                );
                const row = result.rows[0];
                const author = await client.query('SELECT username FROM users WHERE id = $1', [authorId]);
                const message = mapMessage({ ...row, ...attachmentRow, author: author.rows[0]?.username || null });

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
                        m.lamport_timestamp, m.instance_id, m.created_at,
                        a.id AS attachment_id, a.filename AS attachment_filename,
                        a.mime_type AS attachment_mime_type, a.size_bytes AS attachment_size
                 FROM messages m
                 JOIN users u ON u.id = m.user_id
                 LEFT JOIN attachments a ON a.id = m.attachment_id
                 WHERE m.channel_id = $1
                   AND ($3::timestamptz IS NULL OR m.created_at < $3)
                   AND ($4::varchar IS NULL OR m.kind = $4)
                 ORDER BY m.created_at DESC, m.id DESC
                 LIMIT $2`,
                [channelId, limit, before || null, kind]
            );
            return result.rows.map(mapMessage).reverse();
        },

        /**
         * Conteúdo de um anexo do canal, lido no primário: logo após o upload a
         * réplica pode ainda não ter o arquivo. Retorna null se não existir.
         */
        async findAttachment({ channelId, attachmentId, userId }) {
            await assertChannelMembership(pool, channelId, userId);
            const result = await pool.query(
                `SELECT id, filename, mime_type, size_bytes, data
                 FROM attachments
                 WHERE id = $1 AND channel_id = $2`,
                [attachmentId, channelId]
            );
            if (result.rowCount === 0) return null;
            const row = result.rows[0];
            return {
                id: row.id,
                filename: row.filename,
                mimeType: row.mime_type,
                size: Number(row.size_bytes),
                data: row.data
            };
        }
    };
}

module.exports = { createMessageRepository };
