const { stripIdentityHeaders } = require('../../domain/identity-headers');

/** Impede que o cliente forje headers de identidade repassados aos serviços. */
function stripIdentityHeadersMiddleware(req, res, next) {
    stripIdentityHeaders(req.headers);
    next();
}

module.exports = { stripIdentityHeadersMiddleware };
