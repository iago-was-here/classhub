const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { OUTBOX_ADVISORY_LOCK_KEY, publishNext, startOutboxPublisher } = require('../src/messaging/outbox-publisher');

const silentLog = { log: () => {}, warn: () => {}, error: () => {} };

function createMockPool({ lockAcquired = true, rows = [], onQuery = () => {} } = {}) {
    const queries = [];
    const client = {
        async query(sql, params) {
            queries.push({ sql, params });
            onQuery(sql, params);
            if (sql.includes('pg_try_advisory_xact_lock')) {
                return { rows: [{ acquired: lockAcquired }] };
            }
            if (sql.includes('FROM message_outbox')) {
                return { rows };
            }
            return { rows: [] };
        },
        release() {}
    };

    return {
        queries,
        async connect() {
            return client;
        }
    };
}

test('non-leader does not query or publish outbox events', async () => {
    const pool = createMockPool({
        rows: [{ id: 'evt-1', payload: { metadata: { lamportTimestamp: 1, instanceId: 'message-3' } } }]
    });
    let sent = 0;
    const channel = {
        sendToQueue() {
            sent += 1;
        }
    };

    const published = await publishNext(pool, channel, {
        isLeader: () => false,
        instanceId: 'message-1',
        log: silentLog
    });

    assert.equal(published, false);
    assert.equal(sent, 0);
    assert.equal(pool.queries.length, 0);
});

test('leader publishes pending outbox event once using advisory lock', async () => {
    const pool = createMockPool({
        lockAcquired: true,
        rows: [{ id: 'evt-1', payload: { metadata: { lamportTimestamp: 2, instanceId: 'message-2' } } }]
    });
    const sent = [];
    const channel = {
        sendToQueue(queue, content, options, cb) {
            sent.push({ queue, options });
            cb(null);
        }
    };

    const published = await publishNext(pool, channel, {
        isLeader: () => true,
        instanceId: 'message-2',
        log: silentLog
    });

    assert.equal(published, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].options.messageId, 'evt-1');
    assert.ok(pool.queries.some((q) => q.sql.includes('pg_try_advisory_xact_lock') && q.params[0] === OUTBOX_ADVISORY_LOCK_KEY));
    assert.ok(pool.queries.some((q) => q.sql.includes('UPDATE message_outbox SET published_at = NOW()')));
});

test('skips publish when advisory lock is held or leadership is lost mid-flight', async () => {
    // 1) Advisory lock não adquirido (ex.: antigo líder ainda concluindo transação)
    const lockedPool = createMockPool({
        lockAcquired: false,
        rows: [{ id: 'evt-1', payload: {} }]
    });
    let sent = 0;
    const channel = { sendToQueue() { sent += 1; } };

    const resLocked = await publishNext(lockedPool, channel, {
        isLeader: () => true,
        instanceId: 'message-2',
        log: silentLog
    });
    assert.equal(resLocked, false);
    assert.equal(sent, 0);

    // 2) Perdeu liderança antes de sendConfirmed
    let leader = true;
    const stepDownPool = createMockPool({
        lockAcquired: true,
        rows: [{ id: 'evt-2', payload: {} }],
        onQuery(sql) {
            if (sql.includes('FROM message_outbox')) leader = false;
        }
    });

    const resStepDown = await publishNext(stepDownPool, channel, {
        isLeader: () => leader,
        instanceId: 'message-3',
        log: silentLog
    });
    assert.equal(resStepDown, false);
    assert.equal(sent, 0);
    assert.ok(stepDownPool.queries.some((q) => q.sql === 'ROLLBACK'));
});

test('startOutboxPublisher stays idle as follower and publishes once elected leader', async () => {
    let leader = false;
    const pendingRows = [
        { id: 'evt-10', payload: { metadata: { lamportTimestamp: 4, instanceId: 'message-2' } } }
    ];
    const pool = {
        async connect() {
            return {
                async query(sql) {
                    if (sql.includes('pg_try_advisory_xact_lock')) return { rows: [{ acquired: true }] };
                    if (sql.includes('FROM message_outbox')) return { rows: pendingRows.splice(0, 1) };
                    return { rows: [] };
                },
                release() {}
            };
        }
    };

    const publishedIds = [];
    const channel = new EventEmitter();
    channel.assertQueue = async () => {};
    channel.close = async () => {};
    channel.sendToQueue = (queue, content, options, cb) => {
        publishedIds.push(options.messageId);
        cb(null);
    };
    const connection = new EventEmitter();
    connection.createConfirmChannel = async () => channel;
    connection.close = async () => {};

    const stop = startOutboxPublisher(pool, {
        url: 'amqp://test',
        connect: async () => connection,
        isLeader: () => leader,
        instanceId: 'message-2',
        pollIntervalMs: 30,
        log: silentLog
    });

    await new Promise((resolve) => setTimeout(resolve, 90));
    assert.deepEqual(publishedIds, []);

    leader = true;
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.deepEqual(publishedIds, ['evt-10']);

    await stop();
});
