const { AppError, NotFoundError, ServiceUnavailableError } = require('../../domain/errors');

const PG_FOREIGN_KEY_VIOLATION = '23503';

/**
 * Envolve um handler de caso de uso: erros de domínio passam direto; falhas de
 * infraestrutura (banco, rede) viram 503 com uma mensagem específica da operação.
 */
function createUseCaseHandler(log) {
    return function useCase(fallbackMessage, handler) {
        return async (req, res, next) => {
            try {
                return await handler(req, res, next);
            } catch (error) {
                if (error instanceof AppError) throw error;
                if (error.code === PG_FOREIGN_KEY_VIOLATION) {
                    throw new NotFoundError('Canal ou usuário não encontrado');
                }
                log.error('[Message Service] Falha na operação:', error.message);
                throw new ServiceUnavailableError(fallbackMessage);
            }
        };
    };
}

/** Tradução centralizada de erros para respostas HTTP `{ success: false, error }`. */
function createErrorHandler(log) {
    // eslint-disable-next-line no-unused-vars
    return function errorHandler(error, req, res, next) {
        if (error instanceof AppError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        if (error.type === 'entity.too.large') {
            return res.status(413).json({ success: false, error: 'Requisição muito grande' });
        }
        if (error instanceof SyntaxError && error.status === 400) {
            return res.status(400).json({ success: false, error: 'JSON inválido' });
        }
        log.error('[Message Service] Erro inesperado:', error.message);
        return res.status(500).json({ success: false, error: 'Erro interno' });
    };
}

module.exports = { createErrorHandler, createUseCaseHandler };
