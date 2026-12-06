const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { extractBearerToken, createJwtVerifier } = require('../src/security/jwt');

test('extractBearerToken aceita "Bearer" sem diferenciar maiúsculas', () => {
    assert.equal(extractBearerToken('Bearer abc'), 'abc');
    assert.equal(extractBearerToken('bearer   abc  '), 'abc');
    assert.equal(extractBearerToken('Basic abc'), null);
    assert.equal(extractBearerToken(''), null);
    assert.equal(extractBearerToken(undefined), null);
});

test('verifica tokens HS256 assinados com o segredo', () => {
    const verifier = createJwtVerifier({ secret: 's' });
    const payload = verifier.verify(jwt.sign({ sub: 'u1' }, 's'));
    assert.equal(payload.sub, 'u1');
});

test('rejeita segredo errado, token expirado e algoritmo diferente de HS256', () => {
    const verifier = createJwtVerifier({ secret: 's' });
    assert.throws(() => verifier.verify(jwt.sign({ sub: 'u1' }, 'outro')));
    assert.throws(() => verifier.verify(jwt.sign({ sub: 'u1', exp: Math.floor(Date.now() / 1000) - 10 }, 's')));
    assert.throws(() => verifier.verify(jwt.sign({ sub: 'u1' }, 's', { algorithm: 'HS512' })));
});
