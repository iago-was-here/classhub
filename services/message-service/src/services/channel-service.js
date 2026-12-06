/**
 * Casos de uso de canais de disciplina: listagem, criação (RBAC) e inscrições.
 */
const {
    ChannelCreatorCannotLeaveError,
    ChannelNotFoundError,
    ForbiddenError
} = require('../domain/errors');
const { canCreateChannel } = require('../domain/roles');
const { validateChannelInput } = require('../domain/validation');

function createChannelService({ repository }) {
    return {
        listChannels({ user }) {
            return repository.listChannels({ userId: user.id });
        },

        createChannel({ user, name, description }) {
            if (!canCreateChannel(user)) {
                throw new ForbiddenError('Apenas professores podem criar canais de disciplina');
            }
            const input = validateChannelInput({ name, description });
            return repository.createChannel({ userId: user.id, ...input });
        },

        /** Retorna true quando a inscrição foi criada e false quando já existia. */
        subscribe({ user, channelId }) {
            return repository.subscribe({ channelId, userId: user.id });
        },

        /**
         * Sai do canal (idempotente). O criador não pode sair, para o canal não
         * ficar sem dono. Retorna true quando a inscrição foi removida.
         */
        async unsubscribe({ user, channelId }) {
            const result = await repository.unsubscribe({ channelId, userId: user.id });
            if (!result) throw new ChannelNotFoundError();
            if (result.createdBy === user.id) throw new ChannelCreatorCannotLeaveError();
            return result.removed;
        }
    };
}

module.exports = { createChannelService };
