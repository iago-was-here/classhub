/** Recuperação de senha com token temporário de uso único. */
const { UnauthorizedError } = require('../domain/errors');
const { generateResetToken, hashResetToken } = require('../security/reset-token');

function createPasswordResetService({ users, passwordHasher, ttlMinutes, log = console }) {
    return {
        /**
         * Gera o token mesmo para e-mails não cadastrados e responde igual nos dois
         * casos, para não revelar quais e-mails existem.
         */
        async requestReset({ email }) {
            const rawToken = generateResetToken();
            const user = await users.saveResetToken({ email, tokenHash: hashResetToken(rawToken), ttlMinutes });
            if (user) {
                // Sem servidor SMTP/Mailpit: registra apenas no log interno do serviço (nunca na resposta HTTP)
                log.log(
                    `[Auth Service] Token de recuperação gerado para ${user.username} (${email}): ${rawToken} (válido por ${ttlMinutes} min)`
                );
            }
        },

        async resetPassword({ email, token, newPassword }) {
            const passwordHash = await passwordHasher.hash(newPassword);
            const user = await users.resetPasswordWithToken({
                email,
                tokenHash: hashResetToken(token),
                passwordHash
            });
            if (!user) {
                throw new UnauthorizedError('Token de recuperação inválido, expirado ou já utilizado.');
            }
            return user;
        }
    };
}

module.exports = { createPasswordResetService };
