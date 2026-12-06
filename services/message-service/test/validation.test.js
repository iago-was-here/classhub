const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ValidationError } = require('../src/domain/errors');
const { canCreateChannel, canPostAnnouncement } = require('../src/domain/roles');
const {
    parseMessageKindFilter,
    parsePagination,
    validateMessageKind,
    validateChannelId,
    validateChannelInput,
    validateMessageText
} = require('../src/domain/validation');

const {
    INVITE_CODE_ALPHABET,
    generateInviteCode,
    normalizeInviteCode,
    validateInviteCode
} = require('../src/domain/invite-code');

const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';

test('message kind defaults to message and only accepts known kinds', () => {
    assert.equal(validateMessageKind(undefined), 'message');
    assert.equal(validateMessageKind(''), 'message');
    assert.equal(validateMessageKind('announcement'), 'announcement');
    assert.throws(() => validateMessageKind('urgent'), ValidationError);
    assert.throws(() => validateMessageKind(['announcement']), ValidationError);
    assert.equal(parseMessageKindFilter(undefined), null);
    assert.equal(parseMessageKindFilter('announcement'), 'announcement');
    assert.throws(() => parseMessageKindFilter('urgent'), ValidationError);
});

test('only professors and admins can post announcements', () => {
    assert.equal(canPostAnnouncement({ id: 'p1', role: 'professor' }), true);
    assert.equal(canPostAnnouncement({ id: 'a1', role: 'admin' }), true);
    assert.equal(canPostAnnouncement({ id: 's1', role: 'aluno' }), false);
    assert.equal(canPostAnnouncement(null), false);
});

test('invite codes are random, unambiguous and normalized', () => {
    const codes = new Set(Array.from({ length: 50 }, generateInviteCode));
    assert.equal(codes.size, 50);
    for (const code of codes) {
        assert.equal(code.length, 8);
        assert.ok([...code].every((char) => INVITE_CODE_ALPHABET.includes(char)));
    }
    assert.equal(normalizeInviteCode(' abcd-2345 '), 'ABCD2345');
    assert.equal(normalizeInviteCode(undefined), '');
    assert.equal(validateInviteCode('abcd 2345'), 'ABCD2345');
    assert.throws(() => validateInviteCode('ABC'), ValidationError);
    assert.throws(() => validateInviteCode('ABCD234!'), ValidationError);
    assert.throws(() => validateInviteCode(null), ValidationError);
});

test('message text is trimmed and limited to 5000 characters', () => {
    assert.equal(validateMessageText('  Olá  '), 'Olá');
    assert.throws(() => validateMessageText('   '), ValidationError);
    assert.throws(() => validateMessageText(42), ValidationError);
    assert.throws(() => validateMessageText('x'.repeat(5001)), ValidationError);
});

test('channel ids must be UUIDs', () => {
    assert.equal(validateChannelId(CHANNEL_ID), CHANNEL_ID);
    assert.throws(() => validateChannelId('abc'), ValidationError);
    assert.throws(() => validateChannelId(undefined), ValidationError);
});

test('channel input is trimmed and bounded', () => {
    assert.deepEqual(validateChannelInput({ name: ' SD ', description: ' x ' }), { name: 'SD', description: 'x' });
    assert.deepEqual(validateChannelInput({ name: 'SD' }), { name: 'SD', description: '' });
    assert.throws(() => validateChannelInput({ name: '' }), ValidationError);
    assert.throws(() => validateChannelInput({ name: 'x'.repeat(121) }), ValidationError);
    assert.throws(() => validateChannelInput({ name: 'SD', description: 'x'.repeat(1001) }), ValidationError);
});

test('pagination clamps the limit and validates the cursor', () => {
    assert.deepEqual(parsePagination({}), { limit: 50, before: null });
    assert.deepEqual(parsePagination({ limit: '500' }), { limit: 100, before: null });
    assert.deepEqual(parsePagination({ limit: '0' }), { limit: 1, before: null });
    assert.deepEqual(parsePagination({ limit: '-3' }), { limit: 1, before: null });
    assert.deepEqual(parsePagination({ limit: 'abc' }), { limit: 50, before: null });
    assert.equal(parsePagination({ before: '2026-01-01T00:00:00Z' }).before, '2026-01-01T00:00:00Z');
    assert.throws(() => parsePagination({ before: 'ontem' }), ValidationError);
});

test('only professors and admins can create channels', () => {
    assert.equal(canCreateChannel({ role: 'professor' }), true);
    assert.equal(canCreateChannel({ role: 'admin' }), true);
    assert.equal(canCreateChannel({ role: 'aluno' }), false);
    assert.equal(canCreateChannel(null), false);
});
