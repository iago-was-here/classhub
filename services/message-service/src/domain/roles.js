/**
 * Regras de autorização (RBAC) baseadas no papel vindo do Auth Service.
 */
const CHANNEL_CREATOR_ROLES = new Set(['professor', 'admin']);

function canCreateChannel(user) {
    return Boolean(user) && CHANNEL_CREATOR_ROLES.has(user.role);
}

/** Avisos (mensagens do tipo 'announcement') são exclusivos de professores e admins. */
function canPostAnnouncement(user) {
    return Boolean(user) && CHANNEL_CREATOR_ROLES.has(user.role);
}

/** Criador do canal e admins veem e regeneram o código de convite. */
function canManageChannel(user, channel) {
    return Boolean(user) && Boolean(channel) && (user.role === 'admin' || channel.createdBy === user.id);
}

/** Admins entram em qualquer canal; os demais precisam do código de convite. */
function canJoinWithoutInvite(user, channel) {
    return canManageChannel(user, channel);
}

module.exports = { canCreateChannel, canPostAnnouncement, canManageChannel, canJoinWithoutInvite };
