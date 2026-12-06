/**
 * Validação e normalização da entrada das rotas. Cada função recebe o corpo
 * bruto (pode ser undefined quando não há JSON) e devolve os dados limpos ou
 * lança ValidationError com a mensagem exibida ao cliente.
 */
const { ValidationError } = require('./errors');
const { isValidRole } = require('./roles');

const MIN_PASSWORD_LENGTH = 8;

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
    parseRecoveryRequest,
    parsePasswordReset
};
