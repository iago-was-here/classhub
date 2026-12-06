/**
 * Monta a aplicação Express: middlewares globais, serviços de aplicação e rotas.
 * Recebe as dependências prontas (injeção de dependência) para facilitar os testes.
 */
const express = require('express');
const { createAuthService } = require('../services/auth-service');
const { createPasswordResetService } = require('../services/password-reset-service');
const { createUserRoleService } = require('../services/user-role-service');
const { createRequireAdmin } = require('./middleware/require-admin');
const { createErrorHandler } = require('./middleware/error-handler');
const { createAuthRouter } = require('./routes/auth.routes');
const { createHealthRouter } = require('./routes/health.routes');

function createApp({
    users,
    passwordHasher,
    tokenService,
    adminSecret = '',
    resetTokenTtlMinutes = 15,
    log = console
}) {
    const authService = createAuthService({ users, passwordHasher, tokenService, log });
    const passwordResetService = createPasswordResetService({
        users,
        passwordHasher,
        ttlMinutes: resetTokenTtlMinutes,
        log
    });
    const userRoleService = createUserRoleService({ users });
    const requireAdmin = createRequireAdmin({ adminSecret, tokenService });

    const app = express();
    app.disable('x-powered-by');
    app.use(express.json());

    app.use(createHealthRouter({ users }));
    app.use(createAuthRouter({ authService, passwordResetService, userRoleService, requireAdmin }));

    app.use(createErrorHandler(log));

    return app;
}

module.exports = { createApp };
