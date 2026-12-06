const { createProxyMiddleware } = require('http-proxy-middleware');

/**
 * Casa o prefixo só em fronteira de segmento: `/api/auth` e `/api/auth/...`,
 * mas não `/api/authx` (que cai no 404 do gateway).
 */
function matchesPrefix(prefix) {
    return (pathname) => pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function createProxyErrorHandler(targetUrl, log) {
    return (err, req, res) => {
        log.error(`[Gateway Error] Falha ao rotear para ${targetUrl}:`, err.message);
        // Em requisições HTTP `res` é a resposta do Express; no upgrade é o socket.
        if (res && typeof res.status === 'function' && !res.headersSent) {
            res.status(503).json({ success: false, error: 'Serviço temporariamente indisponível' });
        } else if (res && typeof res.destroy === 'function') {
            res.destroy();
        }
    };
}

function createServiceProxy({ prefix, target, log }) {
    return createProxyMiddleware({
        pathFilter: matchesPrefix(prefix),
        target,
        changeOrigin: true,
        on: { error: createProxyErrorHandler(target, log) }
    });
}

/**
 * Rotas REST repassadas aos microsserviços. `requiresAuth` indica as que exigem
 * JWT válido no gateway (as de /api/auth são públicas: login, registro etc.).
 */
function restRoutes(services) {
    return [
        { prefix: '/api/auth', target: services.auth, requiresAuth: false },
        { prefix: '/api/messages', target: services.message, requiresAuth: true },
        { prefix: '/api/channels', target: services.message, requiresAuth: true }
    ];
}

/**
 * Proxy WebSocket SEM `ws: true` e fora do `app.use`: com `ws: true` a biblioteca
 * se inscreve sozinha no evento 'upgrade' do servidor e repassa o handshake em
 * paralelo à verificação de ticket (condição de corrida). O único caminho de
 * upgrade é o ws/upgrade-handler, que chama `wsProxy.upgrade(...)` explicitamente
 * depois de validar Origin e consumir o ticket.
 */
function createWsProxy({ target, log }) {
    return createProxyMiddleware({
        pathFilter: '/ws',
        target,
        changeOrigin: true,
        on: { error: createProxyErrorHandler(target, log) }
    });
}

module.exports = {
    matchesPrefix,
    createProxyErrorHandler,
    createServiceProxy,
    createWsProxy,
    restRoutes
};
