/** Casos de uso de autenticação: login, cadastro e validação de token. */
const { UnauthorizedError } = require('../domain/errors');
const { DEFAULT_ROLE } = require('../domain/roles');
const { toPublicUser } = require('../domain/user');

function createAuthService({ users, passwordHasher, tokenService, log = console }) {
    function session(user) {
        return { user: toPublicUser(user), token: tokenService.sign(user) };
    }

    /** Migração transparente: regrava o hash scrypt legado como bcrypt no primeiro login bem-sucedido. */
    async function upgradeLegacyHash(user, password) {
        try {
            const newHash = await passwordHasher.hash(password);
            await users.replacePasswordHash({ userId: user.id, currentHash: user.password_hash, newHash });
        } catch (error) {
            // Falha na regravação não impede o login; tentará de novo no próximo acesso
            log.error('[Auth Service] Falha ao migrar hash legado para bcrypt:', error.message);
        }
    }

    return {
        async login({ username, password }) {
            const user = await users.findByUsername(username);
            const verification = user
                ? await passwordHasher.verify(password, user.password_hash)
                : { valid: false };
            if (!verification.valid) {
                throw new UnauthorizedError('Nome de usuário ou senha inválidos', { valid: false });
            }
            if (verification.legacy) {
                await upgradeLegacyHash(user, password);
            }
            return session(user);
        },

        async register({ name, username, email, password }) {
            const passwordHash = await passwordHasher.hash(password);
            const user = await users.create({ name, username, email, passwordHash });
            return session(user);
        },

        /** Valida o JWT e devolve as claims no formato esperado pelos outros serviços. */
        verifyToken(token) {
            const payload = tokenService.verify(token);
            if (!payload) {
                throw new UnauthorizedError('Token inválido', { valid: false });
            }
            return {
                user: payload.email,
                user_id: payload.sub,
                role: payload.role || DEFAULT_ROLE
            };
        },

        session
    };
}

module.exports = { createAuthService };
