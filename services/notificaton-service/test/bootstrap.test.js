const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const { test } = require('node:test');
const { start } = require('../src/bootstrap');
const { loadConfig } = require('../src/config');

function fakeConnect() {
    const connections = [];
    async function connect() {
        const channel = new EventEmitter();
        channel.assertQueue = async () => ({ queue: 'amq.gen-1' });
        channel.assertExchange = async () => {};
        channel.bindQueue = async () => {};
        channel.prefetch = async () => {};
        channel.consume = async () => {};
        channel.close = async () => channel.emit('close');
        const connection = new EventEmitter();
        connection.createChannel = async () => channel;
        connection.createConfirmChannel = async () => channel;
        connection.close = async () => connection.emit('close');
        connections.push(connection);
        return connection;
    }
    return { connect, connections };
}

function testConfig(overrides = {}) {
    // Banco inexistente: o pool só conecta sob demanda, então a inicialização não depende dele.
    return { ...loadConfig({ PORT: '0', INSTANCE_NAME: 'test', DB_HOST: '127.0.0.1', DB_PORT: '1' }), ...overrides };
}

test('starts the server, connects to the broker and shuts down only once', async () => {
    const lines = [];
    const log = { log: (line) => lines.push(line), error: () => {} };
    const broker = fakeConnect();
    const { server, shutdown } = await start(testConfig(), { log, connect: broker.connect });

    assert.ok(server.listening);
    assert.match(lines[0], /^Notification Service \(test\) rodando na porta \d+$/);
    // Consumidor da fila + barramento de broadcast = duas conexões.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(broker.connections.length, 2);

    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 503, 'banco indisponível deixa o serviço unhealthy');

    const first = shutdown();
    const second = shutdown();
    assert.equal(first, second);
    await first;
    assert.equal(server.listening, false);
});

test('rejects when the port is already in use', async () => {
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, resolve));
    try {
        const broker = fakeConnect();
        await assert.rejects(
            start(testConfig({ port: blocker.address().port }), { log: { log: () => {}, error: () => {} }, connect: broker.connect }),
            /EADDRINUSE/
        );
        assert.equal(broker.connections.length, 0, 'não conecta ao broker se o servidor não subiu');
    } finally {
        blocker.close();
    }
});
