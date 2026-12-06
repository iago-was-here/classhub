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

/**
 * Propaga mensagens enviadas e seu timestamp lógico para as demais instâncias.
 */
function createPeerNotifier({
    instanceId,
    peerUrls = [],
    fetchImpl = fetch,
    timeoutMs = 1500,
    log = console
}) {
    const targets = peerUrls
        .map((url) => url.trim().replace(/\/+$/, ''))
        .filter(Boolean);

    return {
        async notifyMessageSent(message, { lamportTimestamp }) {
            if (targets.length === 0) return [];

            const payload = {
                message,
                metadata: {
                    instanceId,
                    lamportTimestamp
                }
            };

            const results = await Promise.allSettled(
                targets.map(async (peerUrl) => {
                    const response = await fetchImpl(`${peerUrl}/internal/messages`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Instance-Id': instanceId,
                            'X-Lamport-Timestamp': String(lamportTimestamp)
                        },
                        body: JSON.stringify(payload),
                        signal: AbortSignal.timeout(timeoutMs)
                    });
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status}`);
                    }
                    return peerUrl;
                })
            );

            results.forEach((result, index) => {
                if (result.status === 'rejected') {
                    log.warn(
                        `[Message ${instanceId}] Falha ao sincronizar Lamport com ${targets[index]}:`,
                        result.reason?.message || result.reason
                    );
                }
            });

            return results;
        }
    };
}

module.exports = {
    LamportClock,
    parseLamportTimestamp,
    createPeerNotifier
};
