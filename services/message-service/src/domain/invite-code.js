/**
 * Códigos de convite dos canais: geração aleatória e normalização da entrada.
 * O alfabeto evita caracteres ambíguos (0/O, 1/I) para facilitar a digitação.
 */
const { randomInt } = require('node:crypto');
const { ValidationError } = require('./errors');

const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LENGTH = 8;
const INVITE_CODE_PATTERN = /^[A-Z0-9]{8}$/;

function generateInviteCode() {
    let code = '';
    for (let index = 0; index < INVITE_CODE_LENGTH; index += 1) {
        code += INVITE_CODE_ALPHABET[randomInt(INVITE_CODE_ALPHABET.length)];
    }
    return code;
}

/** Remove espaços e hífens e passa para maiúsculas; devolve '' se ausente. */
function normalizeInviteCode(rawCode) {
    return typeof rawCode === 'string' ? rawCode.replace(/[\s-]/g, '').toUpperCase() : '';
}

function validateInviteCode(rawCode) {
    const code = normalizeInviteCode(rawCode);
    if (!INVITE_CODE_PATTERN.test(code)) {
        throw new ValidationError(`O código de convite deve ter ${INVITE_CODE_LENGTH} letras ou números`);
    }
    return code;
}

module.exports = {
    INVITE_CODE_ALPHABET,
    INVITE_CODE_LENGTH,
    generateInviteCode,
    normalizeInviteCode,
    validateInviteCode
};
