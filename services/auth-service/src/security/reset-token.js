/**
 * Token de recuperação de senha: o valor bruto só aparece no log interno; o
 * banco guarda apenas o SHA-256, e o token é consumido em uma única query.
 */
const crypto = require('node:crypto');

function generateResetToken() {
    return crypto.randomBytes(24).toString('hex');
}

function hashResetToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

module.exports = { generateResetToken, hashResetToken };
