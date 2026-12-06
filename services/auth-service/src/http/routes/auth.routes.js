/**
 * Rotas /api/auth/*. Os handlers só traduzem HTTP <-> casos de uso; erros
 * lançados seguem para o error handler central (Express 5 trata async).
 */
const express = require('express');
const { UnauthorizedError } = require('../../domain/errors');
const {
    parseCredentials,
    parseRegistration,
    parseRoleChange,
    parseUserListQuery,
    parseRecoveryRequest,
    parsePasswordReset
} = require('../../domain/validation');

function createAuthRouter({ authService, passwordResetService, userRoleService, requireAdmin }) {
    const router = express.Router();

    // Login por usuário/senha ou validação de um token enviado no corpo
    router.post('/api/auth/check', async (req, res) => {
        const token = req.body?.token;
        if (token) {
            return res.status(200).json({ valid: true, ...authService.verifyToken(token) });
        }
        const session = await authService.login(parseCredentials(req.body));
        return res.status(200).json({ valid: true, ...session });
    });

    // Usado pelo gateway e pelo message-service para validar o JWT
    router.post('/api/auth/validate', (req, res) => {
        const token = req.body?.token;
        if (typeof token !== 'string' || !token) {
            throw new UnauthorizedError('Não autorizado', { valid: false });
        }
        return res.status(200).json({ valid: true, ...authService.verifyToken(token) });
    });

    router.post('/api/auth/create_user', async (req, res) => {
        const session = await authService.register(parseRegistration(req.body));
        return res.status(201).json(session);
    });

    router.get('/api/auth/users', requireAdmin, async (req, res) => {
        const { users, total } = await userRoleService.listUsers(parseUserListQuery(req.query));
        return res.status(200).json({ success: true, users, total });
    });

    router.patch('/api/auth/users/:username/role', requireAdmin, async (req, res) => {
        const user = await userRoleService.changeRole({
            ...parseRoleChange(req.params, req.body),
            actor: req.adminActor
        });
        return res.status(200).json({ success: true, user });
    });

    router.post('/api/auth/recover_password', async (req, res) => {
        await passwordResetService.requestReset(parseRecoveryRequest(req.body));
        return res.status(200).json({
            success: true,
            message: 'Se o e-mail estiver cadastrado, um token temporário de recuperação foi gerado.'
        });
    });

    router.post('/api/auth/reset_user_password', async (req, res) => {
        const user = await passwordResetService.resetPassword(parsePasswordReset(req.body));
        return res.status(200).json(authService.session(user));
    });

    return router;
}

module.exports = { createAuthRouter };
