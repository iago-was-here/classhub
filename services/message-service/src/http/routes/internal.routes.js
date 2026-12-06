/**
 * Rotas internas usadas só entre instâncias do Message Service:
 * sincronização do relógio de Lamport e mensagens da eleição Bully.
 */
const express = require('express');

function parseNonNegativeInteger(value) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 0 ? number : null;
}

function createClockRouter({ messageService }) {
    const router = express.Router();

    router.get('/internal/clock', (req, res) => {
        return res.status(200).json(messageService.currentClock());
    });

    router.post('/internal/messages', (req, res) => {
        const result = messageService.receivePeerMessage({
            rawTimestamp: req.body?.metadata?.lamportTimestamp
                ?? req.body?.lamportTimestamp
                ?? req.get('x-lamport-timestamp'),
            senderInstance: req.body?.metadata?.instanceId
                || req.body?.senderInstance
                || req.get('x-instance-id')
                || 'unknown',
            messageId: req.body?.message?.id || req.body?.messageId || 'sync'
        });
        return res.status(200).json(result);
    });

    return router;
}

function createElectionRouter({ electionCoordinator, instanceId }) {
    const router = express.Router();

    router.get('/internal/election', (req, res) => {
        if (!electionCoordinator) {
            return res.status(200).json({ instanceId, role: 'STANDALONE', isLeader: false, leaderId: null });
        }
        return res.status(200).json(electionCoordinator.getState());
    });

    router.post('/internal/election/message', (req, res) => {
        if (!electionCoordinator) {
            return res.status(503).json({ ok: false, error: 'Eleição não configurada' });
        }
        const fromId = parseNonNegativeInteger(req.body?.fromId);
        if (fromId === null) {
            return res.status(400).json({ ok: false, error: 'fromId inválido' });
        }
        return res.status(200).json(
            electionCoordinator.handleElectionMessage({ fromId, fromInstance: req.body?.fromInstance })
        );
    });

    router.post('/internal/election/coordinator', (req, res) => {
        if (!electionCoordinator) {
            return res.status(503).json({ accepted: false, error: 'Eleição não configurada' });
        }
        const leaderId = parseNonNegativeInteger(req.body?.leaderId);
        if (leaderId === null) {
            return res.status(400).json({ accepted: false, error: 'leaderId inválido' });
        }
        return res.status(200).json(
            electionCoordinator.handleCoordinator({ leaderId, instanceId: req.body?.instanceId })
        );
    });

    router.post('/internal/election/heartbeat', (req, res) => {
        if (!electionCoordinator) {
            return res.status(503).json({ ok: false, error: 'Eleição não configurada' });
        }
        const leaderId = parseNonNegativeInteger(req.body?.leaderId);
        if (leaderId === null) {
            return res.status(400).json({ ok: false, error: 'leaderId inválido' });
        }
        return res.status(200).json(
            electionCoordinator.handleHeartbeat({ leaderId, instanceId: req.body?.instanceId })
        );
    });

    return router;
}

module.exports = { createClockRouter, createElectionRouter };
