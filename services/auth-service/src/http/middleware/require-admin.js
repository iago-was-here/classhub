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

/**
 * Em caso de sucesso, `req.adminActor` recebe o admin autenticado por JWT
 * ({ id, username }) ou null quando a chamada usou x-admin-key.
 */
function createRequireAdmin({ adminSecret, tokenService }) {
    function resolveAdmin(req) {
        if (matchesAdminSecret(req.headers['x-admin-key'], adminSecret)) {
            return { actor: null };
        }
        const token = bearerToken(req.headers.authorization);
        const claims = token ? tokenService.verify(token) : null;
        return claims?.role === 'admin' ? { actor: { id: claims.sub, username: claims.username } } : null;
    }

    return function requireAdmin(req, res, next) {
        const admin = resolveAdmin(req);
        if (!admin) {
            throw new ForbiddenError('Acesso negado: apenas administradores podem gerenciar usuários');
        }
        req.adminActor = admin.actor;
        next();
    };
}

module.exports = { createRequireAdmin };
