/**
 * Erros de aplicação. Cada erro carrega o status HTTP correspondente, para que
 * a camada HTTP faça a tradução em um único lugar (http/middleware/error-handler).
 */
class AppError extends Error {
    constructor(message, status) {
        super(message);
        this.name = new.target.name;
        this.status = status;
    }
}

class ValidationError extends AppError {
    constructor(message = 'Requisição inválida') {
        super(message, 400);
    }
}

class UnauthorizedError extends AppError {
    constructor(message = 'Autenticação obrigatória') {
        super(message, 401);
    }
}

class ForbiddenError extends AppError {
    constructor(message = 'Acesso negado') {
        super(message, 403);
    }
}

class NotFoundError extends AppError {
    constructor(message = 'Recurso não encontrado') {
        super(message, 404);
    }
}

class ConflictError extends AppError {
    constructor(message = 'Conflito com o estado atual do recurso') {
        super(message, 409);
    }
}

class PayloadTooLargeError extends AppError {
    constructor(message = 'Requisição muito grande') {
        super(message, 413);
    }
}

class UnsupportedMediaTypeError extends AppError {
    constructor(message = 'Tipo de conteúdo não suportado') {
        super(message, 415);
    }
}

class ServiceUnavailableError extends AppError {
    constructor(message = 'Serviço indisponível') {
        super(message, 503);
    }
}

class ChannelNotFoundError extends NotFoundError {
    constructor(message = 'Canal não encontrado') {
        super(message);
    }
}

class NotChannelMemberError extends ForbiddenError {
    constructor(message = 'Inscreva-se no canal para acessar as mensagens') {
        super(message);
    }
}

class InvalidInviteCodeError extends ForbiddenError {
    constructor(message = 'Código de convite inválido') {
        super(message);
    }
}

class ChannelCreatorCannotLeaveError extends ConflictError {
    constructor(message = 'O criador do canal não pode sair dele') {
        super(message);
    }
}

module.exports = {
    AppError,
    ValidationError,
    UnauthorizedError,
    ForbiddenError,
    NotFoundError,
    ConflictError,
    PayloadTooLargeError,
    UnsupportedMediaTypeError,
    ServiceUnavailableError,
    ChannelNotFoundError,
    NotChannelMemberError,
    InvalidInviteCodeError,
    ChannelCreatorCannotLeaveError
};
