const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { EXCHANGE_NAME, startBroadcastBus } = require('../src/messaging/broadcast-bus');

function createFakeBroker() {
    let deliver;
    let markReady;
    const ready = new Promise((resolve) => {
        markReady = resolve;
    });
    const published = [];
    const calls = [];
    const channel = new EventEmitter();
    channel.assertExchange = async (...args) => calls.push(['assertExchange', ...args]);
    channel.assertQueue = async (...args) => {
        calls.push(['assertQueue', ...args]);
        return { queue: 'amq.gen-1' };
    };
    channel.bindQueue = async (...args) => calls.push(['bindQueue', ...args]);
    channel.consume = async (queue, handler, options) => {
        calls.push(['consume', queue, options]);
        deliver = handler;
        setImmediate(markReady);
    };
    channel.publish = (exchange, routingKey, content, options, callback) => {
        published.push({ exchange, routingKey, content, options });
        callback(null);
    };
    channel.close = async () => channel.emit('close');

    const connection = new EventEmitter();
    connection.createConfirmChannel = async () => channel;
    connection.close = async () => connection.emit('close');

    return { ready, calls, published, deliver: (m) => deliver(m), connect: async () => connection };
}

test('declares the non-durable fanout and an exclusive queue per instance', async () => {
    const broker = createFakeBroker();
    const states = [];
    const bus = startBroadcastBus({
        url: 'amqp://test',
        connect: broker.connect,
        onBroadcast: () => {},
        onConnectionChange: (ready) => states.push(ready)
    });
    await broker.ready;

    assert.equal(EXCHANGE_NAME, 'notifications.broadcast.v1');
    assert.deepEqual(broker.calls, [
        ['assertExchange', EXCHANGE_NAME, 'fanout', { durable: false }],
        ['assertQueue', '', { exclusive: true, autoDelete: true }],
        ['bindQueue', 'amq.gen-1', EXCHANGE_NAME, ''],
        ['consume', 'amq.gen-1', { noAck: true }]
    ]);
    assert.deepEqual(states, [true]);
    await bus.stop();
    assert.equal(states.at(-1), false);
});

test('publishes events with confirmation and delivers received ones locally', async () => {
    const broker = createFakeBroker();
    const received = [];
    const bus = startBroadcastBus({
        url: 'amqp://test',
        connect: broker.connect,
        onBroadcast: (event) => received.push(event)
    });
    await broker.ready;

    const event = { eventId: 'e1', data: { channelId: 'c1' } };
    await bus.publish(event);
    assert.equal(broker.published[0].exchange, EXCHANGE_NAME);
    assert.equal(broker.published[0].options.messageId, 'e1');
    assert.deepEqual(JSON.parse(broker.published[0].content.toString()), event);

    broker.deliver({ content: Buffer.from(JSON.stringify(event)) });
    broker.deliver({ content: Buffer.from('{invalid') });
    assert.deepEqual(received, [event]);
    await bus.stop();
});

test('publish fails while the bus is disconnected', async () => {
    const bus = startBroadcastBus({
        url: 'amqp://test',
        connect: async () => { throw new Error('down'); },
        onBroadcast: () => {},
        retryDelayMs: 5,
        log: { error: () => {} }
    });
    await assert.rejects(bus.publish({ eventId: 'e1' }), /Barramento de broadcast indisponível/);
    await bus.stop();
});

test('logs local delivery failures without breaking the bus', async () => {
    const broker = createFakeBroker();
    const errors = [];
    const bus = startBroadcastBus({
        url: 'amqp://test',
        connect: broker.connect,
        onBroadcast: async () => { throw new Error('db down'); },
        log: { error: (...args) => errors.push(args.join(' ')) }
    });
    await broker.ready;
    broker.deliver({ content: Buffer.from(JSON.stringify({ eventId: 'e1' })) });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(errors, ['[Notification Service] Falha no broadcast local: db down']);
    await bus.stop();
});
