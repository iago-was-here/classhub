const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');

/**
 * Cria o pool do primário e, se configurado, o pool da réplica de leitura.
 * Sem réplica, `readPool` é o próprio pool do primário.
 */
function createPools({ db, readDb }, log = console) {
    const pool = new Pool(db);
    const readPool = readDb ? new Pool(readDb) : pool;

    // Conexões ociosas derrubadas pelo banco (ex.: failover) não devem encerrar o processo.
    pool.on('error', (error) => {
        log.error('[Message Service] Conexão com o banco perdida:', error.message);
    });
    if (readPool !== pool) {
        readPool.on('error', (error) => {
            log.error('[Message Service] Conexão com a réplica perdida:', error.message);
        });
    }

    return {
        pool,
        readPool,
        async end() {
            await pool.end();
            if (readPool !== pool) await readPool.end();
        }
    };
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

module.exports = { createPools, runMigrations };
