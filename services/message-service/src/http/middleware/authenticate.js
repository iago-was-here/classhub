const { ServiceUnavailableError, UnauthorizedError } = require('../../domain/errors');

/** Token no header `Authorization: Bearer ...` ou, por compatibilidade, em `body.token`. */
function extractToken(req) {
    const authorization = req.get('authorization') || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    return match ? match[1] : req.body?.token;
}

/** Valida o token no Auth Service e disponibiliza o usuário em `req.user`. */
function createAuthenticate(authClient) {
    return async function authenticate(req, res, next) {
        const token = extractToken(req);
        if (typeof token !== 'string' || !token.trim()) {
            throw new UnauthorizedError('Autenticação obrigatória');
        }

        let user;
        try {
            user = await authClient.validateToken(token.trim());
        } catch (error) {
            throw new ServiceUnavailableError('Serviço de autenticação indisponível');
        }
        if (!user) {
            throw new UnauthorizedError('Token inválido ou expirado');
        }

        req.user = user;
        return next();
    };
}

module.exports = { createAuthenticate, extractToken };
