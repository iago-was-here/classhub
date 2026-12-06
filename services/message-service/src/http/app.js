/**
 * Monta a aplicação Express: middlewares globais, serviços de aplicação e rotas.
 * Recebe as dependências prontas (injeção de dependência) para facilitar os testes.
 */
const os = require('node:os');
const cors = require('cors');
const express = require('express');
const { LamportClock } = require('../distributed/lamport-clock');
const { createPeerNotifier } = require('../distributed/peer-notifier');
const { createChannelService } = require('../services/channel-service');
const { createMessageService } = require('../services/message-service');
const { createAuthenticate } = require('./middleware/authenticate');
const { createErrorHandler, createUseCaseHandler } = require('./middleware/error-handler');
const { createAttachmentsRouter } = require('./routes/attachments.routes');
const { createChannelsRouter } = require('./routes/channels.routes');
const { createHealthRouter } = require('./routes/health.routes');
const { createClockRouter, createElectionRouter } = require('./routes/internal.routes');
const { createMessagesRouter } = require('./routes/messages.routes');

function createApp({
    authClient,
    messageStore,
    instanceId = process.env.INSTANCE_ID || os.hostname(),
    lamportClock = new LamportClock(),
    peerNotifier = createPeerNotifier({ instanceId }),
    electionCoordinator = null,
    log = console
}) {
    const channelService = createChannelService({ repository: messageStore });
    const messageService = createMessageService({
        repository: messageStore,
        lamportClock,
        peerNotifier,
        instanceId,
        log
    });
    const authenticate = createAuthenticate(authClient);
    const useCase = createUseCaseHandler(log);

    const app = express();
    app.disable('x-powered-by');
    app.use(cors());
    app.use(express.json({ limit: '16kb' }));

    app.use(createHealthRouter({ messageStore }));
    app.use(createChannelsRouter({ channelService, authenticate, useCase }));
    app.use(createMessagesRouter({ messageService, authenticate, useCase, instanceId }));
    app.use(createAttachmentsRouter({ messageService, authenticate, useCase, instanceId }));
    app.use(createClockRouter({ messageService }));
    app.use(createElectionRouter({ electionCoordinator, instanceId }));

    app.use(createErrorHandler(log));

    return app;
}

module.exports = { createApp };
