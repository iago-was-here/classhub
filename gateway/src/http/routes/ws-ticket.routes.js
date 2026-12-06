const express = require('express');

/** Emissão de ticket temporário e de uso único para a conexão WebSocket. */
function createWsTicketRouter({ ticketStore, requireJwt }) {
    const router = express.Router();

    router.post('/api/ws/ticket', requireJwt, (req, res) => {
        const { ticket, expiresIn } = ticketStore.issue({
            token: req.jwtToken,
            userId: req.user.sub,
            email: req.user.email
        });
        res.status(200).json({ success: true, ticket, expiresIn });
    });

    return router;
}

module.exports = { createWsTicketRouter };
