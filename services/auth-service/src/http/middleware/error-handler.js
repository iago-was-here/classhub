const { AppError } = require('../../domain/errors');

/** Tradução centralizada de erros para respostas HTTP `{ error }` (com `valid: false` quando a rota usa). */
function createErrorHandler(log) {
    // eslint-disable-next-line no-unused-vars
    return function errorHandler(error, req, res, next) {
        if (error instanceof AppError) {
            return res.status(error.status).json({ ...error.extraBody, error: error.message });
        }
        if (error.type === 'entity.too.large') {
            return res.status(413).json({ error: 'Requisição muito grande' });
        }
        if (error instanceof SyntaxError && error.status === 400) {
            return res.status(400).json({ error: 'JSON inválido' });
        }
        log.error('[Auth Service] Erro inesperado:', error.message);
        return res.status(500).json({ error: 'Erro interno' });
    };
}

module.exports = { createErrorHandler };
