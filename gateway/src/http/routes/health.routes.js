const express = require('express');

/** Healthcheck usado pelo Docker/autoheal (ver docker-compose.yml). */
function createHealthRouter() {
    const router = express.Router();

    router.get('/health', (req, res) => {
        res.status(200).json({ status: 'Gateway OK' });
    });

    return router;
}

module.exports = { createHealthRouter };
