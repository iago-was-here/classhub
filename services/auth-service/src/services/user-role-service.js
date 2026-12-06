/**
 * Gerência de usuários pela administração: listagem e alteração de papel
 * (restritas a administradores na camada HTTP).
 */
const { ConflictError, NotFoundError } = require('../domain/errors');
const { toAdminUser, toPublicUser } = require('../domain/user');

function createUserRoleService({ users }) {
    return {
        async listUsers(filters) {
            const { users: rows, total } = await users.listUsers(filters);
            return { users: rows.map(toAdminUser), total };
        },

        /**
         * `actor` é o admin autenticado por JWT (ausente com x-admin-key). Ele não
         * pode remover o próprio papel de admin, para não perder o acesso.
         */
        async changeRole({ username, role, actor = null }) {
            if (actor?.username === username && role !== 'admin') {
                throw new ConflictError('Você não pode remover o seu próprio papel de administrador');
            }
            const user = await users.updateRole(username, role);
            if (!user) {
                throw new NotFoundError('Usuário não encontrado');
            }
            return toPublicUser(user);
        }
    };
}

module.exports = { createUserRoleService };
