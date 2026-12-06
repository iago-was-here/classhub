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

module.exports = { createPeerNotifier };
