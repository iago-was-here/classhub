const test = require('node:test');
const assert = require('node:assert/strict');
const { startGateway, signToken, wsHandshake, ALLOWED_ORIGIN } = require('./helpers');

let ctx;
test.before(async () => { ctx = await startGateway(); });
test.after(async () => { await ctx.stop(); });

async function issueTicket(token = signToken()) {
    const res = await fetch(`${ctx.url}/api/ws/ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
    });
    return (await res.json()).ticket;
}

test('handshake válido é repassado com o JWT no lugar do ticket e sem headers de identidade', async () => {
    const token = signToken();
    const ticket = await issueTicket(token);
    const before = ctx.upstreams.notification.upgrades.length;

    const res = await wsHandshake(ctx.port, `/ws?ticket=${ticket}`, {
        Origin: ALLOWED_ORIGIN,
        'X-User-Id': 'forjado'
    });

    assert.equal(res.status, 101);
    const received = ctx.upstreams.notification.upgrades[before];
    assert.equal(received.url, `/ws?token=${encodeURIComponent(token)}`);
    assert.equal(received.headers['x-user-id'], undefined);
});

test('ticket é de uso único', async () => {
    const ticket = await issueTicket();
    assert.equal((await wsHandshake(ctx.port, `/ws?ticket=${ticket}`, { Origin: ALLOWED_ORIGIN })).status, 101);

    const reuse = await wsHandshake(ctx.port, `/ws?ticket=${ticket}`, { Origin: ALLOWED_ORIGIN });
    assert.equal(reuse.status, 401);
    assert.deepEqual(reuse.body, { success: false, error: 'Ticket WebSocket inválido, expirado ou já utilizado' });
});

test('caminho diferente de /ws responde 404', async () => {
    const res = await wsHandshake(ctx.port, '/outro', { Origin: ALLOWED_ORIGIN });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { success: false, error: 'Rota WebSocket não encontrada' });
});

test('origem ausente ou não permitida responde 403 sem consumir o ticket', async () => {
    const ticket = await issueTicket();
    for (const headers of [{}, { Origin: 'https://evil.example' }]) {
        const res = await wsHandshake(ctx.port, `/ws?ticket=${ticket}`, headers);
        assert.equal(res.status, 403);
        assert.deepEqual(res.body, { success: false, error: 'Origem WebSocket não autorizada' });
    }
    assert.equal((await wsHandshake(ctx.port, `/ws?ticket=${ticket}`, { Origin: ALLOWED_ORIGIN })).status, 101);
});

test('sem ticket responde 401', async () => {
    const res = await wsHandshake(ctx.port, '/ws', { Origin: ALLOWED_ORIGIN });
    assert.equal(res.status, 401);
    assert.deepEqual(res.body, { success: false, error: 'Ticket WebSocket obrigatório' });
});

test('ticket desconhecido responde 401 e nada chega ao notification-service', async () => {
    const before = ctx.upstreams.notification.upgrades.length;
    const res = await wsHandshake(ctx.port, '/ws?ticket=inventado', { Origin: ALLOWED_ORIGIN });
    assert.equal(res.status, 401);
    assert.equal(ctx.upstreams.notification.upgrades.length, before);
});
