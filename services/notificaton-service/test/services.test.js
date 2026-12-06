const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRecentEventIds } = require('../src/messaging/recent-event-ids');
const { createChannelDelivery } = require('../src/services/channel-delivery');
const { createEventProcessor } = require('../src/services/event-processor');

function createLog() {
    const lines = [];
    return { lines, log: (line) => lines.push(line), error: () => {} };
}

const event = {
    eventId: 'event-1',
    type: 'message.created.v1',
    data: { id: 'm1', channelId: 'channel-1', authorId: 'u1', text: 'Olá' }
};

test('recent event ids detect duplicates and forget the oldest past capacity', () => {
    const recent = createRecentEventIds({ capacity: 2 });
    assert.equal(recent.alreadyDelivered('a'), false);
    assert.equal(recent.alreadyDelivered('a'), true);
    recent.alreadyDelivered('b');
    recent.alreadyDelivered('c');
    assert.equal(recent.size, 2);
    assert.equal(recent.alreadyDelivered('a'), false);
});

test('event processor publishes to the fanout and keeps the demo log lines', async () => {
    const published = [];
    const log = createLog();
    const processEvent = createEventProcessor({
        broadcastBus: { publish: async (e) => published.push(e) },
        instanceName: 'n1',
        maxAttempts: 3,
        log
    });

    await processEvent(event, { redelivered: true, attempts: 2 });
    assert.deepEqual(published, [event]);
    assert.deepEqual(log.lines, [
        '[Notification n1] Evento event-1 recebido da fila (REENTREGA) (tentativa 2/3)',
        '[Notification n1] Evento event-1 distribuído e confirmado (ack)'
    ]);

    log.lines.length = 0;
    await processEvent(event);
    assert.equal(log.lines[0], '[Notification n1] Evento event-1 recebido da fila (tentativa 1/3)');
});

test('event processor fails on the DLQ demo marker without publishing', async () => {
    const published = [];
    const processEvent = createEventProcessor({
        broadcastBus: { publish: async (e) => published.push(e) },
        instanceName: 'n1',
        maxAttempts: 3,
        failOnText: '#falha-simulada',
        log: createLog()
    });
    await assert.rejects(
        processEvent({ ...event, data: { ...event.data, text: 'oi #falha-simulada' } }),
        /falha simulada: texto contém '#falha-simulada'/
    );
    assert.deepEqual(published, []);
});

test('event processor waits the demo delay before publishing', async () => {
    const log = createLog();
    let publishedAt;
    const processEvent = createEventProcessor({
        broadcastBus: { publish: async () => { publishedAt = Date.now(); } },
        instanceName: 'n1',
        maxAttempts: 3,
        processingDelayMs: 30,
        log
    });
    const startedAt = Date.now();
    await processEvent(event);
    assert.ok(publishedAt - startedAt >= 25);
    assert.equal(log.lines[1], '[Notification n1] Processando por 30 ms antes do ack...');
});

test('event processor propagates broadcast failures so the consumer retries', async () => {
    const processEvent = createEventProcessor({
        broadcastBus: { publish: async () => { throw new Error('Barramento de broadcast indisponível'); } },
        instanceName: 'n1',
        maxAttempts: 3,
        log: createLog()
    });
    await assert.rejects(processEvent(event), /Barramento de broadcast indisponível/);
});

test('channel delivery sends only to channel members and skips duplicates', async () => {
    const deliveries = [];
    const lookups = [];
    const deliver = createChannelDelivery({
        channelMembers: {
            async listChannelMemberIds(channelId) {
                lookups.push(channelId);
                return ['u1', 'u2'];
            }
        },
        clientHub: { broadcast: (e, ids) => deliveries.push({ e, ids }) }
    });

    await deliver(event);
    await deliver(event);
    await deliver({ data: {} });
    assert.deepEqual(lookups, ['channel-1']);
    assert.deepEqual(deliveries, [{ e: event, ids: ['u1', 'u2'] }]);
});
