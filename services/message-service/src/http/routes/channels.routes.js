const express = require('express');
const { requireChannelId } = require('../middleware/validate');

function createChannelsRouter({ channelService, authenticate, useCase }) {
    const router = express.Router();

    router.get('/api/channels', authenticate, useCase('Não foi possível consultar os canais', async (req, res) => {
        const channels = await channelService.listChannels({ user: req.user });
        return res.status(200).json({ success: true, channels });
    }));

    router.post('/api/channels', authenticate, useCase('Não foi possível criar o canal', async (req, res) => {
        const channel = await channelService.createChannel({
            user: req.user,
            name: req.body?.name,
            description: req.body?.description
        });
        return res.status(201).json({ success: true, channel });
    }));

    router.post('/api/channels/join', authenticate, useCase('Não foi possível entrar no canal', async (req, res) => {
        const { channelId, created } = await channelService.joinByInviteCode({
            user: req.user,
            inviteCode: req.body?.inviteCode
        });
        return res.status(created ? 201 : 200).json({ success: true, subscribed: true, channelId });
    }));

    router.post(
        '/api/channels/:channelId/subscriptions',
        authenticate,
        requireChannelId,
        useCase('Não foi possível se inscrever no canal', async (req, res) => {
            const created = await channelService.subscribe({
                user: req.user,
                channelId: req.channelId,
                inviteCode: req.body?.inviteCode
            });
            return res.status(created ? 201 : 200).json({ success: true, subscribed: true });
        })
    );

    router.post(
        '/api/channels/:channelId/invite-code',
        authenticate,
        requireChannelId,
        useCase('Não foi possível gerar outro código de convite', async (req, res) => {
            const inviteCode = await channelService.regenerateInviteCode({ user: req.user, channelId: req.channelId });
            return res.status(200).json({ success: true, inviteCode });
        })
    );

    router.delete(
        '/api/channels/:channelId/subscriptions',
        authenticate,
        requireChannelId,
        useCase('Não foi possível sair do canal', async (req, res) => {
            await channelService.unsubscribe({ user: req.user, channelId: req.channelId });
            return res.status(200).json({ success: true, subscribed: false });
        })
    );

    return router;
}

module.exports = { createChannelsRouter };
