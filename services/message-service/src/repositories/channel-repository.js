const { ChannelNotFoundError, NotChannelMemberError } = require('../domain/errors');
const { mapChannel } = require('./mappers');
const { withTransaction } = require('./transaction');

/**
 * Garante que o canal existe e que o usuário é membro. Recebe um pool ou um
 * client de transação, para poder ser usada dentro de outras transações.
 */
async function assertChannelMembership(queryable, channelId, userId) {
    const result = await queryable.query(
        `SELECT channels.id, channel_members.user_id
         FROM channels
         LEFT JOIN channel_members
           ON channel_members.channel_id = channels.id
          AND channel_members.user_id = $2
         WHERE channels.id = $1`,
        [channelId, userId]
    );
    if (result.rowCount === 0) throw new ChannelNotFoundError();
    if (!result.rows[0].user_id) throw new NotChannelMemberError();
}

async function assertChannelExists(queryable, channelId) {
    const channel = await queryable.query('SELECT 1 FROM channels WHERE id = $1', [channelId]);
    if (channel.rowCount === 0) throw new ChannelNotFoundError();
}

function createChannelRepository(pool) {
    return {
        createChannel({ userId, name, description }) {
            return withTransaction(pool, async (client) => {
                const result = await client.query(
                    `INSERT INTO channels (name, description, created_by)
                     VALUES ($1, $2, $3)
                     RETURNING id, name, description, created_by, created_at`,
                    [name, description, userId]
                );
                const channel = result.rows[0];
                await client.query(
                    'INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2)',
                    [channel.id, userId]
                );
                return mapChannel({ ...channel, member_count: 1, is_member: true });
            });
        },

        async listChannels({ userId }) {
            const result = await pool.query(
                `SELECT channels.id, channels.name, channels.description,
                        channels.created_by, channels.created_at,
                        COUNT(members.user_id)::integer AS member_count,
                        BOOL_OR(members.user_id = $1) AS is_member
                 FROM channels
                 LEFT JOIN channel_members AS members ON members.channel_id = channels.id
                 GROUP BY channels.id
                 ORDER BY channels.name, channels.id`,
                [userId]
            );
            return result.rows.map(mapChannel);
        },

        async subscribe({ channelId, userId }) {
            const result = await pool.query(
                `INSERT INTO channel_members (channel_id, user_id)
                 SELECT id, $2 FROM channels WHERE id = $1
                 ON CONFLICT DO NOTHING
                 RETURNING channel_id`,
                [channelId, userId]
            );
            if (result.rowCount > 0) return true;
            await assertChannelExists(pool, channelId);
            return false;
        },

        /**
         * Remove a inscrição em um único comando, sem nunca remover o criador do
         * canal. Retorna null quando o canal não existe; caso contrário, o criador
         * do canal e se alguma inscrição foi de fato removida (a regra de negócio
         * fica no channel-service).
         */
        async unsubscribe({ channelId, userId }) {
            const result = await pool.query(
                `WITH target AS (
                     SELECT id, created_by FROM channels WHERE id = $1
                 ), removed AS (
                     DELETE FROM channel_members AS members
                     USING target
                     WHERE members.channel_id = target.id
                       AND members.user_id = $2
                       AND target.created_by <> $2
                     RETURNING members.channel_id
                 )
                 SELECT target.created_by,
                        (SELECT COUNT(*) FROM removed)::integer AS removed_count
                 FROM target`,
                [channelId, userId]
            );
            if (result.rowCount === 0) return null;
            const row = result.rows[0];
            return { createdBy: row.created_by, removed: row.removed_count > 0 };
        }
    };
}

module.exports = { assertChannelMembership, createChannelRepository };
