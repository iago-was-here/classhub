/**
 * Acesso à tabela `users`. Todo o SQL do Auth Service fica aqui; as consultas
 * vão sempre ao primário (ver config.js).
 */
const { ConflictError } = require('../domain/errors');

const PG_UNIQUE_VIOLATION = '23505';
const PUBLIC_COLUMNS = 'id, name, username, email, role';

function createUserRepository(pool) {
    return {
        async healthCheck() {
            await pool.query('SELECT 1');
        },

        async findByUsername(username) {
            const result = await pool.query(
                `SELECT ${PUBLIC_COLUMNS}, password_hash FROM users WHERE username = $1`,
                [username]
            );
            return result.rows[0] || null;
        },

        /** Cadastro público: cria sempre com papel 'aluno'. */
        async create({ name, username, email, passwordHash }) {
            try {
                const result = await pool.query(
                    `INSERT INTO users (name, username, email, role, password_hash)
                     VALUES ($1, $2, $3, 'aluno', $4)
                     RETURNING ${PUBLIC_COLUMNS}`,
                    [name, username, email, passwordHash]
                );
                return result.rows[0];
            } catch (error) {
                if (error.code === PG_UNIQUE_VIOLATION) {
                    throw new ConflictError('Email ou nome de usuário já cadastrado');
                }
                throw error;
            }
        },

        /**
         * Regrava o hash só se ele ainda for o mesmo lido no login, para não
         * sobrescrever uma senha trocada em paralelo (ex.: reset).
         */
        async replacePasswordHash({ userId, currentHash, newHash }) {
            const result = await pool.query(
                'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND password_hash = $3',
                [newHash, userId, currentHash]
            );
            return result.rowCount > 0;
        },

        /** Listagem administrativa com busca (nome, username, email) e filtro de papel. */
        async listUsers({ search = null, role = null, limit, offset }) {
            const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
            const filters = `($1::text IS NULL OR name ILIKE $1 OR username ILIKE $1 OR email ILIKE $1)
                   AND ($2::text IS NULL OR role = $2)`;
            const [page, count] = await Promise.all([
                pool.query(
                    `SELECT ${PUBLIC_COLUMNS}, created_at
                     FROM users
                     WHERE ${filters}
                     ORDER BY created_at DESC, username
                     LIMIT $3 OFFSET $4`,
                    [pattern, role, limit, offset]
                ),
                pool.query(`SELECT COUNT(*)::integer AS total FROM users WHERE ${filters}`, [pattern, role])
            ]);
            return { users: page.rows, total: count.rows[0].total };
        },

        async updateRole(username, role) {
            const result = await pool.query(
                `UPDATE users
                 SET role = $1,
                     updated_at = NOW()
                 WHERE username = $2
                 RETURNING ${PUBLIC_COLUMNS}`,
                [role, username]
            );
            return result.rows[0] || null;
        },

        async saveResetToken({ email, tokenHash, ttlMinutes }) {
            const result = await pool.query(
                `UPDATE users
                 SET reset_token_hash = $1,
                     reset_token_expires_at = NOW() + ($2 || ' minutes')::interval,
                     updated_at = NOW()
                 WHERE email = $3
                 RETURNING id, username, email`,
                [tokenHash, String(ttlMinutes), email]
            );
            return result.rows[0] || null;
        },

        /** Valida e consome o token de reset de forma atômica (uso único). */
        async resetPasswordWithToken({ email, tokenHash, passwordHash }) {
            const result = await pool.query(
                `UPDATE users
                 SET password_hash = $1,
                     reset_token_hash = NULL,
                     reset_token_expires_at = NULL,
                     updated_at = NOW()
                 WHERE email = $2
                   AND reset_token_hash = $3
                   AND reset_token_expires_at > NOW()
                 RETURNING ${PUBLIC_COLUMNS}`,
                [passwordHash, email, tokenHash]
            );
            return result.rows[0] || null;
        }
    };
}

module.exports = { createUserRepository };
