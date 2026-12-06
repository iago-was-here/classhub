const test = require('node:test');
const assert = require('node:assert/strict');
const { startGateway, signToken } = require('./helpers');

let ctx;
test.before(async () => { ctx = await startGateway(); });
test.after(async () => { await ctx.stop(); });

async function request(path, { method = 'GET', headers = {}, body } = {}) {
    const res = await fetch(`${ctx.url}${path}`, { method, headers, body });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, headers: res.headers, json, text };
}

const auth = () => ({ Authorization: `Bearer ${signToken()}` });

test('GET /health responde 200 para o healthcheck do compose', async () => {
    const res = await request('/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { status: 'Gateway OK' });
});

test('CORS liberado e sem x-powered-by', async () => {
    const res = await request('/health', { headers: { Origin: 'http://qualquer' } });
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('x-powered-by'), null);
});

test('rota inexistente responde 404 em JSON', async () => {
    for (const path of ['/nada', '/api/channelsx', '/api/authx']) {
        const res = await request(path);
        assert.equal(res.status, 404, path);
        assert.deepEqual(res.json, { success: false, error: 'Rota não encontrada' });
    }
});

test('/api/auth é repassado sem JWT, com método, caminho, query e corpo', async () => {
    const res = await request('/api/auth/login?x=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.com' })
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.upstream, 'auth');
    assert.equal(res.json.method, 'POST');
    assert.equal(res.json.url, '/api/auth/login?x=1');
    assert.equal(res.json.body, '{"email":"a@b.com"}');
});

for (const path of ['/api/channels', '/api/messages']) {
    test(`${path} sem token responde 401`, async () => {
        const res = await request(path);
        assert.equal(res.status, 401);
        assert.deepEqual(res.json, { success: false, error: 'Token JWT obrigatório' });
    });

    test(`${path} com token inválido responde 401`, async () => {
        const res = await request(`${path}/1`, { headers: { Authorization: 'Bearer lixo' } });
        assert.equal(res.status, 401);
        assert.deepEqual(res.json, { success: false, error: 'Token JWT inválido ou expirado' });
    });

    test(`${path} com token válido é repassado ao message-service com o Authorization`, async () => {
        const headers = auth();
        const res = await request(`${path}/abc`, { headers });
        assert.equal(res.status, 200);
        assert.equal(res.json.upstream, 'message');
        assert.equal(res.json.url, `${path}/abc`);
        assert.equal(res.json.headers.authorization, headers.Authorization);
    });
}

test('headers de identidade forjados não chegam aos serviços', async () => {
    const res = await request('/api/channels', {
        headers: { ...auth(), 'X-User-Id': 'admin', 'X-User-Email': 'x', 'X-User-Role': 'admin' }
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.headers['x-user-id'], undefined);
    assert.equal(res.json.headers['x-user-email'], undefined);
    assert.equal(res.json.headers['x-user-role'], undefined);
});

test('POST /api/ws/ticket exige JWT e emite ticket de 30s', async () => {
    const denied = await request('/api/ws/ticket', { method: 'POST' });
    assert.equal(denied.status, 401);
    assert.deepEqual(denied.json, { success: false, error: 'Token JWT obrigatório' });

    const res = await request('/api/ws/ticket', { method: 'POST', headers: auth() });
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.match(res.json.ticket, /^[0-9a-f]{48}$/);
    assert.equal(res.json.expiresIn, 30);
});

test('upstream fora do ar responde 503', async () => {
    const down = await startGateway({ services: { auth: 'http://127.0.0.1:1' } });
    try {
        const res = await fetch(`${down.url}/api/auth/login`, { method: 'POST' });
        assert.equal(res.status, 503);
        assert.deepEqual(await res.json(), { success: false, error: 'Serviço temporariamente indisponível' });
    } finally {
        await down.stop();
    }
});
