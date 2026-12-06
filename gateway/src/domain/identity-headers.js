/**
 * Headers de identidade que o cliente nunca pode definir: são removidos antes
 * de repassar qualquer requisição (REST ou WebSocket) aos microsserviços.
 */
const IDENTITY_HEADERS = ['x-user-id', 'x-user-email', 'x-user-role'];

function stripIdentityHeaders(headers) {
    for (const name of IDENTITY_HEADERS) {
        delete headers[name];
    }
}

module.exports = { IDENTITY_HEADERS, stripIdentityHeaders };
