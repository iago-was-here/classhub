/**
 * Casos de uso de mensagens: envio (com relógio de Lamport e propagação aos
 * pares), leitura do histórico e sincronização do relógio vinda de outra instância.
 */
const { createHash } = require('node:crypto');
const { validateAttachment, validateCaption } = require('../domain/attachment');
const { ForbiddenError, NotFoundError, ValidationError } = require('../domain/errors');
const { canPostAnnouncement } = require('../domain/roles');
const { parseLamportTimestamp } = require('../distributed/lamport-clock');

function createMessageService({ repository, lamportClock, peerNotifier, instanceId, log = console }) {
    return {
        async sendMessage({ user, channelId, text, kind = 'message' }) {
            // RBAC antes de avançar o relógio ou tocar no banco.
            if (kind === 'announcement' && !canPostAnnouncement(user)) {
                throw new ForbiddenError('Apenas professores podem publicar avisos');
            }
            const lamportTimestamp = lamportClock.tick();
            // A mensagem e o evento do outbox são gravados na mesma transação.
            const message = await repository.create({
                channelId,
                authorId: user.id,
                text,
                kind,
                lamportTimestamp,
                instanceId
            });
            log.log(`[Message ${instanceId}] Mensagem ${message.id} enviada | lamport=${lamportTimestamp}`);
            await peerNotifier.notifyMessageSent(message, { lamportTimestamp });
            return { message, lamportTimestamp };
        },

        /** Envia um arquivo como mensagem do canal (a legenda vira o texto). */
        async sendAttachment({ user, channelId, filename, data, caption }) {
            const metadata = validateAttachment({ filename, data });
            const text = validateCaption(caption) || metadata.filename;
            const lamportTimestamp = lamportClock.tick();
            const message = await repository.create({
                channelId,
                authorId: user.id,
                text,
                kind: 'message',
                attachment: { ...metadata, data, sha256: createHash('sha256').update(data).digest('hex') },
                lamportTimestamp,
                instanceId
            });
            log.log(`[Message ${instanceId}] Anexo ${message.attachment?.id} enviado | lamport=${lamportTimestamp}`);
            await peerNotifier.notifyMessageSent(message, { lamportTimestamp });
            return { message, lamportTimestamp };
        },

        async getAttachment({ user, channelId, attachmentId }) {
            const attachment = await repository.findAttachment({ channelId, attachmentId, userId: user.id });
            if (!attachment) throw new NotFoundError('Anexo não encontrado');
            return attachment;
        },

        listMessages({ user, channelId, limit, before, kind = null }) {
            return repository.list({ channelId, userId: user.id, limit, before, kind });
        },

        currentClock() {
            return { instanceId, lamportTimestamp: lamportClock.current() };
        },

        /**
         * Regra de recebimento de Lamport: local = max(local, recebido) + 1.
         * Mensagens da própria instância não alteram o relógio.
         */
        receivePeerMessage({ rawTimestamp, senderInstance = 'unknown', messageId = 'sync' }) {
            const receivedTimestamp = parseLamportTimestamp(rawTimestamp);
            if (receivedTimestamp === null) {
                throw new ValidationError('Timestamp lógico de Lamport inválido ou ausente');
            }

            if (senderInstance === instanceId) {
                return { success: true, instanceId, lamportTimestamp: lamportClock.current() };
            }

            const updatedTimestamp = lamportClock.receive(receivedTimestamp);
            log.log(
                `[Message ${instanceId}] Mensagem ${messageId} recebida de ${senderInstance} | lamport_recebido=${receivedTimestamp} -> lamport_local=${updatedTimestamp}`
            );
            return {
                success: true,
                instanceId,
                senderInstance,
                receivedTimestamp,
                lamportTimestamp: updatedTimestamp
            };
        }
    };
}

module.exports = { createMessageService };
