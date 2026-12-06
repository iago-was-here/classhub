const { sendJson } = require('../respond');

/**
 * GET /health: pronto quando o broker (fila + barramento) e o banco respondem.
 * Usado pelo healthcheck do docker compose e pelo balanceador.
 */
function createHealthRoute({ channelMembers, clientHub, isBrokerReady }) {
    return {
        method: 'GET',
        path: '/health',
        async handler(req, res) {
            let databaseReady = true;
            try {
                await channelMembers.healthCheck();
            } catch (error) {
                databaseReady = false;
            }
            const ready = isBrokerReady() && databaseReady;
            return sendJson(res, ready ? 200 : 503, {
                status: ready ? 'ok' : 'unavailable',
                connectedClients: clientHub.size
            });
        }
    };
}

module.exports = { createHealthRoute };
