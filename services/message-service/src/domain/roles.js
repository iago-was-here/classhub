/**
 * Regras de autorização (RBAC) baseadas no papel vindo do Auth Service.
 */
const CHANNEL_CREATOR_ROLES = new Set(['professor', 'admin']);

function canCreateChannel(user) {
    return Boolean(user) && CHANNEL_CREATOR_ROLES.has(user.role);
}

module.exports = { canCreateChannel };
