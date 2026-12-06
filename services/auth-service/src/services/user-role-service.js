/** Alteração de papel de usuário (restrita a administradores na camada HTTP). */
const { NotFoundError } = require('../domain/errors');
const { toPublicUser } = require('../domain/user');

function createUserRoleService({ users }) {
    return {
        async changeRole({ username, role }) {
            const user = await users.updateRole(username, role);
            if (!user) {
                throw new NotFoundError('Usuário não encontrado');
            }
            return toPublicUser(user);
        }
    };
}

module.exports = { createUserRoleService };
