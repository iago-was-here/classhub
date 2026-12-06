/**
 * Erros de aplicação. Cada erro carrega o status HTTP e, quando a rota exige,
 * campos extras do corpo (ex.: `valid: false` nas rotas de validação de token).
 * A tradução para HTTP fica em um único lugar (http/middleware/error-handler).
 */
class AppError extends Error {
    constructor(message, status, extraBody = {}) {
        super(message);
        this.name = new.target.name;
        this.status = status;
        this.extraBody = extraBody;
    }
}

class ValidationError extends AppError {
    constructor(message = 'Requisição inválida', extraBody) {
        super(message, 400, extraBody);
    }
}

class UnauthorizedError extends AppError {
    constructor(message = 'Não autorizado', extraBody) {
        super(message, 401, extraBody);
    }
}

class ForbiddenError extends AppError {
    constructor(message = 'Acesso negado', extraBody) {
        super(message, 403, extraBody);
    }
}

class NotFoundError extends AppError {
    constructor(message = 'Recurso não encontrado', extraBody) {
        super(message, 404, extraBody);
    }
}

class ConflictError extends AppError {
    constructor(message = 'Conflito', extraBody) {
        super(message, 409, extraBody);
    }
}

module.exports = {
    AppError,
    ValidationError,
    UnauthorizedError,
    ForbiddenError,
    NotFoundError,
    ConflictError
};
