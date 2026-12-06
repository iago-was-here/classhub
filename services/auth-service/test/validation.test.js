const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ValidationError } = require('../src/domain/errors');
const {
    parseCredentials,
    parseRegistration,
    parseRoleChange,
    parseUserListQuery,
    parseRecoveryRequest,
    parsePasswordReset
} = require('../src/domain/validation');

test('user list filters are trimmed, validated and the page size is clamped', () => {
    assert.deepEqual(parseUserListQuery(), { search: null, role: null, limit: 20, offset: 0 });
    assert.deepEqual(
        parseUserListQuery({ search: ' ana ', role: 'Professor', limit: '0', offset: '40' }),
        { search: 'ana', role: 'professor', limit: 1, offset: 40 }
    );
    assert.equal(parseUserListQuery({ limit: '999' }).limit, 100);
    assert.throws(() => parseUserListQuery({ role: 'root' }), ValidationError);
    assert.throws(() => parseUserListQuery({ offset: '-1' }), ValidationError);
    assert.throws(() => parseUserListQuery({ limit: 'abc' }), ValidationError);
    assert.throws(() => parseUserListQuery({ search: 'x'.repeat(101) }), ValidationError);
});

test('normalizes registration input and enforces the minimum password length', () => {
    assert.deepEqual(
        parseRegistration({ name: ' Ana ', username: ' ana ', email: ' ANA@X.com ', password: 'senha1234' }),
        { name: 'Ana', username: 'ana', email: 'ana@x.com', password: 'senha1234' }
    );
    assert.throws(() => parseRegistration({ name: 'A', username: 'a', email: 'a@x.com', password: '1234567' }), ValidationError);
    assert.throws(() => parseRegistration(undefined), ValidationError);
});

test('login validation errors keep valid: false in the body', () => {
    assert.deepEqual(parseCredentials({ username: ' ana ', password: 'x' }), { username: 'ana', password: 'x' });
    assert.throws(() => parseCredentials({ username: 'ana' }), (error) => error.extraBody.valid === false);
});

test('accepts only known roles, case-insensitive', () => {
    assert.deepEqual(parseRoleChange({ username: 'ana' }, { role: ' Professor ' }), { username: 'ana', role: 'professor' });
    assert.throws(() => parseRoleChange({ username: 'ana' }, { role: 'reitor' }), ValidationError);
    assert.throws(() => parseRoleChange({ username: 'ana' }, undefined), ValidationError);
});

test('password reset accepts token/reset_token and new_password/password', () => {
    assert.deepEqual(
        parsePasswordReset({ email: 'A@x.com', reset_token: ' abc ', password: 'novasenha1' }),
        { email: 'a@x.com', token: 'abc', newPassword: 'novasenha1' }
    );
    assert.deepEqual(
        parsePasswordReset({ email: 'a@x.com', token: 'abc', new_password: 'novasenha1', password: 'ignorada1' }),
        { email: 'a@x.com', token: 'abc', newPassword: 'novasenha1' }
    );
    assert.throws(() => parsePasswordReset({ email: 'a@x.com', token: 'abc', new_password: 'curta' }), ValidationError);
    assert.throws(() => parseRecoveryRequest({}), ValidationError);
});
