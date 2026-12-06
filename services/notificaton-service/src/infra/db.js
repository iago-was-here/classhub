const { Pool } = require('pg');

/** Cria o pool do PostgreSQL (lê channel_members para saber quem recebe cada evento). */
function createPool(dbConfig, { instanceName, log = console } = {}) {
    const pool = new Pool(dbConfig);
    // Conexões ociosas derrubadas pelo banco (ex.: failover) não devem encerrar o processo.
    pool.on('error', (error) => {
        log.error(`[Notification ${instanceName}] Conexão com o banco perdida:`, error.message);
    });
    return pool;
}

module.exports = { createPool };
