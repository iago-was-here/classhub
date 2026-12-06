const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const { ConflictError, UnauthorizedError, NotFoundError } = require('../src/domain/errors');
const { createPasswordHasher } = require('../src/security/password-hasher');
const { createTokenService } = require('../src/security/token-service');
const { createAuthService } = require('../src/services/auth-service');
const { createPasswordResetService } = require('../src/services/password-reset-service');
const { createUserRoleService } = require('../src/services/user-role-service');

const silentLog = { log: () => {}, error: () => {} };
const passwordHasher = createPasswordHasher({ rounds: 4 });
const tokenService = createTokenService({ secret: 'test-secret' });

function legacyUser(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
    return { id: 'u1', name: 'Legado', username: 'legado', email: 'legado@x.com', role: 'aluno', password_hash: hash };
}

test('login with a legacy scrypt hash rewrites it as bcrypt, conditioned on the old hash', async () => {
    const user = legacyUser('senhaantiga');
    let replaced;
    const users = {
        async findByUsername() { return user; },
        async replacePasswordHash(input) { replaced = input; return true; }
    };
    const service = createAuthService({ users, passwordHasher, tokenService, log: silentLog });

    const session = await service.login({ username: 'legado', password: 'senhaantiga' });

    assert.equal(session.user.username, 'legado');
    assert.equal(replaced.userId, 'u1');
    assert.equal(replaced.currentHash, user.password_hash);
    assert.match(replaced.newHash, /^\$2[aby]\$/);
});

test('a failed hash upgrade does not block the login', async () => {
    const users = {
        async findByUsername() { return legacyUser('senhaantiga'); },
        async replacePasswordHash() { throw new Error('db down'); }
    };
    const service = createAuthService({ users, passwordHasher, tokenService, log: silentLog });
    const session = await service.login({ username: 'legado', password: 'senhaantiga' });
    assert.ok(session.token);
});

test('invalid credentials and tokens are rejected with valid: false', async () => {
    const users = { async findByUsername() { return null; } };
    const service = createAuthService({ users, passwordHasher, tokenService, log: silentLog });
    await assert.rejects(service.login({ username: 'x', password: 'y' }), (error) =>
        error instanceof UnauthorizedError && error.extraBody.valid === false);
    assert.throws(() => service.verifyToken('abc'), UnauthorizedError);
});

test('verifyToken returns the claims used by the other services', () => {
    const service = createAuthService({ users: {}, passwordHasher, tokenService, log: silentLog });
    const token = tokenService.sign({ id: 'u1', email: 'a@x.com', username: 'a', role: 'professor' });
    assert.deepEqual(service.verifyToken(token), { user: 'a@x.com', user_id: 'u1', role: 'professor' });
});

test('password reset stores only the token hash and fails for an unknown or used token', async () => {
    let saved;
    let logged = '';
    const users = {
        async saveResetToken(input) { saved = input; return { username: 'ana', email: input.email }; },
        async resetPasswordWithToken({ tokenHash }) {
            return tokenHash === saved.tokenHash ? { id: 'u1', username: 'ana' } : null;
        }
    };
    const service = createPasswordResetService({
        users, passwordHasher, ttlMinutes: 15, log: { log: (line) => { logged += line; } }
    });

    await service.requestReset({ email: 'ana@x.com' });
    const rawToken = logged.match(/: ([0-9a-f]{48}) /)[1];
    assert.notEqual(saved.tokenHash, rawToken);
    assert.equal(saved.ttlMinutes, 15);

    const user = await service.resetPassword({ email: 'ana@x.com', token: rawToken, newPassword: 'novasenha1' });
    assert.equal(user.id, 'u1');
    await assert.rejects(
        service.resetPassword({ email: 'ana@x.com', token: 'errado', newPassword: 'novasenha1' }),
        UnauthorizedError
    );
});

test('listing users exposes only public fields and the creation date', async () => {
    const service = createUserRoleService({
        users: {
            async listUsers(filters) {
                assert.deepEqual(filters, { search: 'ana', role: null, limit: 20, offset: 0 });
                return {
                    users: [{ id: 'u1', name: 'Ana', username: 'ana', email: 'a@x.com', role: 'aluno', password_hash: 'h', created_at: 'd' }],
                    total: 1
                };
            }
        }
    });
    assert.deepEqual(await service.listUsers({ search: 'ana', role: null, limit: 20, offset: 0 }), {
        users: [{ id: 'u1', name: 'Ana', username: 'ana', email: 'a@x.com', role: 'aluno', createdAt: 'd' }],
        total: 1
    });
});

test('an admin actor cannot demote themselves, but can change others', async () => {
    const updates = [];
    const service = createUserRoleService({
        users: { async updateRole(username, role) { updates.push([username, role]); return { id: 'x', username, role }; } }
    });
    const actor = { id: 'u9', username: 'adm' };

    await assert.rejects(service.changeRole({ username: 'adm', role: 'professor', actor }), ConflictError);
    assert.equal(updates.length, 0);
    await service.changeRole({ username: 'adm', role: 'admin', actor });
    await service.changeRole({ username: 'ana', role: 'professor', actor });
    await service.changeRole({ username: 'adm', role: 'aluno' });
    assert.deepEqual(updates, [['adm', 'admin'], ['ana', 'professor'], ['adm', 'aluno']]);
});

test('changing the role of an unknown user is a 404', async () => {
    const service = createUserRoleService({ users: { async updateRole() { return null; } } });
    await assert.rejects(service.changeRole({ username: 'x', role: 'admin' }), NotFoundError);
});
