/**
 * Gerência de usuários pela administração: listagem e alteração de papel
 * (restritas a administradores na camada HTTP).
 */
const { NotFoundError } = require('../domain/errors');
const { toAdminUser, toPublicUser } = require('../domain/user');

function createUserRoleService({ users }) {
    return {
        async listUsers(filters) {
            const { users: rows, total } = await users.listUsers(filters);
            return { users: rows.map(toAdminUser), total };
        },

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
