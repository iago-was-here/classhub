/**
 * Mantém os clientes WebSocket conectados a esta instância: heartbeat
 * (ping/pong) para derrubar conexões mortas e entrega de eventos apenas
 * aos usuários indicados (membros do canal).
 */
const { WebSocket, WebSocketServer } = require('ws');

const MAX_BUFFERED_BYTES = 1024 * 1024;
const MAX_PAYLOAD_BYTES = 16 * 1024;

function createClientHub({ heartbeatIntervalMs = 30000 } = {}) {
    const websocketServer = new WebSocketServer({
        noServer: true,
        clientTracking: true,
        maxPayload: MAX_PAYLOAD_BYTES,
        perMessageDeflate: false
    });

    websocketServer.on('connection', (websocket) => {
        websocket.on('pong', () => {
            websocket.isAlive = true;
        });
        websocket.on('error', () => {});
    });

    const heartbeat = setInterval(() => {
        for (const websocket of websocketServer.clients) {
            if (!websocket.isAlive) {
                websocket.terminate();
                continue;
            }
            websocket.isAlive = false;
            websocket.ping();
        }
    }, heartbeatIntervalMs);
    heartbeat.unref();

    /** Conclui o handshake de um usuário já autenticado. */
    function accept(req, socket, head, user) {
        websocketServer.handleUpgrade(req, socket, head, (websocket) => {
            websocket.userId = user.id;
            websocket.isAlive = true;
            websocketServer.emit('connection', websocket, req);
        });
    }

    function broadcast(event, recipientIds) {
        const payload = JSON.stringify(event);
        const recipients = new Set(recipientIds);
        for (const websocket of websocketServer.clients) {
            if (websocket.readyState !== WebSocket.OPEN || !recipients.has(websocket.userId)) continue;
            if (websocket.bufferedAmount > MAX_BUFFERED_BYTES) {
                websocket.close(1013, 'Cliente lento');
                continue;
            }
            websocket.send(payload, (error) => {
                if (error) websocket.terminate();
            });
        }
    }

    function close() {
        clearInterval(heartbeat);
        for (const websocket of websocketServer.clients) websocket.close(1001, 'Serviço encerrando');
        websocketServer.close();
    }

    return {
        accept,
        broadcast,
        close,
        get size() {
            return websocketServer.clients.size;
        }
    };
}

module.exports = { createClientHub, MAX_BUFFERED_BYTES, MAX_PAYLOAD_BYTES };
