/** Contrato do evento consumido da fila de trabalho (publicado pelo Message Service). */
const MESSAGE_CREATED_V1 = 'message.created.v1';

function isMessageEvent(event) {
    return Boolean(
        event &&
        typeof event.eventId === 'string' &&
        event.type === MESSAGE_CREATED_V1 &&
        event.data &&
        typeof event.data.channelId === 'string' &&
        typeof event.data.id === 'string' &&
        typeof event.data.authorId === 'string' &&
        typeof event.data.text === 'string'
    );
}

module.exports = { MESSAGE_CREATED_V1, isMessageEvent };
