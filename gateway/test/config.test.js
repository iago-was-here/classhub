const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig, ConfigError } = require('../src/config');

test('exige JWT_SECRET não vazio', () => {
    assert.throws(() => loadConfig({}), ConfigError);
    assert.throws(() => loadConfig({ JWT_SECRET: '   ' }), ConfigError);
});

test('usa os padrões do docker-compose', () => {
    const config = loadConfig({ JWT_SECRET: 's' });
    assert.equal(config.port, 8080);
    assert.deepEqual(config.services, {
        auth: 'http://auth-service:8081',
        message: 'http://lb:8082',
        notification: 'http://lb:8083'
    });
    assert.deepEqual(
        [...config.ws.allowedOrigins],
        ['https://localhost', 'http://localhost:3000', 'http://127.0.0.1:3000']
    );
    assert.equal(config.ws.ticketTtlMs, 30000);
});

test('lê variáveis de ambiente e normaliza a lista de origens', () => {
    const config = loadConfig({
        JWT_SECRET: 's',
        PORT: '9000',
        AUTH_SERVICE_URL: 'http://a',
        MESSAGE_SERVICE_URL: 'http://m',
        NOTIFICATION_SERVICE_URL: 'http://n',
        WS_ALLOWED_ORIGINS: ' https://x.com , ,https://y.com '
    });
    assert.equal(config.port, 9000);
    assert.deepEqual(config.services, { auth: 'http://a', message: 'http://m', notification: 'http://n' });
    assert.deepEqual([...config.ws.allowedOrigins], ['https://x.com', 'https://y.com']);
});
