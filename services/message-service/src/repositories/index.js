/**
 * Fachada de persistência usada pela aplicação: junta os repositórios de canais
 * e de mensagens e expõe o health check do banco primário.
 */
const { createChannelRepository } = require('./channel-repository');
const { createMessageRepository } = require('./message-repository');

function createMessageStore(pool, { readPool = pool, log = console } = {}) {
    return {
        async healthCheck() {
            await pool.query('SELECT 1');
        },
        ...createChannelRepository(pool),
        ...createMessageRepository(pool, { readPool, log })
    };
}

module.exports = { createMessageStore };
