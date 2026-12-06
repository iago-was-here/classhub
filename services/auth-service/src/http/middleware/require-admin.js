/**
 * Autoriza operações administrativas por dois caminhos:
 * - header `x-admin-key` igual a ADMIN_SECRET (comparação em tempo constante);
 * - `Authorization: Bearer <jwt>` de um usuário com papel 'admin'.
 */
const crypto = require('node:crypto');
const { ForbiddenError } = require('../../domain/errors');

function matchesAdminSecret(adminKey, adminSecret) {
    return Boolean(adminSecret)
        && typeof adminKey === 'string'
        && adminKey.length === adminSecret.length
        && crypto.timingSafeEqual(Buffer.from(adminKey), Buffer.from(adminSecret));
}

function bearerToken(authorizationHeader = '') {
    const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
}

function createRequireAdmin({ adminSecret, tokenService }) {
    function isAdmin(req) {
        if (matchesAdminSecret(req.headers['x-admin-key'], adminSecret)) {
            return true;
        }
        const token = bearerToken(req.headers.authorization);
        return Boolean(token) && tokenService.verify(token)?.role === 'admin';
    }

    return function requireAdmin(req, res, next) {
        if (!isAdmin(req)) {
            throw new ForbiddenError('Acesso negado: apenas administradores podem alterar papéis de usuário');
        }
        next();
    };
}

module.exports = { createRequireAdmin };
