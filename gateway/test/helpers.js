const http = require('node:http');
const jwt = require('jsonwebtoken');
const { createGateway } = require('../src/bootstrap');
const { loadConfig } = require('../src/config');

const JWT_SECRET = 'test-secret';
const ALLOWED_ORIGIN = 'http://localhost:3000';

const silentLog = { log() {}, error() {} };

function listen(server) {
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
    });
}

function close(server) {
    return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
    });
}

/**
 * Upstream falso: responde com o que recebeu (método, url, headers, corpo) e
 * aceita upgrade WebSocket respondendo 101, guardando a requisição recebida.
 */
async function startUpstream(name) {
    const upgrades = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                upstream: name,
                method: req.method,
                url: req.url,
                headers: req.headers,
                body: Buffer.concat(chunks).toString()
            }));
        });
    });
    server.on('upgrade', (req, socket) => {
        upgrades.push({ url: req.url, headers: req.headers });
        socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
        socket.end();
    });
    const url = await listen(server);
    return { server, url, upgrades };
}

/** Sobe gateway + upstreams falsos. `services` permite sobrescrever URLs. */
async function startGateway({ services = {} } = {}) {
    const auth = await startUpstream('auth');
    const message = await startUpstream('message');
    const notification = await startUpstream('notification');

    const config = loadConfig({
        JWT_SECRET,
        AUTH_SERVICE_URL: services.auth || auth.url,
        MESSAGE_SERVICE_URL: services.message || message.url,
        NOTIFICATION_SERVICE_URL: services.notification || notification.url,
        WS_ALLOWED_ORIGINS: ALLOWED_ORIGIN
    });
    const gateway = createGateway(config, { log: silentLog });
    const url = await listen(gateway.server);

    return {
        url,
        port: gateway.server.address().port,
        gateway,
        upstreams: { auth, message, notification },
        async stop() {
            for (const socket of gateway.upgradedSockets) socket.destroy();
            await Promise.all([close(gateway.server), close(auth.server), close(message.server), close(notification.server)]);
        }
    };
}

function signToken(payload = { sub: 'user-1', email: 'a@b.com', role: 'student' }, options = {}) {
    return jwt.sign(payload, JWT_SECRET, { expiresIn: '1h', ...options });
}

/** Faz um handshake WebSocket bruto e resolve com o status HTTP e o corpo. */
function wsHandshake(port, path, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path,
            headers: {
                Connection: 'Upgrade',
                Upgrade: 'websocket',
                'Sec-WebSocket-Version': '13',
                'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
                ...headers
            }
        });
        req.on('upgrade', (res, socket) => {
            socket.destroy();
            resolve({ status: res.statusCode });
        });
        req.on('response', (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }));
        });
        req.on('error', reject);
        req.end();
    });
}

module.exports = { JWT_SECRET, ALLOWED_ORIGIN, silentLog, startGateway, signToken, wsHandshake };
