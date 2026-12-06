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

module.exports = { toPublicUser };
