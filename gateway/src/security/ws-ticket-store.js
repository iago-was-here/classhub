const crypto = require('node:crypto');

/**
 * Tickets temporários e de uso único para o handshake WebSocket. O navegador não
 * envia header Authorization no upgrade, então o cliente troca o JWT por um
 * ticket (POST /api/ws/ticket) e o usa na query string de /ws.
 *
 * Armazenamento em memória: há uma única instância do gateway.
 */
function createWsTicketStore({ ttlMs, sweepIntervalMs, now = Date.now } = {}) {
    const tickets = new Map();
    let sweepTimer = null;

    function sweepExpired() {
        const current = now();
        for (const [ticket, entry] of tickets.entries()) {
            if (entry.expiresAt <= current) {
                tickets.delete(ticket);
            }
        }
    }

    return {
        issue({ token, userId, email }) {
            const ticket = crypto.randomBytes(24).toString('hex');
            tickets.set(ticket, { token, userId, email, expiresAt: now() + ttlMs });
            return { ticket, expiresIn: Math.floor(ttlMs / 1000) };
        },

        /** Remove o ticket e o retorna se ainda for válido; senão, `null`. */
        consume(ticket) {
            const entry = tickets.get(ticket);
            tickets.delete(ticket);
            if (!entry || entry.expiresAt <= now()) {
                return null;
            }
            return entry;
        },

        sweepExpired,

        get size() {
            return tickets.size;
        },

        startSweeper() {
            if (sweepTimer || !sweepIntervalMs) return;
            sweepTimer = setInterval(sweepExpired, sweepIntervalMs);
            sweepTimer.unref();
        },

        stopSweeper() {
            clearInterval(sweepTimer);
            sweepTimer = null;
        }
    };
}

module.exports = { createWsTicketStore };
