/**
 * Lembra os últimos eventIds entregues por esta instância. A fila garante
 * entrega "pelo menos uma vez", então reentregas podem ocorrer; este conjunto
 * evita entregar duas vezes o mesmo evento aos clientes WebSocket.
 */
function createRecentEventIds({ capacity = 1000 } = {}) {
    const ids = new Set();
    return {
        /** Retorna true se o id já foi visto; caso contrário, registra-o. */
        alreadyDelivered(eventId) {
            if (ids.has(eventId)) return true;
            ids.add(eventId);
            if (ids.size > capacity) ids.delete(ids.values().next().value);
            return false;
        },
        get size() {
            return ids.size;
        }
    };
}

module.exports = { createRecentEventIds };
