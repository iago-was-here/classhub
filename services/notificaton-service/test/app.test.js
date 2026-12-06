const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const { WebSocket } = require('ws');
const { createNotificationServer } = require('../src/http/server');
const { createApp } = require('../src/http/app');

const silentLog = { log: () => {}, error: () => {} };

async function listen(server) {
    server.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

async function withServer(options, run) {
    const service = createNotificationServer({
        authClient: { async validateToken(token) { return token === 'ok' ? { id: 'u1' } : null; } },
        channelMembers: { async healthCheck() {} },
        log: silentLog,
        ...options
    });
    const baseUrl = await listen(service.server);
    try {
        await run(service, baseUrl);
    } finally {
        await service.close();
    }
}

function upgradeStatus(url, options) {
    return new Promise((resolve, reject) => {
        const websocket = new WebSocket(url, options);
        websocket.once('unexpected-response', (request, response) => resolve(response.statusCode));
        websocket.once('open', () => {
            websocket.close();
            resolve(101);
        });
        websocket.once('error', reject);
    });
}

test('/health is 503 until the broker is ready', async () => {
    await withServer({}, async (service, baseUrl) => {
        let response = await fetch(`${baseUrl}/health`);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { status: 'unavailable', connectedClients: 0 });

        service.setBrokerReady(true);
        response = await fetch(`${baseUrl}/health`);
        assert.equal(response.status, 200);
    });
});

test('/health is 503 when the database is down', async () => {
    await withServer({ channelMembers: { async healthCheck() { throw new Error('db down'); } } }, async (service, baseUrl) => {
        service.setBrokerReady(true);
        const response = await fetch(`${baseUrl}/health`);
        assert.equal(response.status, 503);
        assert.equal((await response.json()).status, 'unavailable');
    });
});

test('/health counts connected WebSocket clients', async () => {
    await withServer({}, async (service, baseUrl) => {
        service.setBrokerReady(true);
        const websocket = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=ok`);
        await new Promise((resolve, reject) => {
            websocket.once('open', resolve);
            websocket.once('error', reject);
        });
        const response = await fetch(`${baseUrl}/health`);
        assert.deepEqual(await response.json(), { status: 'ok', connectedClients: 1 });
        websocket.close();
    });
});

test('unknown routes and methods return 404 JSON', async () => {
    await withServer({}, async (service, baseUrl) => {
        for (const [method, path] of [['GET', '/nope'], ['POST', '/health'], ['GET', '/health?x=1']]) {
            const response = await fetch(`${baseUrl}${path}`, { method });
            assert.equal(response.status, 404, `${method} ${path}`);
            assert.deepEqual(await response.json(), { error: 'Rota não encontrada' });
        }
    });
});

test('unexpected route errors become 500 without crashing', async () => {
    const app = createApp({
        channelMembers: { async healthCheck() {} },
        clientHub: { get size() { throw new Error('boom'); } },
        isBrokerReady: () => true,
        log: silentLog
    });
    const server = http.createServer(app);
    const baseUrl = await listen(server);
    try {
        const response = await fetch(`${baseUrl}/health`);
        assert.equal(response.status, 500);
        assert.deepEqual(await response.json(), { error: 'Erro interno' });
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('WebSocket upgrade validates path, token and origin', async () => {
    await withServer({ allowedOrigins: ['http://localhost:3000'] }, async (service, baseUrl) => {
        const wsUrl = baseUrl.replace('http', 'ws');
        assert.equal(await upgradeStatus(`${wsUrl}/other?token=ok`), 404);
        assert.equal(await upgradeStatus(`${wsUrl}/ws`), 401);
        assert.equal(await upgradeStatus(`${wsUrl}/ws?token=bad`), 401);
        assert.equal(await upgradeStatus(`${wsUrl}/ws?token=ok`, { origin: 'https://evil.example' }), 403);
        // Sem Origin (chamada servidor-a-servidor vinda do gateway) é aceito.
        assert.equal(await upgradeStatus(`${wsUrl}/ws?token=ok`), 101);
        assert.equal(await upgradeStatus(`${wsUrl}/ws?token=ok`, { origin: 'http://localhost:3000' }), 101);
    });
});

test('without WS_ALLOWED_ORIGINS any origin is accepted', async () => {
    await withServer({}, async (service, baseUrl) => {
        assert.equal(await upgradeStatus(`${baseUrl.replace('http', 'ws')}/ws?token=ok`, { origin: 'https://any.example' }), 101);
    });
});

test('heartbeat terminates clients that stop answering pings', async () => {
    await withServer({ heartbeatIntervalMs: 20 }, async (service, baseUrl) => {
        const websocket = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws?token=ok`, { autoPong: false });
        await new Promise((resolve, reject) => {
            websocket.once('open', resolve);
            websocket.once('error', reject);
        });
        const closed = new Promise((resolve) => websocket.once('close', resolve));
        await closed;
        const response = await fetch(`${baseUrl}/health`);
        assert.equal((await response.json()).connectedClients, 0);
    });
});
