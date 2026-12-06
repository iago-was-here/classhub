/** Emissão e verificação dos JWT de sessão (HS256, segredo em JWT_SECRET). */
const jwt = require('jsonwebtoken');
const { DEFAULT_ROLE } = require('../domain/roles');

function createTokenService({ secret, expiresIn = '1d' }) {
    return {
        sign(user) {
            return jwt.sign(
                {
                    sub: user.id,
                    email: user.email,
                    username: user.username,
                    role: user.role || DEFAULT_ROLE
                },
                secret,
                { expiresIn }
            );
        },

        /** Retorna o payload se o token for válido, ou null caso contrário. */
        verify(token) {
            try {
                return jwt.verify(token, secret);
            } catch {
                return null;
            }
        }
    };
}

module.exports = { createTokenService };
