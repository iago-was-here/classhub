const { stripIdentityHeaders } = require('../domain/identity-headers');

const WS_PATH = '/ws';

function sendUpgradeError(socket, statusCode, statusText, message) {
    if (socket.destroyed) return;
    const body = JSON.stringify({ success: false, error: message });
    socket.write(
        `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
        'Content-Type: application/json\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        'Connection: close\r\n\r\n' +
        body
    );
    socket.destroy();
}

/**
 * Handler do evento 'upgrade' do servidor HTTP: o ÚNICO caminho pelo qual um
 * handshake WebSocket chega ao Notification Service. Valida caminho, Origin e
 * ticket de uso único, nessa ordem, antes de chamar o proxy.
 */
function createUpgradeHandler({ ticketStore, allowedOrigins, wsProxy }) {
    return function handleUpgrade(req, socket, head) {
        let parsedUrl;
        try {
            parsedUrl = new URL(req.url, 'http://localhost');
        } catch {
            return sendUpgradeError(socket, 400, 'Bad Request', 'Requisição WebSocket inválida');
        }

        if (parsedUrl.pathname !== WS_PATH) {
            return sendUpgradeError(socket, 404, 'Not Found', 'Rota WebSocket não encontrada');
        }

        const origin = req.headers.origin;
        if (!origin || !allowedOrigins.has(origin)) {
            return sendUpgradeError(socket, 403, 'Forbidden', 'Origem WebSocket não autorizada');
        }

        const ticket = parsedUrl.searchParams.get('ticket');
        if (!ticket) {
            return sendUpgradeError(socket, 401, 'Unauthorized', 'Ticket WebSocket obrigatório');
        }

        const entry = ticketStore.consume(ticket);
        if (!entry) {
            return sendUpgradeError(socket, 401, 'Unauthorized', 'Ticket WebSocket inválido, expirado ou já utilizado');
        }

        stripIdentityHeaders(req.headers);
        req.url = `${WS_PATH}?token=${encodeURIComponent(entry.token)}`;

        return wsProxy.upgrade(req, socket, head);
    };
}

module.exports = { createUpgradeHandler, sendUpgradeError };
