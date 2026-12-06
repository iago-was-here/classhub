const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NotChannelMemberError } = require('../src/domain/errors');
const { createMessageStore } = require('../src/repositories');

const silentLog = { warn: () => {} };
const messageRow = { id: 'm1', user_id: 'u1', author: 'ana', text: 'oi', lamport_timestamp: 3, instance_id: 'message-1', created_at: '2026-12-06T00:00:00Z' };

function createPool(name, calls, { fail = false, member = true } = {}) {
    return {
        async query(sql) {
            calls.push({ pool: name, sql });
            if (sql.includes('FROM channels')) {
                return { rowCount: 1, rows: [{ id: 'c1', user_id: member ? 'u1' : null }] };
            }
            if (fail) throw new Error('replica down');
            return { rowCount: 1, rows: [messageRow] };
        }
    };
}

test('history is read on the replica and membership on the primary', async () => {
    const calls = [];
    const store = createMessageStore(createPool('primary', calls), { readPool: createPool('replica', calls), log: silentLog });
    const messages = await store.list({ channelId: 'c1', userId: 'u1', limit: 50 });
    assert.equal(messages.length, 1);
    assert.equal(messages[0].text, 'oi');
    assert.deepEqual(calls.map((call) => call.pool), ['primary', 'replica']);
    assert.match(calls[1].sql, /FROM messages/);
});

test('history falls back to the primary when the replica fails', async () => {
    const calls = [];
    const store = createMessageStore(createPool('primary', calls), { readPool: createPool('replica', calls, { fail: true }), log: silentLog });
    const messages = await store.list({ channelId: 'c1', userId: 'u1', limit: 50 });
    assert.equal(messages.length, 1);
    assert.deepEqual(calls.map((call) => call.pool), ['primary', 'replica', 'primary']);
});

test('non-members are rejected before reading the replica', async () => {
    const calls = [];
    const store = createMessageStore(createPool('primary', calls, { member: false }), { readPool: createPool('replica', calls), log: silentLog });
    await assert.rejects(store.list({ channelId: 'c1', userId: 'u1', limit: 50 }), NotChannelMemberError);
    assert.deepEqual(calls.map((call) => call.pool), ['primary']);
});

test('without a read pool every query uses the primary', async () => {
    const calls = [];
    const store = createMessageStore(createPool('primary', calls));
    await store.list({ channelId: 'c1', userId: 'u1', limit: 50 });
    assert.deepEqual(calls.map((call) => call.pool), ['primary', 'primary']);
});
