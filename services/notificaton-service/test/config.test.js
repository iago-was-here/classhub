const assert = require('node:assert/strict');
const os = require('node:os');
const { test } = require('node:test');
const { loadConfig } = require('../src/config');

test('uses the same defaults as before the refactor', () => {
    const config = loadConfig({});
    assert.equal(config.port, 8083);
    assert.equal(config.instanceName, os.hostname());
    assert.deepEqual(config.db, {
        host: 'localhost',
        port: 5432,
        database: 'communication',
        user: 'postgres',
        password: 'postgres',
        max: 10,
        connectionTimeoutMillis: 5000
    });
    assert.equal(config.authUrl, 'http://localhost:8081/api/auth/validate');
    assert.equal(config.rabbitmqUrl, 'amqp://guest:guest@localhost:5672');
    assert.deepEqual(config.allowedOrigins, []);
    assert.deepEqual(config.processing, { delayMs: 0, maxAttempts: 3, retryDelayMs: 2000, failOnText: '' });
});

test('reads every variable used by docker compose', () => {
    const config = loadConfig({
        PORT: '9000',
        INSTANCE_NAME: 'notification-a',
        DB_HOST: 'db-primary',
        DB_PORT: '5433',
        DB_NAME: 'x',
        DB_USER: 'u',
        DB_PASSWORD: 'p',
        DB_POOL_MAX: '4',
        AUTH_URL: 'http://auth-service:8081/api/auth/validate',
        RABBITMQ_HOST: 'rabbitmq',
        RABBITMQ_PORT: '5673',
        RABBITMQ_USER: 'admin',
        RABBITMQ_PASSWORD: 'secret',
        WS_ALLOWED_ORIGINS: ' https://a.example , ,http://localhost:3000',
        NOTIFICATION_PROCESSING_DELAY_MS: '10000',
        NOTIFICATION_MAX_ATTEMPTS: '5',
        NOTIFICATION_RETRY_DELAY_MS: '100',
        NOTIFICATION_FAIL_ON_TEXT: '#falha-simulada'
    });
    assert.equal(config.port, 9000);
    assert.equal(config.instanceName, 'notification-a');
    assert.equal(config.db.host, 'db-primary');
    assert.equal(config.db.port, 5433);
    assert.equal(config.db.max, 4);
    assert.equal(config.authUrl, 'http://auth-service:8081/api/auth/validate');
    assert.equal(config.rabbitmqUrl, 'amqp://admin:secret@rabbitmq:5673');
    assert.deepEqual(config.allowedOrigins, ['https://a.example', 'http://localhost:3000']);
    assert.deepEqual(config.processing, { delayMs: 10000, maxAttempts: 5, retryDelayMs: 100, failOnText: '#falha-simulada' });
});

test('RABBITMQ_URL takes precedence over the individual variables', () => {
    const config = loadConfig({ RABBITMQ_URL: 'amqp://x:y@z:1', RABBITMQ_HOST: 'ignored' });
    assert.equal(config.rabbitmqUrl, 'amqp://x:y@z:1');
});
