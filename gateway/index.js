const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { createProxyMiddleware } = require('http-proxy-middleware');

const app = express();
const PORT = Number(process.env.PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || !JWT_SECRET.trim()) {
    console.error('[API Gateway] ERRO FATAL: Variável de ambiente JWT_SECRET não definida.');
    process.exit(1);
}

const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'http://auth-service:8081';
const MESSAGE_SERVICE_URL = process.env.MESSAGE_SERVICE_URL || 'http://lb:8082';
const NOTIFICATION_SERVICE_URL = process.env.NOTIFICATION_SERVICE_URL || 'http://lb:8083';
const WS_TICKET_TTL_MS = 30 * 1000;

const ALLOWED_ORIGINS = new Set(
    (process.env.WS_ALLOWED_ORIGINS || 'https://localhost,http://localhost:3000,http://127.0.0.1:3000')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
);

const wsTickets = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [ticket, entry] of wsTickets.entries()) {
        if (entry.expiresAt <= now) {
            wsTickets.delete(ticket);
        }
    }
}, 15 * 1000).unref();

app.use(cors());

app.use((req, res, next) => {
    const safePath = req.url.split('?')[0];
    console.log(`[API Gateway] Requisição: ${req.method} ${safePath}`);
    next();
});

function extractBearerToken(req) {
    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
}

function requireJwt(req, res, next) {
    const token = extractBearerToken(req);
    if (!token) {
        return res.status(401).json({
            success: false,
            error: 'Token JWT obrigatório'
        });
    }

    try {
        const payload = jwt.verify(token, JWT_SECRET);
        req.user = payload;
        req.jwtToken = token;
        return next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            error: 'Token JWT inválido ou expirado'
        });
    }
}

function sendUpgradeError(socket, statusCode, statusText, message) {
    if (socket.destroyed) return;
    const body = JSON.stringify({ success: false, error: message });
    socket.write(
        `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
        `Content-Type: application/json\r\n` +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        `Connection: close\r\n\r\n` +
        body
    );
    socket.destroy();
}

function handleProxyError(targetUrl) {
    return (err, req, res) => {
        console.error(`[Gateway Error] Falha ao rotear para ${targetUrl}:`, err.message);
        if (res && typeof res.status === 'function' && !res.headersSent) {
            res.status(503).json({ success: false, error: 'Serviço temporariamente indisponível' });
        } else if (res && typeof res.destroy === 'function') {
            res.destroy();
        }
    };
}

// Emissão de ticket temporário e de uso único para conexão WebSocket
app.post('/api/ws/ticket', requireJwt, (req, res) => {
    const ticket = crypto.randomBytes(24).toString('hex');
    wsTickets.set(ticket, {
        token: req.jwtToken,
        userId: req.user.sub,
        email: req.user.email,
        expiresAt: Date.now() + WS_TICKET_TTL_MS
    });

    return res.status(200).json({
        success: true,
        ticket,
        expiresIn: Math.floor(WS_TICKET_TTL_MS / 1000)
    });
});

// Protege rotas REST antes de repassar aos microsserviços
app.use('/api/channels', requireJwt);
app.use('/api/messages', requireJwt);

const routes = {
    '/api/auth': AUTH_SERVICE_URL,
    '/api/messages': MESSAGE_SERVICE_URL,
    '/api/channels': MESSAGE_SERVICE_URL
};

for (const [pathPrefix, targetUrl] of Object.entries(routes)) {
    app.use(createProxyMiddleware({
        pathFilter: pathPrefix,
        target: targetUrl,
        changeOrigin: true,
        on: {
            error: handleProxyError(targetUrl)
        }
    }));
}

// Proxy WebSocket SEM `ws: true` e SEM `app.use(wsProxy)`: com `ws: true` a biblioteca se inscreve
// sozinha no evento 'upgrade' do servidor e repassa o handshake em paralelo à verificação de ticket
// abaixo (condição de corrida). Assim, o único caminho de upgrade é o handler de ticket, que chama
// `wsProxy.upgrade(...)` explicitamente após validar Origin e consumir o ticket.
const wsProxy = createProxyMiddleware({
    pathFilter: '/ws',
    target: NOTIFICATION_SERVICE_URL,
    changeOrigin: true,
    on: {
        error: handleProxyError(NOTIFICATION_SERVICE_URL)
    }
});

app.get('/health', (req, res) => {
    res.status(200).json({ status: 'Gateway OK' });
});

const server = http.createServer(app);

// Valida Origin e consome o ticket de uso único no handshake WebSocket
server.on('upgrade', (req, socket, head) => {
    let parsedUrl;
    try {
        parsedUrl = new URL(req.url, 'http://localhost');
    } catch {
        return sendUpgradeError(socket, 400, 'Bad Request', 'Requisição WebSocket inválida');
    }

    if (parsedUrl.pathname !== '/ws') {
        return sendUpgradeError(socket, 404, 'Not Found', 'Rota WebSocket não encontrada');
    }

    const origin = req.headers.origin;
    if (!origin || !ALLOWED_ORIGINS.has(origin)) {
        return sendUpgradeError(socket, 403, 'Forbidden', 'Origem WebSocket não autorizada');
    }

    const ticket = parsedUrl.searchParams.get('ticket');
    if (!ticket) {
        return sendUpgradeError(socket, 401, 'Unauthorized', 'Ticket WebSocket obrigatório');
    }

    const entry = wsTickets.get(ticket);
    wsTickets.delete(ticket);

    if (!entry || entry.expiresAt <= Date.now()) {
        return sendUpgradeError(socket, 401, 'Unauthorized', 'Ticket WebSocket inválido, expirado ou já utilizado');
    }

    delete req.headers['x-user-id'];
    delete req.headers['x-user-email'];
    delete req.headers['x-user-role'];

    req.url = `/ws?token=${encodeURIComponent(entry.token)}`;

    return wsProxy.upgrade(req, socket, head);
});

server.listen(PORT, () => {
    console.log(`API Gateway do ClassHub rodando na porta ${PORT}`);
});