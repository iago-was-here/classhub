const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 8081;
const JWT_SECRET = process.env.JWT_SECRET || 'secret';

const poolPrimary = new Pool({
    host: process.env.DB_PRIMARY_HOST || process.env.DB_HOST || 'postgres-primary',
    port: process.env.DB_PRIMARY_PORT || process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'communication',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres'
});

const poolReplica = new Pool({
    host: process.env.DB_REPLICA_HOST || 'postgres-replica',
    port: process.env.DB_REPLICA_PORT || process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'communication',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres'
});

// Conexões ociosas derrubadas pelo banco (ex.: failover) não devem encerrar o processo.
for (const pool of [poolPrimary, poolReplica]) {
    pool.on('error', (error) => console.error('[Auth Service] Conexão com o banco perdida:', error.message));
}

function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    const passwordHash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${passwordHash}`;
}

function passwordMatches(password, storedHash) {
    const [salt, passwordHash] = storedHash.split(':');
    if (!salt || !passwordHash) return false;

    const calculatedHash = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(
        Buffer.from(calculatedHash, 'hex'),
        Buffer.from(passwordHash, 'hex')
    );
}

function publicUser(user) {
    return { id: user.id, name: user.name, username: user.username, email: user.email };
}

function createToken(user) {
    return jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: '1d' });
}

function validPassword(password) {
    return typeof password === 'string' && password.length >= 8;
}

async function check(req, res) {
    const { token } = req.body;
    // 1. Pega o username do corpo da requisição em vez do email
    const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    const { password } = req.body;

    if (token) {
        try {
            const payload = jwt.verify(token, JWT_SECRET);
            return res.status(200).json({ valid: true, user: payload.email, user_id: payload.sub });
        } catch (error) {
            return res.status(401).json({ valid: false, error: 'Token inválido' });
        }
    }

    // 2. Valida se o username foi enviado
    if (!username || typeof password !== 'string') {
        return res.status(400).json({ valid: false, error: 'Nome de usuário e senha são obrigatórios' });
    }

    // 3. Altera a consulta SQL para buscar pela coluna username
    const result = await poolReplica.query(
        'SELECT id, name, username, email, password_hash FROM users WHERE username = $1',
        [username]
    );
    const user = result.rows[0];

    if (!user || !passwordMatches(password, user.password_hash)) {
        return res.status(401).json({ valid: false, error: 'Nome de usuário ou senha inválidos' });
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
        const result = await poolPrimary.query(
            `INSERT INTO users (name, username, email, password_hash)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, username, email`,
            [name, username, email, hashPassword(password)]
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

async function resetUserPassword(req, res) {
    const email = normalizeEmail(req.body.email);
    const { password, new_password: newPassword } = req.body;
    const passwordToStore = newPassword || password;

    if (!email || !validPassword(passwordToStore)) {
        return res.status(400).json({
            error: 'Email e nova senha (mínimo de 8 caracteres) são obrigatórios'
        });
    }

    const result = await poolPrimary.query(
        `UPDATE users SET password_hash = $1, updated_at = NOW()
         WHERE email = $2 RETURNING id, name, username, email`,
        [hashPassword(passwordToStore), email]
    );

    if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    const user = result.rows[0];
    return res.status(200).json({ user: publicUser(user), token: createToken(user) });
}

async function recoverPassword(req, res) {
    const email = normalizeEmail(req.body.email);

    if (!email) {
        return res.status(400).json({
            error: 'E-mail cadastrado é obrigatório'
        });
    }

    const result = await poolReplica.query(
        'SELECT id, name, username, email FROM users WHERE email = $1',
        [email]
    );

    if (result.rowCount === 0) {
        return res.status(404).json({
            error: 'E-mail não encontrado no banco de dados.'
        });
    }

    return res.status(200).json({
        success: true,
        message: 'Seu e-mail de recuperação foi enviado!'
    });
}

app.post('/api/auth/check', (req, res, next) => check(req, res).catch(next));
app.post('/api/auth/create_user', (req, res, next) => createUser(req, res).catch(next));
app.post('/api/auth/reset_user_password', (req, res, next) => resetUserPassword(req, res).catch(next));
app.post('/api/auth/recover_password', (req, res, next) => recoverPassword(req, res).catch(next));

// Rota REST para validar a autenticação
app.post('/api/auth/validate', (req, res) => {
    const { token } = req.body;

    if (typeof token === 'string' && token) {
        try {
            const payload = jwt.verify(token, JWT_SECRET);
            return res.status(200).json({
                valid: true,
                user: payload.email,
                user_id: payload.sub
            });
        } catch (error) {
            return res.status(401).json({ valid: false, error: 'Token inválido' });
        }
    }

    return res.status(401).json({ valid: false, error: 'Não autorizado' });
});

app.listen(PORT, () => {
    console.log(`Auth Service rodando na porta ${PORT}`);
});
