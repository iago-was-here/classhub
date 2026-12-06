/**
 * Composition root: cria a infraestrutura (banco, hash de senha, JWT), injeta
 * as dependências na aplicação HTTP e cuida do encerramento gracioso.
 */
const path = require('node:path');
const { createApp } = require('./http/app');
const { createPool, runMigrations } = require('./infra/db');
const { createUserRepository } = require('./repositories/user-repository');
const { createPasswordHasher } = require('./security/password-hasher');
const { createTokenService } = require('./security/token-service');

const MIGRATIONS_PATH = path.join(__dirname, '..', 'migrations');

async function start(config, { log = console } = {}) {
    const pool = createPool(config.db, log);

    try {
        await runMigrations(pool, MIGRATIONS_PATH);
    } catch (error) {
        await pool.end().catch(() => {});
        throw error;
    }

    const app = createApp({
        users: createUserRepository(pool),
        passwordHasher: createPasswordHasher({ rounds: config.bcryptRounds }),
        tokenService: createTokenService({ secret: config.jwtSecret, expiresIn: config.jwtExpiresIn }),
        adminSecret: config.adminSecret,
        resetTokenTtlMinutes: config.resetTokenTtlMinutes,
        log
    });

    const server = app.listen(config.port, () => {
        log.log(`Auth Service rodando na porta ${config.port}`);
    });

    let shuttingDown = false;
    async function shutdown() {
        if (shuttingDown) return;
        shuttingDown = true;
        await new Promise((resolve) => server.close(() => resolve()));
        await pool.end();
    }

    return { server, shutdown };
}

module.exports = { start };
