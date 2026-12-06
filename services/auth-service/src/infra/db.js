const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');

/** Cria o pool do primário (único banco usado pelo Auth Service). */
function createPool(dbConfig, log = console) {
    const pool = new Pool(dbConfig);
    // Conexões ociosas derrubadas pelo banco (ex.: failover) não devem encerrar o processo.
    pool.on('error', (error) => log.error('[Auth Service] Conexão com o banco perdida:', error.message));
    return pool;
}

/** Aplica, em ordem alfabética, os arquivos .sql da pasta de migrations (todos idempotentes). */
async function runMigrations(pool, migrationsPath) {
    const migrationFiles = (await fs.readdir(migrationsPath))
        .filter((file) => file.endsWith('.sql'))
        .sort();
    for (const migrationFile of migrationFiles) {
        const migration = await fs.readFile(path.join(migrationsPath, migrationFile), 'utf8');
        await pool.query(migration);
    }
}

module.exports = { createPool, runMigrations };
