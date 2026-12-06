/**
 * Papéis do RBAC. O cadastro público só cria 'aluno'; os demais papéis são
 * atribuídos por um administrador (PATCH /api/auth/users/:username/role).
 */
const DEFAULT_ROLE = 'aluno';
const ROLES = Object.freeze(['aluno', 'professor', 'admin']);
const ALLOWED_ROLES = new Set(ROLES);

function isValidRole(role) {
    return ALLOWED_ROLES.has(role);
}

module.exports = { DEFAULT_ROLE, ROLES, isValidRole };
