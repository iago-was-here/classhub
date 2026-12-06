const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LamportClock } = require('../src/distributed/lamport-clock');
const {
    ChannelCreatorCannotLeaveError,
    ChannelNotFoundError,
    ForbiddenError,
    InvalidInviteCodeError,
    ValidationError
} = require('../src/domain/errors');
const { createChannelService } = require('../src/services/channel-service');
const { createMessageService } = require('../src/services/message-service');

const silentLog = { log: () => {}, warn: () => {}, error: () => {} };

test('channel service enforces RBAC before touching the repository', async () => {
    const calls = [];
    const service = createChannelService({
        repository: { async createChannel(input) { calls.push(input); return { id: 'c1', ...input }; } },
        newInviteCode: () => 'CODE2345'
    });

    assert.throws(
        () => service.createChannel({ user: { id: 's1', role: 'aluno' }, name: 'SD' }),
        ForbiddenError
    );
    assert.throws(
        () => service.createChannel({ user: { id: 'p1', role: 'professor' }, name: ' ' }),
        ValidationError
    );
    assert.equal(calls.length, 0);

    const channel = await service.createChannel({ user: { id: 'p1', role: 'professor' }, name: ' SD ', description: 'd' });
    assert.deepEqual(calls, [{ userId: 'p1', name: 'SD', description: 'd', inviteCode: 'CODE2345' }]);
    assert.equal(channel.id, 'c1');
});

test('channel service lets members leave but keeps the creator in the channel', async () => {
    const channels = { c1: 'p1' };
    const members = new Set(['c1:p1', 'c1:s1']);
    const service = createChannelService({
        repository: {
            async unsubscribe({ channelId, userId }) {
                if (!(channelId in channels)) return null;
                const createdBy = channels[channelId];
                const removed = createdBy !== userId && members.delete(`${channelId}:${userId}`);
                return { createdBy, removed };
            }
        }
    });

    assert.equal(await service.unsubscribe({ user: { id: 's1', role: 'aluno' }, channelId: 'c1' }), true);
    assert.equal(await service.unsubscribe({ user: { id: 's1', role: 'aluno' }, channelId: 'c1' }), false);
    await assert.rejects(
        service.unsubscribe({ user: { id: 'p1', role: 'professor' }, channelId: 'c1' }),
        ChannelCreatorCannotLeaveError
    );
    await assert.rejects(
        service.unsubscribe({ user: { id: 's1', role: 'aluno' }, channelId: 'missing' }),
        ChannelNotFoundError
    );
    assert.deepEqual([...members], ['c1:p1']);
});

function createInviteRepository() {
    const channel = { id: 'c1', name: 'SD', createdBy: 'p1', inviteCode: 'ABCD2345' };
    const members = new Set(['p1']);
    return {
        channel,
        members,
        async listChannels() { return [{ ...channel, isMember: false }]; },
        async findChannelAccess({ channelId, userId }) {
            return channelId === channel.id ? { ...channel, isMember: members.has(userId) } : null;
        },
        async findChannelByInviteCode({ inviteCode }) {
            return inviteCode === channel.inviteCode ? { ...channel } : null;
        },
        async updateInviteCode({ inviteCode }) { channel.inviteCode = inviteCode; return true; },
        async subscribe({ userId }) {
            const created = !members.has(userId);
            members.add(userId);
            return created;
        }
    };
}

test('channel service authorizes joining with the invite code', async () => {
    const repository = createInviteRepository();
    const service = createChannelService({ repository });
    const student = { id: 's1', role: 'aluno' };

    await assert.rejects(service.subscribe({ user: student, channelId: 'c1' }), InvalidInviteCodeError);
    await assert.rejects(service.subscribe({ user: student, channelId: 'c1', inviteCode: 'XXXX2345' }), InvalidInviteCodeError);
    await assert.rejects(service.subscribe({ user: student, channelId: 'nope', inviteCode: 'ABCD2345' }), ChannelNotFoundError);
    assert.equal(repository.members.has('s1'), false);

    assert.equal(await service.subscribe({ user: student, channelId: 'c1', inviteCode: 'abcd-2345' }), true);
    assert.equal(await service.subscribe({ user: student, channelId: 'c1' }), false, 'members re-subscribe without code');
    assert.equal(await service.subscribe({ user: { id: 'a1', role: 'admin' }, channelId: 'c1' }), true, 'admin bypass');
    await assert.rejects(
        service.subscribe({ user: { id: 'p2', role: 'professor' }, channelId: 'c1' }),
        InvalidInviteCodeError
    );

    assert.deepEqual(
        await service.joinByInviteCode({ user: { id: 's2', role: 'aluno' }, inviteCode: 'abcd2345' }),
        { channelId: 'c1', created: true }
    );
    await assert.rejects(service.joinByInviteCode({ user: student, inviteCode: 'ZZZZ2345' }), InvalidInviteCodeError);
    await assert.rejects(service.joinByInviteCode({ user: student, inviteCode: '' }), ValidationError);
});

test('channel service hides and regenerates the invite code by role', async () => {
    const repository = createInviteRepository();
    const service = createChannelService({ repository, newInviteCode: () => 'NEWC0DE2' });

    assert.equal((await service.listChannels({ user: { id: 's1', role: 'aluno' } }))[0].inviteCode, null);
    assert.equal((await service.listChannels({ user: { id: 'p1', role: 'professor' } }))[0].inviteCode, 'ABCD2345');
    assert.equal((await service.listChannels({ user: { id: 'a1', role: 'admin' } }))[0].inviteCode, 'ABCD2345');

    await assert.rejects(
        service.regenerateInviteCode({ user: { id: 'p2', role: 'professor' }, channelId: 'c1' }),
        ForbiddenError
    );
    assert.equal(await service.regenerateInviteCode({ user: { id: 'p1', role: 'professor' }, channelId: 'c1' }), 'NEWC0DE2');
    assert.equal(repository.channel.inviteCode, 'NEWC0DE2');
    await assert.rejects(
        service.regenerateInviteCode({ user: { id: 'a1', role: 'admin' }, channelId: 'nope' }),
        ChannelNotFoundError
    );
});

test('message service ticks the clock, persists and notifies peers in order', async () => {
    const events = [];
    const clock = new LamportClock(4);
    const service = createMessageService({
        repository: { async create(input) { events.push(['create', input.lamportTimestamp]); return { id: 'm1', ...input }; } },
        peerNotifier: { async notifyMessageSent(message, meta) { events.push(['notify', message.id, meta.lamportTimestamp]); } },
        lamportClock: clock,
        instanceId: 'message-2',
        log: silentLog
    });

    const result = await service.sendMessage({ user: { id: 'u1' }, channelId: 'c1', text: 'oi' });
    assert.equal(result.lamportTimestamp, 5);
    assert.equal(result.message.instanceId, 'message-2');
    assert.deepEqual(events, [['create', 5], ['notify', 'm1', 5]]);
});

test('message service lets only professors and admins post announcements', async () => {
    const created = [];
    const clock = new LamportClock(0);
    const service = createMessageService({
        repository: { async create(input) { created.push(input); return { id: `m${created.length}`, ...input }; } },
        peerNotifier: { async notifyMessageSent() {} },
        lamportClock: clock,
        instanceId: 'message-1',
        log: silentLog
    });

    await assert.rejects(
        service.sendMessage({ user: { id: 's1', role: 'aluno' }, channelId: 'c1', text: 'aviso', kind: 'announcement' }),
        ForbiddenError
    );
    assert.equal(clock.current(), 0, 'rejected announcements do not tick the clock');
    assert.equal(created.length, 0);

    await service.sendMessage({ user: { id: 's1', role: 'aluno' }, channelId: 'c1', text: 'dúvida' });
    await service.sendMessage({ user: { id: 'p1', role: 'professor' }, channelId: 'c1', text: 'aviso', kind: 'announcement' });
    await service.sendMessage({ user: { id: 'a1', role: 'admin' }, channelId: 'c1', text: 'aviso', kind: 'announcement' });
    assert.deepEqual(created.map((input) => input.kind), ['message', 'announcement', 'announcement']);
});

test('message service stores attachments with their hash and validates them first', async () => {
    const created = [];
    const clock = new LamportClock(0);
    const service = createMessageService({
        repository: {
            async create(input) { created.push(input); return { id: 'm1', ...input, attachment: { id: 'a1' } }; },
            async findAttachment() { return null; }
        },
        peerNotifier: { async notifyMessageSent() {} },
        lamportClock: clock,
        instanceId: 'message-1',
        log: silentLog
    });
    const user = { id: 's1', role: 'aluno' };

    await assert.rejects(
        service.sendAttachment({ user, channelId: 'c1', filename: 'a.exe', data: Buffer.from('x') }),
        (error) => error.status === 415
    );
    assert.equal(clock.current(), 0, 'invalid files do not tick the clock');

    await service.sendAttachment({ user, channelId: 'c1', filename: '../trabalho.pdf', data: Buffer.from('abc') });
    await service.sendAttachment({ user, channelId: 'c1', filename: 'b.png', data: Buffer.from('png'), caption: ' Diagrama ' });
    assert.equal(created[0].text, 'trabalho.pdf');
    assert.equal(created[0].attachment.filename, 'trabalho.pdf');
    assert.equal(created[0].attachment.mimeType, 'application/pdf');
    assert.equal(
        created[0].attachment.sha256,
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    assert.equal(created[1].text, 'Diagrama');
    assert.equal(clock.current(), 2);

    await assert.rejects(
        service.getAttachment({ user, channelId: 'c1', attachmentId: 'a9' }),
        (error) => error.status === 404
    );
});

test('message service applies the Lamport receive rule and ignores its own messages', () => {
    const clock = new LamportClock(3);
    const service = createMessageService({
        repository: {}, peerNotifier: {}, lamportClock: clock, instanceId: 'message-1', log: silentLog
    });

    assert.equal(service.receivePeerMessage({ rawTimestamp: 10, senderInstance: 'message-2' }).lamportTimestamp, 11);
    assert.equal(service.receivePeerMessage({ rawTimestamp: 50, senderInstance: 'message-1' }).lamportTimestamp, 11);
    assert.throws(() => service.receivePeerMessage({ rawTimestamp: -1 }), ValidationError);
    assert.deepEqual(service.currentClock(), { instanceId: 'message-1', lamportTimestamp: 11 });
});
