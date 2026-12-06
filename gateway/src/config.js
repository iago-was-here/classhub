/**
 * Leitura centralizada das variáveis de ambiente. Função pura (recebe `env`)
 * para poder ser testada sem alterar process.env.
 */
class ConfigError extends Error {}

const DEFAULT_WS_ALLOWED_ORIGINS = 'https://localhost,http://localhost:3000,http://127.0.0.1:3000';

function parseList(value) {
    return value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

function loadConfig(env = process.env) {
    const jwtSecret = env.JWT_SECRET;
    if (!jwtSecret || !jwtSecret.trim()) {
        throw new ConfigError('Variável de ambiente JWT_SECRET não definida.');
    }

    return {
        port: Number(env.PORT || 8080),
        jwtSecret,
        services: {
            auth: env.AUTH_SERVICE_URL || 'http://auth-service:8081',
            message: env.MESSAGE_SERVICE_URL || 'http://lb:8082',
            notification: env.NOTIFICATION_SERVICE_URL || 'http://lb:8083'
        },
        ws: {
            allowedOrigins: new Set(parseList(env.WS_ALLOWED_ORIGINS || DEFAULT_WS_ALLOWED_ORIGINS)),
            ticketTtlMs: 30 * 1000,
            ticketSweepIntervalMs: 15 * 1000
        }
    };
}

module.exports = { loadConfig, ConfigError };
