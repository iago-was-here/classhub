/**
 * Leitura centralizada das variáveis de ambiente. Função pura (recebe `env`)
 * para poder ser testada sem alterar process.env.
 */
class ConfigError extends Error {}

function toNumber(value, fallback) {
    return Number(value || fallback);
}

function loadConfig(env = process.env) {
    const jwtSecret = env.JWT_SECRET;
    if (!jwtSecret || !jwtSecret.trim()) {
        throw new ConfigError('Variável de ambiente JWT_SECRET não definida.');
    }

    return {
        port: toNumber(env.PORT, 8081),
        jwtSecret,
        jwtExpiresIn: '1d',
        adminSecret: env.ADMIN_SECRET || '',
        bcryptRounds: toNumber(env.BCRYPT_ROUNDS, 12),
        resetTokenTtlMinutes: 15,
        // O Auth Service lê e escreve só no primário: login, troca de senha e mudança
        // de papel precisam ver o dado mais recente (read-your-writes). A leitura na
        // réplica fica no histórico de mensagens do Message Service (ver README).
        db: {
            host: env.DB_PRIMARY_HOST || env.DB_HOST || 'postgres-primary',
            port: toNumber(env.DB_PRIMARY_PORT || env.DB_PORT, 5432),
            database: env.DB_NAME || 'communication',
            user: env.DB_USER || 'postgres',
            password: env.DB_PASSWORD || 'postgres'
        }
    };
}

module.exports = { loadConfig, ConfigError };
