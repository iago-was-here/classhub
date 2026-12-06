/** Loga método e caminho, sem a query string (pode conter ticket ou token). */
function createRequestLogger(log) {
    return function requestLogger(req, res, next) {
        const safePath = req.url.split('?')[0];
        log.log(`[API Gateway] Requisição: ${req.method} ${safePath}`);
        next();
    };
}

module.exports = { createRequestLogger };
