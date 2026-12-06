const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isMessageEvent } = require('../src/domain/events');

const valid = {
    eventId: 'e1',
    type: 'message.created.v1',
    data: { id: 'm1', channelId: 'c1', authorId: 'u1', text: 'oi' }
};

test('accepts a complete message.created.v1 event', () => {
    assert.equal(isMessageEvent(valid), true);
});

test('rejects missing fields, wrong types and other event types', () => {
    assert.equal(isMessageEvent(null), false);
    assert.equal(isMessageEvent({ ...valid, eventId: 1 }), false);
    assert.equal(isMessageEvent({ ...valid, type: 'message.deleted.v1' }), false);
    assert.equal(isMessageEvent({ ...valid, data: undefined }), false);
    for (const field of ['id', 'channelId', 'authorId', 'text']) {
        assert.equal(isMessageEvent({ ...valid, data: { ...valid.data, [field]: undefined } }), false, field);
    }
});
