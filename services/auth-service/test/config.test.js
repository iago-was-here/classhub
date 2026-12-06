const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadConfig } = require('../src/config');

test('requires a non-empty JWT_SECRET', () => {
    assert.throws(() => loadConfig({}), /JWT_SECRET/);
    assert.throws(() => loadConfig({ JWT_SECRET: '   ' }), /JWT_SECRET/);
});

test('uses the primary database and the documented defaults', () => {
    const config = loadConfig({ JWT_SECRET: 'secret', DB_HOST: 'db', DB_PRIMARY_HOST: 'db-primary' });
    assert.equal(config.port, 8081);
    assert.equal(config.adminSecret, '');
    assert.equal(config.bcryptRounds, 12);
    assert.equal(config.resetTokenTtlMinutes, 15);
    assert.equal(config.db.host, 'db-primary');
    assert.equal(config.db.port, 5432);
    assert.equal(config.db.database, 'communication');
});
