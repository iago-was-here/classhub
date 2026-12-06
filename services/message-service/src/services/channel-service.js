/**
 * Casos de uso de canais de disciplina: listagem, criação (RBAC), inscrições
 * autorizadas por código de convite e saída do canal.
 */
const {
    ChannelCreatorCannotLeaveError,
    ChannelNotFoundError,
    ForbiddenError,
    InvalidInviteCodeError
} = require('../domain/errors');
const { generateInviteCode, normalizeInviteCode, validateInviteCode } = require('../domain/invite-code');
const { canCreateChannel, canJoinWithoutInvite, canManageChannel } = require('../domain/roles');
const { validateChannelInput } = require('../domain/validation');

/** O código de convite só é exposto a quem pode gerenciar o canal. */
function presentChannel(channel, user) {
    return canManageChannel(user, channel) ? channel : { ...channel, inviteCode: null };
}

function createChannelService({ repository, newInviteCode = generateInviteCode }) {
    return {
        async listChannels({ user }) {
            const channels = await repository.listChannels({ userId: user.id });
            return channels.map((channel) => presentChannel(channel, user));
        },

        createChannel({ user, name, description }) {
            if (!canCreateChannel(user)) {
                throw new ForbiddenError('Apenas professores podem criar canais de disciplina');
            }
            const input = validateChannelInput({ name, description });
            return repository.createChannel({ userId: user.id, ...input, inviteCode: newInviteCode() });
        },

        /**
         * Entra no canal pelo id. Exige o código de convite, exceto para admins,
         * para o criador e para quem já é membro (idempotente).
         * Retorna true quando a inscrição foi criada e false quando já existia.
         */
        async subscribe({ user, channelId, inviteCode }) {
            const channel = await repository.findChannelAccess({ channelId, userId: user.id });
            if (!channel) throw new ChannelNotFoundError();
            if (channel.isMember) return false;
            if (!canJoinWithoutInvite(user, channel)) {
                const code = normalizeInviteCode(inviteCode);
                if (!code) throw new InvalidInviteCodeError('Informe o código de convite do canal');
                if (code !== channel.inviteCode) throw new InvalidInviteCodeError();
            }
            return repository.subscribe({ channelId, userId: user.id });
        },

        /** Entra no canal só com o código (o aluno não precisa saber o id). */
        async joinByInviteCode({ user, inviteCode }) {
            const code = validateInviteCode(inviteCode);
            const channel = await repository.findChannelByInviteCode({ inviteCode: code });
            if (!channel) throw new InvalidInviteCodeError();
            const created = await repository.subscribe({ channelId: channel.id, userId: user.id });
            return { channelId: channel.id, created };
        },

        /** Gera um novo código e invalida o anterior (só criador ou admin). */
        async regenerateInviteCode({ user, channelId }) {
            const channel = await repository.findChannelAccess({ channelId, userId: user.id });
            if (!channel) throw new ChannelNotFoundError();
            if (!canManageChannel(user, channel)) {
                throw new ForbiddenError('Apenas o criador do canal ou um admin pode gerar outro código');
            }
            const inviteCode = newInviteCode();
            if (!(await repository.updateInviteCode({ channelId, inviteCode }))) {
                throw new ChannelNotFoundError();
            }
            return inviteCode;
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
