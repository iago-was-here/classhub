const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { QUEUE_NAME, DEAD_LETTER_QUEUE, startWorkQueueConsumer } = require('../src/messaging/work-queue-consumer');

function createFakeBroker() {
    let deliver;
    let markReady;
    const ready = new Promise((resolve) => {
        markReady = resolve;
    });
    const acknowledgements = [];
    const requeues = [];
    const published = [];
    const channel = new EventEmitter();
    channel.assertQueue = async (name, options) => {
        assert.ok([QUEUE_NAME, DEAD_LETTER_QUEUE].includes(name));
        assert.deepEqual(options, { durable: true });
    };
    channel.sendToQueue = (queue, content, options) => published.push({ queue, content, options });
    channel.prefetch = async (count) => assert.equal(count, 100);
    channel.consume = async (name, handler, options) => {
        assert.equal(name, QUEUE_NAME);
        assert.deepEqual(options, { noAck: false });
        deliver = handler;
        markReady();
    };
    channel.ack = (message) => acknowledgements.push(message);
    channel.nack = (message, allUpTo, requeue) => requeues.push({ message, allUpTo, requeue });
    channel.close = async () => channel.emit('close');

    const connection = new EventEmitter();
    connection.createChannel = async () => channel;
    connection.close = async () => connection.emit('close');

    return {
        ready,
        acknowledgements,
        requeues,
        published,
        deliver: (...args) => deliver(...args),
        connect: async () => connection
    };
}

function message(content) {
    return { content: Buffer.from(JSON.stringify(content)) };
}

test('acks a valid message event after delivery succeeds', async () => {
    const broker = createFakeBroker();
    const received = [];
    const stop = startWorkQueueConsumer({
        url: 'amqp://test',
        connect: broker.connect,
        onEvent: async (event) => received.push(event),
        onConnectionChange: () => {}
    });
    await broker.ready;

    const event = {
        eventId: 'event-1',
        type: 'message.created.v1',
        data: { id: 'message-1', channelId: 'channel-1', authorId: 'user-1', text: 'Olá' }
    };
    const incoming = message(event);
    await broker.deliver(incoming);

    assert.deepEqual(received, [event]);
    assert.deepEqual(broker.acknowledgements, [incoming]);
    await stop();
});

const silentLog = { error: () => {} };

test('sends malformed events straight to the dead letter queue', async () => {
    const broker = createFakeBroker();
    const stop = startWorkQueueConsumer({
        url: 'amqp://test',
        connect: broker.connect,
        onEvent: async () => {},
        retryDelayMs: 1,
        log: silentLog
    });
    await broker.ready;

    const invalid = { content: Buffer.from('{invalid') };
    await broker.deliver(invalid);
    assert.deepEqual(broker.acknowledgements, [invalid]);
    assert.equal(broker.published.length, 1);
    assert.equal(broker.published[0].queue, DEAD_LETTER_QUEUE);
    assert.equal(broker.published[0].options.headers['x-dead-letter-reason'], 'JSON inválido');
    await stop();
});

test('retries failed events and dead-letters them after the last attempt', async () => {
    const broker = createFakeBroker();
    const stop = startWorkQueueConsumer({
        url: 'amqp://test',
        connect: broker.connect,
        onEvent: async () => { throw new Error('temporary failure'); },
        retryDelayMs: 1,
        maxAttempts: 3,
        log: silentLog
    });
    await broker.ready;

    const event = {
        eventId: 'event-2',
        type: 'message.created.v1',
        data: { id: 'message-2', channelId: 'channel-1', authorId: 'user-1', text: 'Olá' }
    };
    await broker.deliver(message(event));
    assert.equal(broker.published[0].queue, QUEUE_NAME);
    assert.equal(broker.published[0].options.headers['x-attempts'], 1);

    const lastAttempt = { ...message(event), properties: { headers: { 'x-attempts': 2 } } };
    await broker.deliver(lastAttempt);
    assert.equal(broker.published[1].queue, DEAD_LETTER_QUEUE);
    assert.equal(broker.published[1].options.headers['x-attempts'], 3);
    assert.equal(broker.acknowledgements.length, 2);
    assert.deepEqual(broker.requeues, []);
    await stop();
});

test('dead-letters events that do not match message.created.v1 without calling onEvent', async () => {
    const broker = createFakeBroker();
    let called = false;
    const stop = startWorkQueueConsumer({
        url: 'amqp://test',
        connect: broker.connect,
        onEvent: async () => { called = true; },
        retryDelayMs: 1,
        log: silentLog
    });
    await broker.ready;

    await broker.deliver(message({ eventId: 'event-3', type: 'other.v1', data: {} }));
    assert.equal(called, false);
    assert.equal(broker.published[0].queue, DEAD_LETTER_QUEUE);
    assert.equal(broker.published[0].options.headers['x-dead-letter-reason'], 'evento incompatível com message.created.v1');
    assert.equal(broker.published[0].options.persistent, true);
    await stop();
});

test('passes the redelivered flag and attempt count to onEvent', async () => {
    const broker = createFakeBroker();
    const calls = [];
    const stop = startWorkQueueConsumer({
        url: 'amqp://test',
        connect: broker.connect,
        onEvent: async (event, meta) => calls.push(meta),
        log: silentLog
    });
    await broker.ready;

    const event = {
        eventId: 'event-4',
        type: 'message.created.v1',
        data: { id: 'message-4', channelId: 'channel-1', authorId: 'user-1', text: 'Olá' }
    };
    await broker.deliver({ ...message(event), fields: { redelivered: true }, properties: { headers: { 'x-attempts': 1 } } });
    assert.deepEqual(calls, [{ redelivered: true, attempts: 2 }]);
    await stop();
});
