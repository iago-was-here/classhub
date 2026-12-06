/**
 * Composition root: cria as dependências (JWT, tickets, proxies), sobe o
 * servidor HTTP com o handler de upgrade WebSocket e cuida do encerramento.
 */
const http = require('node:http');
const { createApp } = require('./http/app');
const { createJwtVerifier } = require('./security/jwt');
const { createWsTicketStore } = require('./security/ws-ticket-store');
const { createWsProxy } = require('./proxy/service-proxies');
const { createUpgradeHandler } = require('./ws/upgrade-handler');

function createGateway(config, { log = console } = {}) {
    const ticketStore = createWsTicketStore({
        ttlMs: config.ws.ticketTtlMs,
        sweepIntervalMs: config.ws.ticketSweepIntervalMs
    });

    const app = createApp({
        jwtVerifier: createJwtVerifier({ secret: config.jwtSecret }),
        ticketStore,
        services: config.services,
        log
    });

    const wsProxy = createWsProxy({ target: config.services.notification, log });
    const handleUpgrade = createUpgradeHandler({
        ticketStore,
        allowedOrigins: config.ws.allowedOrigins,
        wsProxy
    });

    const server = http.createServer(app);

    // Sockets de WebSocket saem do controle do servidor HTTP após o upgrade;
    // ficam registrados aqui para o shutdown conseguir fechá-los.
    const upgradedSockets = new Set();
    server.on('upgrade', (req, socket, head) => {
        upgradedSockets.add(socket);
        socket.once('close', () => upgradedSockets.delete(socket));
        handleUpgrade(req, socket, head);
    });

    return { app, server, ticketStore, upgradedSockets };
}

function start(config, { log = console } = {}) {
    const { server, ticketStore, upgradedSockets } = createGateway(config, { log });

    ticketStore.startSweeper();

    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, () => {
            server.off('error', reject);
            log.log(`API Gateway do ClassHub rodando na porta ${config.port}`);

            let shuttingDown = false;
            async function shutdown() {
                if (shuttingDown) return;
                shuttingDown = true;
                ticketStore.stopSweeper();
                const closed = new Promise((done) => server.close(() => done()));
                server.closeIdleConnections();
                for (const socket of upgradedSockets) socket.destroy();
                await closed;
            }

            resolve({ server, shutdown });
        });
    });
}

module.exports = { createGateway, start };
