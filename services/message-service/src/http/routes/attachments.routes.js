const express = require('express');
const { MAX_ATTACHMENT_BYTES, contentDisposition, validateAttachmentId } = require('../../domain/attachment');
const { requireChannelId } = require('../middleware/validate');

/**
 * Anexos dos canais. O upload recebe o arquivo bruto no corpo (sem multipart);
 * nome e legenda vêm na query. A autenticação acontece antes de ler o corpo.
 */
function createAttachmentsRouter({ messageService, authenticate, useCase, instanceId }) {
    const router = express.Router();
    const rawBody = express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES });

    router.post(
        '/api/channels/:channelId/attachments',
        authenticate,
        requireChannelId,
        rawBody,
        useCase('Não foi possível enviar o arquivo', async (req, res) => {
            const { message, lamportTimestamp } = await messageService.sendAttachment({
                user: req.user,
                channelId: req.channelId,
                filename: req.query.filename,
                caption: req.query.caption,
                data: Buffer.isBuffer(req.body) ? req.body : null
            });
            res.set('X-Instance-Id', instanceId);
            res.set('X-Lamport-Timestamp', String(lamportTimestamp));
            return res.status(201).json({ success: true, message });
        })
    );

    router.get(
        '/api/channels/:channelId/attachments/:attachmentId',
        authenticate,
        requireChannelId,
        useCase('Não foi possível baixar o arquivo', async (req, res) => {
            const attachment = await messageService.getAttachment({
                user: req.user,
                channelId: req.channelId,
                attachmentId: validateAttachmentId(req.params.attachmentId)
            });
            res.set({
                'Content-Type': attachment.mimeType,
                'Content-Length': String(attachment.size),
                'Content-Disposition': contentDisposition(attachment.filename),
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'private, no-store'
            });
            return res.status(200).send(attachment.data);
        })
    );

    return router;
}

module.exports = { createAttachmentsRouter };
