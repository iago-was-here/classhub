/**
 * Monta a aplicação Express do gateway: middlewares globais, emissão de ticket
 * WebSocket, proxies REST e tratamento central de erros. Recebe as dependências
 * prontas (injeção de dependência) para facilitar os testes.
 *
 * Não há body parser global: os proxies repassam o corpo da requisição em stream.
 */
const express = require('express');
const cors = require('cors');
const { createServiceProxy, restRoutes } = require('../proxy/service-proxies');
const { createRequestLogger } = require('./middleware/request-logger');
const { stripIdentityHeadersMiddleware } = require('./middleware/strip-identity-headers');
const { createRequireJwt } = require('./middleware/require-jwt');
const { notFoundHandler, createErrorHandler } = require('./middleware/error-handler');
const { createHealthRouter } = require('./routes/health.routes');
const { createWsTicketRouter } = require('./routes/ws-ticket.routes');

function createApp({ jwtVerifier, ticketStore, services, log = console }) {
    const requireJwt = createRequireJwt({ jwtVerifier });

    const app = express();
    app.disable('x-powered-by');
    app.use(cors());
    app.use(createRequestLogger(log));
    app.use(stripIdentityHeadersMiddleware);

    app.use(createWsTicketRouter({ ticketStore, requireJwt }));

    for (const route of restRoutes(services)) {
        if (route.requiresAuth) {
            app.use(route.prefix, requireJwt);
        }
        app.use(createServiceProxy({ prefix: route.prefix, target: route.target, log }));
    }

    app.use(createHealthRouter());

    app.use(notFoundHandler);
    app.use(createErrorHandler(log));

    return app;
}

module.exports = { createApp };
