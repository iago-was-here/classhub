const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LamportClock } = require('../src/distributed/lamport-clock');
const {
    ChannelCreatorCannotLeaveError,
    ChannelNotFoundError,
    ForbiddenError,
    ValidationError
} = require('../src/domain/errors');
const { createChannelService } = require('../src/services/channel-service');
const { createMessageService } = require('../src/services/message-service');

const silentLog = { log: () => {}, warn: () => {}, error: () => {} };

test('channel service enforces RBAC before touching the repository', async () => {
    const calls = [];
    const service = createChannelService({
        repository: { async createChannel(input) { calls.push(input); return { id: 'c1', ...input }; } }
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
    assert.deepEqual(calls, [{ userId: 'p1', name: 'SD', description: 'd' }]);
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
