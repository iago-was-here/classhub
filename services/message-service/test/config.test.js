const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadConfig } = require('../src/config');

test('config reads the docker-compose variables', () => {
    const config = loadConfig({
        PORT: '9000',
        INSTANCE_ID: 'message-2',
        PEER_URLS: 'http://message-1:8082, http://message-3:8082',
        DB_HOST: 'postgres',
        DB_READ_HOST: 'postgres-replica',
        RABBITMQ_HOST: 'rabbitmq'
    });

    assert.equal(config.port, 9000);
    assert.equal(config.nodeId, 2);
    assert.deepEqual(config.peerUrls, ['http://message-1:8082', 'http://message-3:8082']);
    assert.deepEqual(config.peerNodes.map((peer) => peer.nodeId), [1, 3]);
    assert.equal(config.db.host, 'postgres');
    assert.equal(config.readDb.host, 'postgres-replica');
    assert.equal(config.readDb.connectionTimeoutMillis, 2000);
    assert.equal(config.rabbitmqUrl, 'amqp://guest:guest@rabbitmq:5672');
    assert.equal(config.election.electionTimeoutMs, 3000);
});

test('without DB_READ_HOST there is no replica pool', () => {
    const config = loadConfig({ INSTANCE_ID: 'message-1' });
    assert.equal(config.readDb, null);
    assert.equal(config.port, 8082);
    assert.equal(config.authUrl, 'http://localhost:8081/api/auth/validate');
});
