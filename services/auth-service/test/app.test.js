const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { createApp } = require('../src/http/app');
const { ConflictError } = require('../src/domain/errors');
const { createPasswordHasher } = require('../src/security/password-hasher');
const { createTokenService } = require('../src/security/token-service');

const tokenService = createTokenService({ secret: 'test-secret' });
const passwordHasher = createPasswordHasher({ rounds: 4 });
let server;
let baseUrl;
let databaseUp = true;
let listedWith;
const users = new Map();

before(async () => {
    users.set('ana', {
        id: 'u1', name: 'Ana', username: 'ana', email: 'ana@x.com', role: 'aluno',
        password_hash: await passwordHasher.hash('senha1234')
    });
    const app = createApp({
        passwordHasher,
        tokenService,
        adminSecret: 'admin-key',
        log: { log: () => {}, error: () => {} },
        users: {
            async healthCheck() { if (!databaseUp) throw new Error('down'); },
            async findByUsername(username) { return users.get(username) || null; },
            async create(input) {
                if (users.has(input.username)) throw new ConflictError('Email ou nome de usuário já cadastrado');
                return { id: 'u2', name: input.name, username: input.username, email: input.email, role: 'aluno' };
            },
            async listUsers(filters) {
                listedWith = filters;
                const rows = [...users.values()].map((user) => ({ ...user, created_at: '2026-12-01T00:00:00.000Z' }));
                return { users: rows, total: rows.length };
            },
            async updateRole(username, role) {
                const user = users.get(username);
                return user ? { ...user, role } : null;
            },
            async saveResetToken() { return null; },
            async resetPasswordWithToken() { return null; }
        }
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

function post(path, body, headers = {}, method = 'POST') {
    return fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body)
    });
}

test('health stays 200 when the database is down', async () => {
    databaseUp = false;
    const response = await fetch(`${baseUrl}/health`);
    databaseUp = true;
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'Auth OK', database: 'indisponível' });
});

test('login returns the user and a token that /validate accepts', async () => {
    const login = await post('/api/auth/check', { username: 'ana', password: 'senha1234' });
    assert.equal(login.status, 200);
    const body = await login.json();
    assert.equal(body.valid, true);
    assert.deepEqual(body.user, { id: 'u1', name: 'Ana', username: 'ana', email: 'ana@x.com', role: 'aluno' });

    const validate = await post('/api/auth/validate', { token: body.token });
    assert.deepEqual(await validate.json(), { valid: true, user: 'ana@x.com', user_id: 'u1', role: 'aluno' });
});

test('wrong password and invalid tokens answer 401 with valid: false', async () => {
    const login = await post('/api/auth/check', { username: 'ana', password: 'errada123' });
    assert.equal(login.status, 401);
    assert.deepEqual(await login.json(), { valid: false, error: 'Nome de usuário ou senha inválidos' });

    const validate = await post('/api/auth/validate', {});
    assert.equal(validate.status, 401);
    assert.deepEqual(await validate.json(), { valid: false, error: 'Não autorizado' });
});

test('registration answers 201, and 409 for duplicates', async () => {
    const created = await post('/api/auth/create_user', { name: 'Bia', username: 'bia', email: 'BIA@x.com', password: 'senha1234' });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).user.email, 'bia@x.com');

    const duplicate = await post('/api/auth/create_user', { name: 'Ana', username: 'ana', email: 'ana@x.com', password: 'senha1234' });
    assert.equal(duplicate.status, 409);
});

test('role change requires x-admin-key or an admin JWT', async () => {
    const denied = await post('/api/auth/users/ana/role', { role: 'professor' }, {}, 'PATCH');
    assert.equal(denied.status, 403);

    const withKey = await post('/api/auth/users/ana/role', { role: 'professor' }, { 'x-admin-key': 'admin-key' }, 'PATCH');
    assert.equal(withKey.status, 200);
    assert.equal((await withKey.json()).user.role, 'professor');

    const adminToken = tokenService.sign({ id: 'u9', email: 'adm@x.com', username: 'adm', role: 'admin' });
    const withJwt = await post('/api/auth/users/zzz/role', { role: 'admin' }, { authorization: `Bearer ${adminToken}` }, 'PATCH');
    assert.equal(withJwt.status, 404);
});

test('only admins list users, with filters and without password hashes', async () => {
    const studentToken = tokenService.sign({ id: 'u1', email: 'ana@x.com', username: 'ana', role: 'aluno' });
    assert.equal((await fetch(`${baseUrl}/api/auth/users`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/auth/users`, { headers: { authorization: `Bearer ${studentToken}` } })).status, 403);

    const withKey = await fetch(`${baseUrl}/api/auth/users`, { headers: { 'x-admin-key': 'admin-key' } });
    assert.equal(withKey.status, 200);
    const body = await withKey.json();
    assert.equal(body.total, 1);
    assert.deepEqual(Object.keys(body.users[0]).sort(), ['createdAt', 'email', 'id', 'name', 'role', 'username']);
    assert.deepEqual(listedWith, { search: null, role: null, limit: 20, offset: 0 });

    const adminToken = tokenService.sign({ id: 'u9', email: 'adm@x.com', username: 'adm', role: 'admin' });
    const filtered = await fetch(`${baseUrl}/api/auth/users?search=%20an%20&role=ALUNO&limit=500&offset=20`, {
        headers: { authorization: `Bearer ${adminToken}` }
    });
    assert.equal(filtered.status, 200);
    assert.deepEqual(listedWith, { search: 'an', role: 'aluno', limit: 100, offset: 20 });

    const invalid = await fetch(`${baseUrl}/api/auth/users?role=root`, { headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(invalid.status, 400);
});

test('an admin cannot remove their own admin role', async () => {
    users.set('adm', { id: 'u9', name: 'Adm', username: 'adm', email: 'adm@x.com', role: 'admin', password_hash: 'x' });
    const adminToken = tokenService.sign({ id: 'u9', email: 'adm@x.com', username: 'adm', role: 'admin' });
    const headers = { authorization: `Bearer ${adminToken}` };

    const selfDemotion = await post('/api/auth/users/adm/role', { role: 'aluno' }, headers, 'PATCH');
    assert.equal(selfDemotion.status, 409);
    assert.equal((await selfDemotion.json()).error, 'Você não pode remover o seu próprio papel de administrador');

    assert.equal((await post('/api/auth/users/adm/role', { role: 'admin' }, headers, 'PATCH')).status, 200);
    assert.equal((await post('/api/auth/users/ana/role', { role: 'professor' }, headers, 'PATCH')).status, 200);
    const viaKey = await post('/api/auth/users/adm/role', { role: 'aluno' }, { 'x-admin-key': 'admin-key' }, 'PATCH');
    assert.equal(viaKey.status, 200);
    users.delete('adm');
});

test('reset with an unknown token is 401', async () => {
    const response = await post('/api/auth/reset_user_password', { email: 'ana@x.com', token: 'x', new_password: 'novasenha1' });
    assert.equal(response.status, 401);
});

test('malformed JSON and missing bodies get JSON errors', async () => {
    const malformed = await post('/api/auth/check', '{oops');
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'JSON inválido' });

    const noBody = await fetch(`${baseUrl}/api/auth/create_user`, { method: 'POST' });
    assert.equal(noBody.status, 400);
});
