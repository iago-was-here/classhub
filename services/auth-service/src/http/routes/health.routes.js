const express = require('express');

const DATABASE_CHECK_TIMEOUT_MS = 1000;

function withTimeout(promise, timeoutMs) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Healthcheck usado pelo Docker/autoheal. Responde 200 enquanto o processo
 * atende requisições, mesmo com o banco fora do ar: a validação de JWT não usa
 * o banco, e reiniciar o serviço não resolveria uma queda do PostgreSQL (o
 * failover cuida disso). O estado do banco vai no corpo da resposta.
 */
function createHealthRouter({ users }) {
    const router = express.Router();

    router.get('/health', async (req, res) => {
        let database = 'ok';
        try {
            await withTimeout(users.healthCheck(), DATABASE_CHECK_TIMEOUT_MS);
        } catch {
            database = 'indisponível';
        }
        res.status(200).json({ status: 'Auth OK', database });
    });

    return router;
}

module.exports = { createHealthRouter };
