/**
 * Relógio lógico de Lamport mantido em memória por instância do serviço.
 */
class LamportClock {
    constructor(initialValue = 0) {
        this.value = Number.isInteger(initialValue) && initialValue >= 0 ? initialValue : 0;
    }

    current() {
        return this.value;
    }

    tick() {
        this.value += 1;
        return this.value;
    }

    receive(receivedTimestamp) {
        const parsed = parseLamportTimestamp(receivedTimestamp);
        if (parsed === null) {
            throw new RangeError('Timestamp lógico de Lamport inválido');
        }
        this.value = Math.max(this.value, parsed) + 1;
        return this.value;
    }
}

function parseLamportTimestamp(raw) {
    if (typeof raw === 'number') {
        return Number.isInteger(raw) && raw >= 0 ? raw : null;
    }
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
        const parsed = Number(raw.trim());
        return Number.isSafeInteger(parsed) ? parsed : null;
    }
    return null;
}

module.exports = { LamportClock, parseLamportTimestamp };
