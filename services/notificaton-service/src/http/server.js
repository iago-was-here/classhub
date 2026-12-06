/**
 * Junta o handler HTTP e o WebSocket em um único servidor na mesma porta.
 */
const http = require('node:http');
const { createClientHub } = require('../ws/client-hub');
const { createUpgradeHandler } = require('../ws/upgrade-handler');
const { createApp } = require('./app');

function createNotificationServer({
    authClient,
    channelMembers,
    allowedOrigins = [],
    heartbeatIntervalMs = 30000,
    log = console
}) {
    let brokerReady = false;
    const clientHub = createClientHub({ heartbeatIntervalMs });
    const server = http.createServer(createApp({
        channelMembers,
        clientHub,
        isBrokerReady: () => brokerReady,
        log
    }));
    server.on('upgrade', createUpgradeHandler({ authClient, allowedOrigins, clientHub }));

    function setBrokerReady(ready) {
        brokerReady = ready;
    }

    function close() {
        clientHub.close();
        return new Promise((resolve, reject) => {
            if (!server.listening) return resolve();
            server.close((error) => error ? reject(error) : resolve());
        });
    }

    return { server, broadcast: clientHub.broadcast, setBrokerReady, close };
}

module.exports = { createNotificationServer };
