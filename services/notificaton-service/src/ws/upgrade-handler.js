/**
 * Handler do evento 'upgrade': valida caminho, Origin e token, nessa ordem,
 * antes de aceitar o WebSocket. O cliente não chega aqui direto: o gateway
 * troca o ticket de uso único pelo token e encaminha para /ws?token=...
 */
const WS_PATH = '/ws';

function sendUpgradeError(socket, status, message) {
    if (socket.destroyed) return;
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
}

function createUpgradeHandler({ authClient, allowedOrigins = [], clientHub }) {
    return async function handleUpgrade(req, socket, head) {
        let requestUrl;
        try {
            requestUrl = new URL(req.url, 'http://localhost');
        } catch (error) {
            return sendUpgradeError(socket, 400, 'Bad Request');
        }

        if (requestUrl.pathname !== WS_PATH) {
            return sendUpgradeError(socket, 404, 'Not Found');
        }

        const origin = req.headers.origin;
        if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
            return sendUpgradeError(socket, 403, 'Forbidden');
        }

        const token = requestUrl.searchParams.get('token');
        if (!token) return sendUpgradeError(socket, 401, 'Unauthorized');

        try {
            const user = await authClient.validateToken(token);
            if (!user) return sendUpgradeError(socket, 401, 'Unauthorized');
            clientHub.accept(req, socket, head, user);
        } catch (error) {
            sendUpgradeError(socket, 503, 'Service Unavailable');
        }
    };
}

module.exports = { WS_PATH, createUpgradeHandler, sendUpgradeError };
