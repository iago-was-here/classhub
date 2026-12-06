/**
 * Validação e normalização da entrada das rotas. Cada função recebe o corpo
 * bruto (pode ser undefined quando não há JSON) e devolve os dados limpos ou
 * lança ValidationError com a mensagem exibida ao cliente.
 */
const { ValidationError } = require('./errors');
const { isValidRole } = require('./roles');

const MIN_PASSWORD_LENGTH = 8;
const MAX_SEARCH_LENGTH = 100;
const DEFAULT_USERS_PAGE_SIZE = 20;
const MAX_USERS_PAGE_SIZE = 100;

function trimmed(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeEmail(email) {
    return trimmed(email).toLowerCase();
}

function isValidPassword(password) {
    return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH;
}

function parseCredentials(body = {}) {
    const username = trimmed(body.username);
    const { password } = body;
    if (!username || typeof password !== 'string') {
        throw new ValidationError('Nome de usuário e senha são obrigatórios', { valid: false });
    }
    return { username, password };
}

function parseRegistration(body = {}) {
    const input = {
        name: trimmed(body.name),
        username: trimmed(body.username),
        email: normalizeEmail(body.email),
        password: body.password
    };
    if (!input.name || !input.username || !input.email || !isValidPassword(input.password)) {
        throw new ValidationError('Nome, username, email e senha (mínimo de 8 caracteres) são obrigatórios');
    }
    return input;
}

function parseRoleChange(params = {}, body = {}) {
    const username = trimmed(params.username);
    const role = trimmed(body.role).toLowerCase();
    if (!username || !isValidRole(role)) {
        throw new ValidationError("Username e papel válido ('aluno', 'professor' ou 'admin') são obrigatórios");
    }
    return { username, role };
}

function parseInteger(value, fallback) {
    if (value === undefined || value === '') return fallback;
    const parsed = Number(value);
    return Number.isInteger(parsed) ? parsed : NaN;
}

/** Filtros da listagem administrativa de usuários (GET /api/auth/users). */
function parseUserListQuery(query = {}) {
    const search = trimmed(query.search);
    const role = trimmed(query.role).toLowerCase();
    const limit = parseInteger(query.limit, DEFAULT_USERS_PAGE_SIZE);
    const offset = parseInteger(query.offset, 0);
    if (search.length > MAX_SEARCH_LENGTH) {
        throw new ValidationError(`A busca deve ter no máximo ${MAX_SEARCH_LENGTH} caracteres`);
    }
    if (role && !isValidRole(role)) {
        throw new ValidationError("Filtro de papel inválido (use 'aluno', 'professor' ou 'admin')");
    }
    if (!Number.isInteger(limit) || !Number.isInteger(offset) || offset < 0) {
        throw new ValidationError('Paginação inválida');
    }
    return {
        search: search || null,
        role: role || null,
        limit: Math.min(Math.max(limit, 1), MAX_USERS_PAGE_SIZE),
        offset
    };
}

function parseRecoveryRequest(body = {}) {
    const email = normalizeEmail(body.email);
    if (!email) {
        throw new ValidationError('E-mail cadastrado é obrigatório');
    }
    return { email };
}

function parsePasswordReset(body = {}) {
    const email = normalizeEmail(body.email);
    // Aceita `token`/`reset_token` e `new_password`/`password` (compatibilidade com o frontend)
    const token = typeof body.token === 'string' ? body.token.trim() : trimmed(body.reset_token);
    const newPassword = body.new_password || body.password;
    if (!email || !token || !isValidPassword(newPassword)) {
        throw new ValidationError(
            'Email, token de recuperação e nova senha (mínimo de 8 caracteres) são obrigatórios'
        );
    }
    return { email, token, newPassword };
}

module.exports = {
    normalizeEmail,
    isValidPassword,
    parseCredentials,
    parseRegistration,
    parseRoleChange,
    parseUserListQuery,
    parseRecoveryRequest,
    parsePasswordReset
};
