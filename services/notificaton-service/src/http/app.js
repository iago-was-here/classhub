/**
 * Handler HTTP do serviço (node:http puro, sem Express: só há /health).
 * Recebe as dependências prontas para facilitar os testes.
 */
const { createErrorHandler, notFound } = require('./middleware/error-handler');
const { createHealthRoute } = require('./routes/health.routes');

function createApp({ channelMembers, clientHub, isBrokerReady, log = console }) {
    const routes = [
        createHealthRoute({ channelMembers, clientHub, isBrokerReady })
    ];
    const handleError = createErrorHandler(log);

    return async function app(req, res) {
        const route = routes.find((candidate) => candidate.method === req.method && candidate.path === req.url);
        try {
            if (!route) return notFound(req, res);
            return await route.handler(req, res);
        } catch (error) {
            return handleError(error, req, res);
        }
    };
}

module.exports = { createApp };
