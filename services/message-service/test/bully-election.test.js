const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp } = require('../src/http/app');
const { createBullyCoordinator, parseNodeId, parsePeerNodes } = require('../src/distributed/bully-election');

const silentLog = { log: () => {}, warn: () => {}, error: () => {} };

async function waitFor(predicate, timeoutMs = 4000, intervalMs = 25) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    throw new Error('Timeout aguardando condição no teste Bully');
}

test('parses numeric nodeId and peer list correctly', () => {
    assert.equal(parseNodeId('3', 'message-1'), 3);
    assert.equal(parseNodeId(undefined, 'message-2'), 2);
    assert.deepEqual(
        parsePeerNodes({ peerNodesEnv: '2=http://message-2:8082, 3=http://message-3:8082' }),
        [
            { nodeId: 2, url: 'http://message-2:8082' },
            { nodeId: 3, url: 'http://message-3:8082' }
        ]
    );
    assert.deepEqual(
        parsePeerNodes({ peerUrlsEnv: 'http://message-1:8082,http://message-3:8082' }),
        [
            { nodeId: 1, url: 'http://message-1:8082' },
            { nodeId: 3, url: 'http://message-3:8082' }
        ]
    );
});

test('elects highest-ID node, detects leader crash by heartbeat timeout, and re-elects when higher node returns', async () => {
    const configs = [
        { nodeId: 1, instanceId: 'message-1' },
        { nodeId: 2, instanceId: 'message-2' },
        { nodeId: 3, instanceId: 'message-3' }
    ];

    const nodes = new Map();
    const stubs = new Map();
    const stubAuthClient = { async validateToken() { return null; } };
    const stubStore = { async healthCheck() {} };

    // Cria e escuta primeiro via handler delegante para ter as portas reais antes de criar os coordenadores.
    for (const cfg of configs) {
        let delegate = null;
        const http = require('node:http');
        const server = http.createServer((req, res) => delegate(req, res));
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const url = `http://127.0.0.1:${server.address().port}`;
        stubs.set(cfg.nodeId, {
            cfg,
            server,
            url,
            setApp(app) {
                delegate = app;
            }
        });
    }

    for (const [id, entry] of stubs.entries()) {
        const peers = [];
        for (const [otherId, otherEntry] of stubs.entries()) {
            if (otherId !== id) peers.push({ nodeId: otherId, url: otherEntry.url });
        }
        const coordinator = createBullyCoordinator({
            nodeId: entry.cfg.nodeId,
            instanceId: entry.cfg.instanceId,
            peers,
            heartbeatIntervalMs: 80,
            electionTimeoutMs: 280,
            requestTimeoutMs: 250,
            coordinatorTimeoutMs: 300,
            initialDelayMs: 20,
            log: silentLog
        });
        const app = createApp({
            authClient: stubAuthClient,
            messageStore: stubStore,
            instanceId: entry.cfg.instanceId,
            electionCoordinator: coordinator,
            log: silentLog
        });
        entry.setApp(app);
        nodes.set(id, { cfg: entry.cfg, coordinator, app, server: entry.server, url: entry.url });
    }

    for (const node of nodes.values()) {
        node.coordinator.start();
    }

    try {
        // 1) Nó 3 (maior ID) deve vencer a eleição inicial
        await waitFor(() =>
            nodes.get(3).coordinator.getState().isLeader &&
            nodes.get(1).coordinator.getState().leaderId === 3 &&
            nodes.get(2).coordinator.getState().leaderId === 3
        );
        assert.equal(nodes.get(1).coordinator.getState().isLeader, false);
        assert.equal(nodes.get(2).coordinator.getState().isLeader, false);
        assert.equal(nodes.get(3).coordinator.getState().role, 'LEADER');

        // 2) Derruba o líder (nó 3): nó 2 deve detectar timeout de heartbeat e assumir liderança
        nodes.get(3).coordinator.stop();
        await new Promise((resolve) => nodes.get(3).server.close(resolve));

        await waitFor(() =>
            nodes.get(2).coordinator.getState().isLeader &&
            nodes.get(1).coordinator.getState().leaderId === 2
        );
        assert.equal(nodes.get(1).coordinator.getState().isLeader, false);
        assert.equal(nodes.get(2).coordinator.getState().role, 'LEADER');

        // 3) Nó 3 volta na mesma URL/porta: deve reivindicar liderança e nó 2 deve voltar a FOLLOWER
        const restartedServer = nodes.get(3).app.listen(new URL(nodes.get(3).url).port);
        await new Promise((resolve) => restartedServer.once('listening', resolve));
        nodes.get(3).server = restartedServer;
        nodes.get(3).coordinator.start();

        await waitFor(() =>
            nodes.get(3).coordinator.getState().isLeader &&
            !nodes.get(2).coordinator.getState().isLeader &&
            nodes.get(2).coordinator.getState().leaderId === 3 &&
            nodes.get(1).coordinator.getState().leaderId === 3
        );
    } finally {
        for (const node of nodes.values()) {
            node.coordinator.stop();
            await new Promise((resolve) => node.server.close(() => resolve()));
        }
    }
});
