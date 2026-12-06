/**
 * Erros de aplicação. Cada erro carrega o status HTTP; a tradução para a
 * resposta `{ success: false, error }` fica em http/middleware/error-handler.
 */
class AppError extends Error {
    constructor(message, status) {
        super(message);
        this.name = new.target.name;
        this.status = status;
    }
}

class UnauthorizedError extends AppError {
    constructor(message = 'Não autorizado') {
        super(message, 401);
    }
}

class NotFoundError extends AppError {
    constructor(message = 'Recurso não encontrado') {
        super(message, 404);
    }
}

module.exports = { AppError, UnauthorizedError, NotFoundError };
