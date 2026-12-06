/**
 * Hash de senhas com bcrypt, com suporte de leitura ao formato scrypt legado
 * ("<salt hex>:<scrypt hex 64 bytes>") usado antes da migração para bcrypt.
 */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const LEGACY_SCRYPT_PATTERN = /^[0-9a-f]+:[0-9a-f]{128}$/i;
const LEGACY_SCRYPT_KEY_LENGTH = 64;

function isLegacyScryptHash(storedHash) {
    return typeof storedHash === 'string' && LEGACY_SCRYPT_PATTERN.test(storedHash);
}

function legacyScryptMatches(password, storedHash) {
    const [salt, passwordHash] = storedHash.split(':');
    const calculatedHash = crypto.scryptSync(password, salt, LEGACY_SCRYPT_KEY_LENGTH);
    const expectedHash = Buffer.from(passwordHash, 'hex');
    return calculatedHash.length === expectedHash.length && crypto.timingSafeEqual(calculatedHash, expectedHash);
}

function createPasswordHasher({ rounds }) {
    return {
        hash(password) {
            return bcrypt.hash(password, rounds);
        },

        /**
         * Verifica a senha contra bcrypt ou contra o hash scrypt legado.
         * Retorna { valid, legacy } para que o login possa regravar hashes antigos como bcrypt.
         */
        async verify(password, storedHash) {
            if (typeof storedHash !== 'string' || !storedHash) {
                return { valid: false, legacy: false };
            }
            if (isLegacyScryptHash(storedHash)) {
                return { valid: legacyScryptMatches(password, storedHash), legacy: true };
            }
            return { valid: await bcrypt.compare(password, storedHash), legacy: false };
        }
    };
}

module.exports = { createPasswordHasher, isLegacyScryptHash };
