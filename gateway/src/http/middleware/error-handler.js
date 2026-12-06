const { AppError, NotFoundError } = require('../../domain/errors');

function notFoundHandler(req, res, next) {
    next(new NotFoundError('Rota não encontrada'));
}

/** Tradução centralizada de erros para respostas `{ success: false, error }`. */
function createErrorHandler(log) {
    // eslint-disable-next-line no-unused-vars
    return function errorHandler(error, req, res, next) {
        if (error instanceof AppError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        log.error('[API Gateway] Erro inesperado:', error.message);
        return res.status(500).json({ success: false, error: 'Erro interno' });
    };
}

module.exports = { notFoundHandler, createErrorHandler };
