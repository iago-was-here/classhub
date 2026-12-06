const test = require('node:test');
const assert = require('node:assert/strict');
const { createWsTicketStore } = require('../src/security/ws-ticket-store');

function fakeClock(start = 1000) {
    let current = start;
    return { now: () => current, advance: (ms) => { current += ms; } };
}

test('emite ticket com expiresIn em segundos e consome uma única vez', () => {
    const store = createWsTicketStore({ ttlMs: 30000 });
    const { ticket, expiresIn } = store.issue({ token: 't', userId: 'u', email: 'e' });
    assert.match(ticket, /^[0-9a-f]{48}$/);
    assert.equal(expiresIn, 30);

    const entry = store.consume(ticket);
    assert.equal(entry.token, 't');
    assert.equal(entry.userId, 'u');
    assert.equal(store.consume(ticket), null);
});

test('ticket expirado é rejeitado e removido', () => {
    const clock = fakeClock();
    const store = createWsTicketStore({ ttlMs: 1000, now: clock.now });
    const { ticket } = store.issue({ token: 't' });
    clock.advance(1000);
    assert.equal(store.consume(ticket), null);
    assert.equal(store.size, 0);
});

test('ticket desconhecido retorna null', () => {
    const store = createWsTicketStore({ ttlMs: 1000 });
    assert.equal(store.consume('nao-existe'), null);
});

test('sweepExpired remove só os tickets vencidos', () => {
    const clock = fakeClock();
    const store = createWsTicketStore({ ttlMs: 1000, now: clock.now });
    store.issue({ token: 'velho' });
    clock.advance(500);
    const { ticket } = store.issue({ token: 'novo' });
    clock.advance(600);
    store.sweepExpired();
    assert.equal(store.size, 1);
    assert.equal(store.consume(ticket).token, 'novo');
});

test('startSweeper/stopSweeper não mantêm o processo vivo', () => {
    const store = createWsTicketStore({ ttlMs: 1000, sweepIntervalMs: 10 });
    store.startSweeper();
    store.startSweeper();
    store.stopSweeper();
});
