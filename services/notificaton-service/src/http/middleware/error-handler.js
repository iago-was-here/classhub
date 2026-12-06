const { sendJson } = require('../respond');

/** Resposta padrão para rotas inexistentes. */
function notFound(req, res) {
    return sendJson(res, 404, { error: 'Rota não encontrada' });
}

/** Último recurso: erro inesperado em uma rota vira 500, sem derrubar o processo. */
function createErrorHandler(log = console) {
    return function handleError(error, req, res) {
        log.error('[Notification Service] Erro inesperado na rota HTTP:', error.message);
        if (res.headersSent) return res.destroy();
        return sendJson(res, 500, { error: 'Erro interno' });
    };
}

module.exports = { notFound, createErrorHandler };
