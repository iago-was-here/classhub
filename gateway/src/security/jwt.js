const jwt = require('jsonwebtoken');

// O Auth Service assina com HS256; fixar o algoritmo impede tokens com outro `alg`.
const ALLOWED_ALGORITHMS = ['HS256'];

function extractBearerToken(authorizationHeader = '') {
    const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
}

function createJwtVerifier({ secret }) {
    return {
        /** Retorna o payload do token ou lança o erro do jsonwebtoken. */
        verify(token) {
            return jwt.verify(token, secret, { algorithms: ALLOWED_ALGORITHMS });
        }
    };
}

module.exports = { extractBearerToken, createJwtVerifier, ALLOWED_ALGORITHMS };
