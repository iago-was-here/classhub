const { randomUUID } = require('node:crypto');

const MESSAGE_CREATED_EVENT = 'message.created.v1';

/** Monta o evento de integração gravado no outbox e publicado no RabbitMQ. */
function buildMessageCreatedEvent(message, { instanceId, lamportTimestamp }) {
    return {
        eventId: randomUUID(),
        type: MESSAGE_CREATED_EVENT,
        occurredAt: message.createdAt,
        metadata: {
            instanceId,
            lamportTimestamp
        },
        data: message
    };
}

module.exports = { MESSAGE_CREATED_EVENT, buildMessageCreatedEvent };
