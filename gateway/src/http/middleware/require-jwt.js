const { UnauthorizedError } = require('../../domain/errors');
const { extractBearerToken } = require('../../security/jwt');

/**
 * Exige `Authorization: Bearer <jwt>` válido. Em caso de sucesso expõe o
 * payload em `req.user` e o token bruto em `req.jwtToken`.
 */
function createRequireJwt({ jwtVerifier }) {
    return function requireJwt(req, res, next) {
        const token = extractBearerToken(req.headers.authorization);
        if (!token) {
            return next(new UnauthorizedError('Token JWT obrigatório'));
        }

        try {
            req.user = jwtVerifier.verify(token);
            req.jwtToken = token;
        } catch {
            return next(new UnauthorizedError('Token JWT inválido ou expirado'));
        }
        return next();
    };
}

module.exports = { createRequireJwt };
