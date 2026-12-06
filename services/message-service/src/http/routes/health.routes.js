const express = require('express');

function createHealthRouter({ messageStore }) {
    const router = express.Router();

    router.get('/health', async (req, res) => {
        try {
            await messageStore.healthCheck();
            return res.status(200).json({ status: 'ok' });
        } catch (error) {
            return res.status(503).json({ status: 'unavailable' });
        }
    });

    return router;
}

module.exports = { createHealthRouter };
