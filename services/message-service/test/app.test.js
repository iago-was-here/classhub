const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { createApp } = require('../src/http/app');
const { NotChannelMemberError } = require('../src/domain/errors');
const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';
const INVITE_CODE = 'ABCD2345';
const ATTACHMENT_ID = '223e4567-e89b-42d3-a456-426614174000';
const channelAccess = { id: CHANNEL_ID, name: 'Sistemas Distribuídos', createdBy: 'user-123', inviteCode: INVITE_CODE, isMember: false };

let server;
let baseUrl;
let created;
let listed;

before(async () => {
    const app = createApp({
        instanceId: 'message-1',
        log: { log: () => {}, warn: () => {}, error: () => {} },
        authClient: {
            async validateToken(token) {
                if (token === 'valid-token') return { id: 'user-123', role: 'professor' };
                if (token === 'other-token') return { id: 'other-user', role: 'aluno' };
                if (token === 'student-token') return { id: 'student-1', role: 'aluno' };
                return null;
            }
        },
        messageStore: {
            async healthCheck() {},
            async createChannel(input) {
                return { id: CHANNEL_ID, ...input, memberCount: 1, isMember: true };
            },
            async listChannels() {
                return [{ id: CHANNEL_ID, name: 'Sistemas Distribuídos', createdBy: 'user-123', inviteCode: INVITE_CODE, isMember: false }];
            },
            async findChannelAccess({ channelId }) {
                return channelId === CHANNEL_ID ? { ...channelAccess } : null;
            },
            async findChannelByInviteCode({ inviteCode }) {
                return inviteCode === INVITE_CODE ? { ...channelAccess } : null;
            },
            async updateInviteCode() { return true; },
            async subscribe() { return true; },
            async unsubscribe({ userId }) {
                return { createdBy: 'user-123', removed: userId !== 'user-123' };
            },
            async create(input) {
                if (input.authorId === 'other-user') throw new NotChannelMemberError();
                created = input;
                const { attachment, ...message } = input;
                return {
                    id: 'message-123',
                    ...message,
                    attachment: attachment
                        ? { id: ATTACHMENT_ID, filename: attachment.filename, mimeType: attachment.mimeType, size: attachment.size }
                        : null,
                    createdAt: '2026-01-01T00:00:00.000Z'
                };
            },
            async findAttachment({ attachmentId, userId }) {
                if (userId === 'other-user') throw new NotChannelMemberError();
                if (attachmentId !== ATTACHMENT_ID) return null;
                return { id: ATTACHMENT_ID, filename: 'Relatório final.pdf', mimeType: 'application/pdf', size: 4, data: Buffer.from('%PDF') };
            },
            async list(input) {
                listed = input;
                return [];
            }
        }
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('persists an authenticated message and accepts the legacy body token', async () => {
    const response = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '  Olá turma  ', token: 'valid-token' })
    });

    assert.equal(response.status, 201);
    assert.deepEqual(created, {
        channelId: CHANNEL_ID,
        authorId: 'user-123',
        text: 'Olá turma',
        kind: 'message',
        lamportTimestamp: 1,
        instanceId: 'message-1'
    });
    const body = await response.json();
    assert.equal(body.message.id, 'message-123');
    assert.equal(body.message.lamportTimestamp, 1);
    assert.equal(body.message.instanceId, 'message-1');
    assert.equal(response.headers.get('x-lamport-timestamp'), '1');
    assert.equal(response.headers.get('x-instance-id'), 'message-1');
});

test('rejects invalid tokens and malformed message content', async () => {
    const unauthorized = await fetch(`${baseUrl}/api/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Olá', token: 'invalid-token' })
    });
    assert.equal(unauthorized.status, 401);

    const invalidMessage = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer valid-token'
        },
        body: JSON.stringify({ text: '   ' })
    });
    assert.equal(invalidMessage.status, 400);
});

test('lists messages with bounded pagination for authenticated users', async () => {
    const response = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages?limit=500`, {
        headers: { Authorization: 'Bearer valid-token' }
    });

    assert.equal(response.status, 200);
    assert.deepEqual(listed, {
        channelId: CHANNEL_ID,
        userId: 'user-123',
        limit: 100,
        before: null,
        kind: null
    });
});

test('only professors and admins post announcements', async () => {
    const send = (token, body) => fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
    });

    const student = await send('student-token', { text: 'Prova adiada', kind: 'announcement' });
    assert.equal(student.status, 403);
    assert.equal((await student.json()).error, 'Apenas professores podem publicar avisos');

    assert.equal((await send('valid-token', { text: 'Oi', kind: 'urgent' })).status, 400);

    const professor = await send('valid-token', { text: 'Prova adiada', kind: 'announcement' });
    assert.equal(professor.status, 201);
    assert.equal((await professor.json()).message.kind, 'announcement');
    assert.equal(created.kind, 'announcement');

    const filtered = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages?kind=announcement`, {
        headers: { Authorization: 'Bearer student-token' }
    });
    assert.equal(filtered.status, 200);
    assert.equal(listed.kind, 'announcement');

    const invalidFilter = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages?kind=urgent`, {
        headers: { Authorization: 'Bearer student-token' }
    });
    assert.equal(invalidFilter.status, 400);
});

test('creates discoverable channels and supports idempotent subscriptions', async () => {
    const headers = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token'
    };
    const createdChannel = await fetch(`${baseUrl}/api/channels`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: ' Sistemas Distribuídos ', description: 'Estudos' })
    });
    assert.equal(createdChannel.status, 201);
    assert.equal((await createdChannel.json()).channel.isMember, true);

    const listedChannels = await fetch(`${baseUrl}/api/channels`, { headers });
    assert.equal((await listedChannels.json()).channels[0].isMember, false);

    const subscribed = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/subscriptions`, {
        method: 'POST',
        headers
    });
    assert.equal(subscribed.status, 201);
    assert.deepEqual(await subscribed.json(), { success: true, subscribed: true });
});

test('uploads a channel attachment as a message', async () => {
    const upload = (query, body, token = 'valid-token') => fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/attachments?${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}` },
        body
    });

    const response = await upload('filename=notas.txt&caption=%20Lista%201%20', Buffer.from('olá turma'));
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('x-instance-id'), 'message-1');
    const { message } = await response.json();
    assert.equal(message.text, 'Lista 1');
    assert.deepEqual(message.attachment, { id: ATTACHMENT_ID, filename: 'notas.txt', mimeType: 'text/plain', size: 10 });
    assert.equal(created.attachment.data.toString(), 'olá turma');
    assert.equal(created.attachment.sha256.length, 64);
    assert.equal(created.kind, 'message');

    assert.equal((await upload('filename=virus.exe', Buffer.from('MZ'))).status, 415);
    assert.equal((await upload('', Buffer.from('x'))).status, 400);
    assert.equal((await upload('filename=vazio.txt', Buffer.alloc(0))).status, 400);
    assert.equal((await upload('filename=grande.pdf', Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
    assert.equal((await upload('filename=notas.txt', Buffer.from('x'), 'other-token')).status, 403);
    assert.equal((await upload('filename=notas.txt', Buffer.from('x'), 'invalid-token')).status, 401);
});

test('downloads attachments only for channel members with safe headers', async () => {
    const download = (id, token = 'valid-token') => fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/attachments/${id}`, {
        headers: { Authorization: `Bearer ${token}` }
    });

    const response = await download(ATTACHMENT_ID);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
        response.headers.get('content-disposition'),
        `attachment; filename="Relat_rio final.pdf"; filename*=UTF-8''Relat%C3%B3rio%20final.pdf`
    );
    assert.equal(Buffer.from(await response.arrayBuffer()).toString(), '%PDF');

    assert.equal((await download(CHANNEL_ID)).status, 404);
    assert.equal((await download('nope')).status, 400);
    assert.equal((await download(ATTACHMENT_ID, 'other-token')).status, 403);
});

test('requires the invite code to join a channel', async () => {
    const post = (path, token, body) => fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body ? JSON.stringify(body) : undefined
    });
    const subscriptions = `/api/channels/${CHANNEL_ID}/subscriptions`;

    const missing = await post(subscriptions, 'student-token');
    assert.equal(missing.status, 403);
    assert.equal((await missing.json()).error, 'Informe o código de convite do canal');
    assert.equal((await post(subscriptions, 'student-token', { inviteCode: 'WRONG234' })).status, 403);
    assert.equal((await post(subscriptions, 'student-token', { inviteCode: 'abcd-2345' })).status, 201);

    const joined = await post('/api/channels/join', 'student-token', { inviteCode: ' abcd2345 ' });
    assert.equal(joined.status, 201);
    assert.deepEqual(await joined.json(), { success: true, subscribed: true, channelId: CHANNEL_ID });
    assert.equal((await post('/api/channels/join', 'student-token', { inviteCode: 'XYZ' })).status, 400);
    assert.equal((await post('/api/channels/join', 'student-token', { inviteCode: 'ZZZZZZZZ' })).status, 403);
});

test('only the channel creator sees and regenerates the invite code', async () => {
    const list = async (token) => (await (await fetch(`${baseUrl}/api/channels`, {
        headers: { Authorization: `Bearer ${token}` }
    })).json()).channels[0];
    assert.equal((await list('student-token')).inviteCode, null);
    assert.equal((await list('valid-token')).inviteCode, INVITE_CODE);

    const regenerate = (token) => fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/invite-code`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal((await regenerate('student-token')).status, 403);
    const regenerated = await regenerate('valid-token');
    assert.equal(regenerated.status, 200);
    assert.match((await regenerated.json()).inviteCode, /^[A-Z2-9]{8}$/);
});

test('lets members leave a channel but not its creator', async () => {
    const leave = (token, channelId = CHANNEL_ID) => fetch(`${baseUrl}/api/channels/${channelId}/subscriptions`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
    });

    const left = await leave('student-token');
    assert.equal(left.status, 200);
    assert.deepEqual(await left.json(), { success: true, subscribed: false });

    const creator = await leave('valid-token');
    assert.equal(creator.status, 409);
    assert.deepEqual(await creator.json(), {
        success: false,
        error: 'O criador do canal não pode sair dele'
    });

    const invalidId = await leave('student-token', 'not-a-uuid');
    assert.equal(invalidId.status, 400);
});

test('forbids students from creating channels', async () => {
    const response = await fetch(`${baseUrl}/api/channels`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer student-token'
        },
        body: JSON.stringify({ name: 'Canal de aluno', description: 'Não deveria ser criado' })
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).success, false);
});

test('requires a valid channel id for legacy message routes', async () => {
    const response = await fetch(`${baseUrl}/api/messages`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer valid-token'
        },
        body: JSON.stringify({ text: 'Sem canal' })
    });
    assert.equal(response.status, 400);
});

test('prevents users outside the channel from sending messages', async () => {
    const response = await fetch(`${baseUrl}/api/channels/${CHANNEL_ID}/messages`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer other-token'
        },
        body: JSON.stringify({ text: 'Não sou membro' })
    });
    assert.equal(response.status, 403);
});

test('reports database readiness', async () => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
});

test('updates local Lamport clock when receiving message from another instance', async () => {
    const before = await (await fetch(`${baseUrl}/internal/clock`)).json();
    const receivedTimestamp = before.lamportTimestamp + 10;

    const response = await fetch(`${baseUrl}/internal/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            message: { id: 'msg-remote' },
            metadata: { instanceId: 'message-2', lamportTimestamp: receivedTimestamp }
        })
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.lamportTimestamp, receivedTimestamp + 1);

    const invalid = await fetch(`${baseUrl}/internal/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metadata: { instanceId: 'message-2', lamportTimestamp: -1 } })
    });
    assert.equal(invalid.status, 400);
});