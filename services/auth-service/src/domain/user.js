const { DEFAULT_ROLE } = require('./roles');

/** Representação pública do usuário (nunca inclui hash de senha ou token de reset). */
function toPublicUser(user) {
    return {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        role: user.role || DEFAULT_ROLE
    };
}

/** Visão da página de administração: dados públicos + data de cadastro. */
function toAdminUser(user) {
    return { ...toPublicUser(user), createdAt: user.created_at || null };
}

module.exports = { toPublicUser, toAdminUser };
