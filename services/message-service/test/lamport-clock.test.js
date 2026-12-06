const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp } = require('../src/http/app');
const { LamportClock, parseLamportTimestamp } = require('../src/distributed/lamport-clock');
const { createPeerNotifier } = require('../src/distributed/peer-notifier');

const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';
const silentLog = { log: () => {}, warn: () => {}, error: () => {} };

test('LamportClock increments on send and computes max(local, received) + 1 on receive', () => {
    const clock = new LamportClock();
    assert.equal(clock.current(), 0);
    assert.equal(clock.tick(), 1);
    assert.equal(clock.tick(), 2);

    // Recebido maior que local: max(2, 5) + 1 = 6
    assert.equal(clock.receive(5), 6);
    // Recebido menor ou igual ao local: max(6, 3) + 1 = 7
    assert.equal(clock.receive(3), 7);
    assert.equal(clock.receive(7), 8);

    assert.throws(() => clock.receive(-1), RangeError);
    assert.throws(() => clock.receive('invalid'), RangeError);
});

test('parseLamportTimestamp accepts non-negative integers only', () => {
    assert.equal(parseLamportTimestamp(0), 0);
    assert.equal(parseLamportTimestamp(42), 42);
    assert.equal(parseLamportTimestamp('15'), 15);
    assert.equal(parseLamportTimestamp(-1), null);
    assert.equal(parseLamportTimestamp(1.5), null);
    assert.equal(parseLamportTimestamp(''), null);
    assert.equal(parseLamportTimestamp(null), null);
});

test('createPeerNotifier continues when a peer is unreachable', async () => {
    const calls = [];
    const notifier = createPeerNotifier({
        instanceId: 'message-1',
        peerUrls: ['http://message-2:8082', 'http://message-3:8082'],
        log: silentLog,
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            if (url.includes('message-2')) throw new Error('ECONNREFUSED');
            return { ok: true, status: 200 };
        }
    });

    const results = await notifier.notifyMessageSent(
        { id: 'msg-1', text: 'Oi' },
        { lamportTimestamp: 3 }
    );

    assert.equal(calls.length, 2);
    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'fulfilled');
    assert.equal(calls[1].options.headers['X-Lamport-Timestamp'], '3');
    assert.equal(calls[1].options.headers['X-Instance-Id'], 'message-1');
});

test('propagates Lamport timestamps across 3 Message instances', async () => {
    const ids = ['message-1', 'message-2', 'message-3'];
    const instances = [];

    const stubAuthClient = {
        async validateToken(token) {
            return token === 'valid-token' ? { id: 'user-1' } : null;
        }
    };
    const stubStore = {
        async healthCheck() {},
        async create(input) {
            return { id: `msg-${input.lamportTimestamp}`, ...input, createdAt: '2026-01-01T00:00:00.000Z' };
        }
    };

    // Inicia primeiro para obter as portas locais e configurar PEER_URLS reais entre as 3 instâncias.
    const peerUrlMap = new Map();
    for (const instanceId of ids) {
        const clock = new LamportClock();
        const peerUrlsRef = [];
        const dynamicNotifier = {
            notifyMessageSent(message, meta) {
                return createPeerNotifier({
                    instanceId,
                    peerUrls: peerUrlsRef,
                    log: silentLog
                }).notifyMessageSent(message, meta);
            }
        };

        const app = createApp({
            authClient: stubAuthClient,
            messageStore: stubStore,
            instanceId,
            lamportClock: clock,
            peerNotifier: dynamicNotifier,
            log: silentLog
        });
        const server = app.listen(0);
        await new Promise((resolve) => server.once('listening', resolve));
        const baseUrl = `http://127.0.0.1:${server.address().port}`;
        peerUrlMap.set(instanceId, baseUrl);
        instances.push({ instanceId, clock, server, baseUrl, peerUrlsRef });
    }

    for (const inst of instances) {
        for (const [otherId, url] of peerUrlMap.entries()) {
            if (otherId !== inst.instanceId) inst.peerUrlsRef.push(url);
        }
    }

    try {
        // 1) Envio pela message-1: clock 0 -> 1; message-2 e message-3 atualizam para max(0, 1) + 1 = 2
        const res1 = await fetch(`${instances[0].baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
            body: JSON.stringify({ text: 'Primeira mensagem' })
        });
        assert.equal(res1.status, 201);
        const body1 = await res1.json();
        assert.equal(body1.message.lamportTimestamp, 1);
        assert.equal(body1.message.instanceId, 'message-1');
        assert.equal(instances[0].clock.current(), 1);
        assert.equal(instances[1].clock.current(), 2);
        assert.equal(instances[2].clock.current(), 2);

        // 2) Envio pela message-2: clock 2 -> 3; message-1 -> max(1, 3)+1 = 4, message-3 -> max(2, 3)+1 = 4
        const res2 = await fetch(`${instances[1].baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
            body: JSON.stringify({ text: 'Segunda mensagem' })
        });
        assert.equal(res2.status, 201);
        const body2 = await res2.json();
        assert.equal(body2.message.lamportTimestamp, 3);
        assert.equal(body2.message.instanceId, 'message-2');
        assert.equal(instances[0].clock.current(), 4);
        assert.equal(instances[1].clock.current(), 3);
        assert.equal(instances[2].clock.current(), 4);

        // 3) Envio pela message-3: clock 4 -> 5; message-1 e message-2 -> 6
        const res3 = await fetch(`${instances[2].baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-token' },
            body: JSON.stringify({ text: 'Terceira mensagem' })
        });
        assert.equal(res3.status, 201);
        const body3 = await res3.json();
        assert.equal(body3.message.lamportTimestamp, 5);
        assert.equal(body3.message.instanceId, 'message-3');
        assert.equal(instances[0].clock.current(), 6);
        assert.equal(instances[1].clock.current(), 6);
        assert.equal(instances[2].clock.current(), 5);
    } finally {
        await Promise.all(instances.map((inst) => new Promise((resolve) => inst.server.close(resolve))));
    }
});
