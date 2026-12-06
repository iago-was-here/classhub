const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 8081;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);
const RESET_TOKEN_TTL_MINUTES = 15;
const ALLOWED_ROLES = new Set(['aluno', 'professor', 'admin']);

if (!JWT_SECRET || !JWT_SECRET.trim()) {
    console.error('[Auth Service] ERRO FATAL: Variável de ambiente JWT_SECRET não definida.');
    process.exit(1);
}

const poolPrimary = new Pool({
    host: process.env.DB_PRIMARY_HOST || process.env.DB_HOST || 'postgres-primary',
    port: process.env.DB_PRIMARY_PORT || process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'communication',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres'
});

// O Auth Service lê e escreve só no primário: login, troca de senha e mudança
// de papel precisam ver o dado mais recente (read-your-writes). A leitura na
// réplica fica no histórico de mensagens do Message Service (ver README).
poolPrimary.on('error', (error) => console.error('[Auth Service] Conexão com o banco perdida:', error.message));

async function ensureSchema() {
    await poolPrimary.query(`
        ALTER TABLE users
            ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'aluno',
            ADD COLUMN IF NOT EXISTS reset_token_hash TEXT,
            ADD COLUMN IF NOT EXISTS reset_token_expires_at TIMESTAMPTZ;
    `);
}

function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function hashResetToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function publicUser(user) {
    return {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        role: user.role || 'aluno'
    };
}

function createToken(user) {
    return jwt.sign(
        {
            sub: user.id,
            email: user.email,
            username: user.username,
            role: user.role || 'aluno'
        },
        JWT_SECRET,
        { expiresIn: '1d' }
    );
}

// Hashes legados (antes da migração para bcrypt) usam o formato "<salt hex>:<scrypt hex 64 bytes>"
function isLegacyScryptHash(storedHash) {
    return typeof storedHash === 'string' && /^[0-9a-f]+:[0-9a-f]{128}$/i.test(storedHash);
}

function legacyScryptMatches(password, storedHash) {
    const [salt, passwordHash] = storedHash.split(':');
    const calculatedHash = crypto.scryptSync(password, salt, 64);
    const expectedHash = Buffer.from(passwordHash, 'hex');
    return calculatedHash.length === expectedHash.length && crypto.timingSafeEqual(calculatedHash, expectedHash);
}

// Verifica a senha contra bcrypt ou contra o hash scrypt legado.
// Retorna { valid, legacy } para que o login possa regravar hashes antigos como bcrypt.
async function verifyPassword(password, storedHash) {
    if (typeof storedHash !== 'string' || !storedHash) {
        return { valid: false, legacy: false };
    }
    if (isLegacyScryptHash(storedHash)) {
        return { valid: legacyScryptMatches(password, storedHash), legacy: true };
    }
    return { valid: await bcrypt.compare(password, storedHash), legacy: false };
}

function validPassword(password) {
    return typeof password === 'string' && password.length >= 8;
}

function isAdminAuthorized(req) {
    const adminKey = req.headers['x-admin-key'];
    if (ADMIN_SECRET && typeof adminKey === 'string' && adminKey.length === ADMIN_SECRET.length) {
        if (crypto.timingSafeEqual(Buffer.from(adminKey), Buffer.from(ADMIN_SECRET))) {
            return true;
        }
    }

    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
        try {
            const payload = jwt.verify(match[1].trim(), JWT_SECRET);
            return payload.role === 'admin';
        } catch {
            return false;
        }
    }

    return false;
}

async function check(req, res) {
    const { token } = req.body;
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const { password } = req.body;

    if (token) {
        try {
            const payload = jwt.verify(token, JWT_SECRET);
            return res.status(200).json({
                valid: true,
                user: payload.email,
                user_id: payload.sub,
                role: payload.role || 'aluno'
            });
        } catch (error) {
            return res.status(401).json({ valid: false, error: 'Token inválido' });
        }
    }

    if (!username || typeof password !== 'string') {
        return res.status(400).json({ valid: false, error: 'Nome de usuário e senha são obrigatórios' });
    }

    // Autenticação no primário para evitar falha por atraso de replicação após cadastro/reset
    const result = await poolPrimary.query(
        'SELECT id, name, username, email, role, password_hash FROM users WHERE username = $1',
        [username]
    );
    const user = result.rows[0];

    const verification = user ? await verifyPassword(password, user.password_hash) : { valid: false };
    if (!verification.valid) {
        return res.status(401).json({ valid: false, error: 'Nome de usuário ou senha inválidos' });
    }

    if (verification.legacy) {
        // Migração transparente: regrava o hash scrypt legado como bcrypt no primeiro login bem-sucedido.
        // A condição no password_hash evita sobrescrever uma senha trocada em paralelo (ex.: reset).
        try {
            const newHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
            await poolPrimary.query(
                'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2 AND password_hash = $3',
                [newHash, user.id, user.password_hash]
            );
        } catch (error) {
            // Falha na regravação não impede o login; tentará de novo no próximo acesso
            console.error('[Auth Service] Falha ao migrar hash legado para bcrypt:', error.message);
        }
    }

    return res.status(200).json({ valid: true, user: publicUser(user), token: createToken(user) });
}

async function createUser(req, res) {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;

    if (!name || !username || !email || !validPassword(password)) {
        return res.status(400).json({
            error: 'Nome, username, email e senha (mínimo de 8 caracteres) são obrigatórios'
        });
    }

    try {
        const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        // Cadastro público cria exclusivamente usuários com papel 'aluno'
        const result = await poolPrimary.query(
            `INSERT INTO users (name, username, email, role, password_hash)
             VALUES ($1, $2, $3, 'aluno', $4)
             RETURNING id, name, username, email, role`,
            [name, username, email, passwordHash]
        );
        const user = result.rows[0];
        return res.status(201).json({ user: publicUser(user), token: createToken(user) });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({ error: 'Email ou nome de usuário já cadastrado' });
        }
        throw error;
    }
}

async function updateUserRole(req, res) {
    if (!isAdminAuthorized(req)) {
        return res.status(403).json({
            error: 'Acesso negado: apenas administradores podem alterar papéis de usuário'
        });
    }

    const targetUsername = typeof req.params.username === 'string' ? req.params.username.trim() : '';
    const newRole = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';

    if (!targetUsername || !ALLOWED_ROLES.has(newRole)) {
        return res.status(400).json({
            error: "Username e papel válido ('aluno', 'professor' ou 'admin') são obrigatórios"
        });
    }

    const updated = await poolPrimary.query(
        `UPDATE users
         SET role = $1,
             updated_at = NOW()
         WHERE username = $2
         RETURNING id, name, username, email, role`,
        [newRole, targetUsername]
    );

    if (updated.rowCount === 0) {
        return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    return res.status(200).json({
        success: true,
        user: publicUser(updated.rows[0])
    });
}

async function recoverPassword(req, res) {
    const email = normalizeEmail(req.body.email);

    if (!email) {
        return res.status(400).json({
            error: 'E-mail cadastrado é obrigatório'
        });
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashResetToken(rawToken);

    const result = await poolPrimary.query(
        `UPDATE users
         SET reset_token_hash = $1,
             reset_token_expires_at = NOW() + ($2 || ' minutes')::interval,
             updated_at = NOW()
         WHERE email = $3
         RETURNING id, username, email`,
        [tokenHash, String(RESET_TOKEN_TTL_MINUTES), email]
    );

    if (result.rowCount > 0) {
        // Sem servidor SMTP/Mailpit: registra apenas no log interno do serviço (nunca na resposta HTTP)
        console.log(
            `[Auth Service] Token de recuperação gerado para ${result.rows[0].username} (${email}): ${rawToken} (válido por ${RESET_TOKEN_TTL_MINUTES} min)`
        );
    }

    return res.status(200).json({
        success: true,
        message: 'Se o e-mail estiver cadastrado, um token temporário de recuperação foi gerado.'
    });
}

async function resetUserPassword(req, res) {
    const email = normalizeEmail(req.body.email);
    const rawToken = typeof req.body.token === 'string'
        ? req.body.token.trim()
        : (typeof req.body.reset_token === 'string' ? req.body.reset_token.trim() : '');
    const { password, new_password: newPassword } = req.body;
    const passwordToStore = newPassword || password;

    if (!email || !rawToken || !validPassword(passwordToStore)) {
        return res.status(400).json({
            error: 'Email, token de recuperação e nova senha (mínimo de 8 caracteres) são obrigatórios'
        });
    }

    const passwordHash = await bcrypt.hash(passwordToStore, BCRYPT_ROUNDS);
    const tokenHash = hashResetToken(rawToken);

    // Validação e consumo atômicos do token em uma única query
    const updated = await poolPrimary.query(
        `UPDATE users
         SET password_hash = $1,
             reset_token_hash = NULL,
             reset_token_expires_at = NULL,
             updated_at = NOW()
         WHERE email = $2
           AND reset_token_hash = $3
           AND reset_token_expires_at > NOW()
         RETURNING id, name, username, email, role`,
        [passwordHash, email, tokenHash]
    );

    if (updated.rowCount === 0) {
        return res.status(401).json({
            error: 'Token de recuperação inválido, expirado ou já utilizado.'
        });
    }

    const updatedUser = updated.rows[0];
    return res.status(200).json({ user: publicUser(updatedUser), token: createToken(updatedUser) });
}

// Healthcheck usado pelo Docker/autoheal. Responde 200 enquanto o processo
// atende requisições, mesmo com o banco fora do ar: a validação de JWT não usa
// o banco, e reiniciar o serviço não resolveria uma queda do PostgreSQL (o
// failover cuida disso). O estado do banco vai no corpo da resposta.
app.get('/health', async (req, res) => {
    let database = 'ok';
    try {
        await Promise.race([
            poolPrimary.query('SELECT 1'),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1000))
        ]);
    } catch (error) {
        database = 'indisponível';
    }
    res.status(200).json({ status: 'Auth OK', database });
});

app.post('/api/auth/check', (req, res, next) => check(req, res).catch(next));
app.post('/api/auth/create_user', (req, res, next) => createUser(req, res).catch(next));
app.patch('/api/auth/users/:username/role', (req, res, next) => updateUserRole(req, res).catch(next));
app.post('/api/auth/reset_user_password', (req, res, next) => resetUserPassword(req, res).catch(next));
app.post('/api/auth/recover_password', (req, res, next) => recoverPassword(req, res).catch(next));

app.post('/api/auth/validate', (req, res) => {
    const { token } = req.body;

    if (typeof token === 'string' && token) {
        try {
            const payload = jwt.verify(token, JWT_SECRET);
            return res.status(200).json({
                valid: true,
                user: payload.email,
                user_id: payload.sub,
                role: payload.role || 'aluno'
            });
        } catch (error) {
            return res.status(401).json({ valid: false, error: 'Token inválido' });
        }
    }

    return res.status(401).json({ valid: false, error: 'Não autorizado' });
});

ensureSchema()
    .then(() => {
        app.listen(PORT, () => {
            console.log(`Auth Service rodando na porta ${PORT}`);
        });
    })
    .catch((error) => {
        console.error('[Auth Service] Falha ao preparar esquema do banco:', error.message);
        process.exit(1);
    });