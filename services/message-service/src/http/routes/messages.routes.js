const express = require('express');
const { parseMessageKindFilter, parsePagination, validateMessageKind } = require('../../domain/validation');
const { requireChannelId, requireMessageText } = require('../middleware/validate');

function createMessagesRouter({ messageService, authenticate, useCase, instanceId }) {
    const router = express.Router();

    // O texto é validado antes da autenticação para não consultar o Auth Service à toa.
    const sendMessage = [
        requireMessageText,
        authenticate,
        requireChannelId,
        useCase('Não foi possível salvar a mensagem', async (req, res) => {
            const { message, lamportTimestamp } = await messageService.sendMessage({
                user: req.user,
                channelId: req.channelId,
                text: req.messageText,
                kind: validateMessageKind(req.body?.kind)
            });
            res.set('X-Instance-Id', instanceId);
            res.set('X-Lamport-Timestamp', String(lamportTimestamp));
            return res.status(201).json({ success: true, message });
        })
    ];

    const listMessages = [
        authenticate,
        requireChannelId,
        useCase('Não foi possível consultar mensagens', async (req, res) => {
            const { limit, before } = parsePagination(req.query);
            const messages = await messageService.listMessages({
                user: req.user,
                channelId: req.channelId,
                limit,
                before,
                kind: parseMessageKindFilter(req.query.kind)
            });
            return res.status(200).json({ success: true, messages });
        })
    ];

    router.post('/api/channels/:channelId/messages', sendMessage);
    router.get('/api/channels/:channelId/messages', listMessages);
    // Rotas legadas: canal no corpo ou na query.
    router.post('/api/messages', sendMessage);
    router.get('/api/messages', listMessages);

    return router;
}

module.exports = { createMessagesRouter };
