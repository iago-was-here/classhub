/**
 * Entrega local de um evento recebido pelo barramento fanout: descarta
 * duplicatas, busca os membros do canal e envia apenas a eles, entre os
 * clientes WebSocket conectados a esta instância.
 */
const { createRecentEventIds } = require('../messaging/recent-event-ids');

function createChannelDelivery({
    channelMembers,
    clientHub,
    recentEventIds = createRecentEventIds()
}) {
    return async function deliverToChannel(event) {
        if (!event?.eventId || recentEventIds.alreadyDelivered(event.eventId)) return;
        const memberIds = await channelMembers.listChannelMemberIds(event.data.channelId);
        clientHub.broadcast(event, memberIds);
    };
}

module.exports = { createChannelDelivery };
