const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { createPasswordHasher, isLegacyScryptHash } = require('../src/security/password-hasher');

const hasher = createPasswordHasher({ rounds: 4 });

function legacyHash(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

test('verifies bcrypt hashes', async () => {
    const hash = await hasher.hash('senha1234');
    assert.deepEqual(await hasher.verify('senha1234', hash), { valid: true, legacy: false });
    assert.deepEqual(await hasher.verify('errada123', hash), { valid: false, legacy: false });
});

test('verifies legacy scrypt hashes and flags them for migration', async () => {
    const hash = legacyHash('senhaantiga');
    assert.equal(isLegacyScryptHash(hash), true);
    assert.deepEqual(await hasher.verify('senhaantiga', hash), { valid: true, legacy: true });
    assert.deepEqual(await hasher.verify('errada123', hash), { valid: false, legacy: true });
});

test('rejects missing hashes', async () => {
    assert.deepEqual(await hasher.verify('x', null), { valid: false, legacy: false });
    assert.deepEqual(await hasher.verify('x', ''), { valid: false, legacy: false });
});
