/**
 * Processa um evento recebido da fila de trabalho: registra o recebimento
 * (incluindo "(REENTREGA)", usado pela demo de tolerância a falhas) e o
 * republica no barramento fanout para que TODAS as réplicas o entreguem.
 * Se lançar erro, o consumidor da fila cuida das novas tentativas e da DLQ.
 */
const { delay } = require('../messaging/delay');

function createEventProcessor({
    broadcastBus,
    instanceName,
    maxAttempts,
    processingDelayMs = 0,
    failOnText = '',
    log = console
}) {
    return async function processEvent(event, { redelivered, attempts = 1 } = {}) {
        log.log(`[Notification ${instanceName}] Evento ${event.eventId} recebido da fila${redelivered ? ' (REENTREGA)' : ''} (tentativa ${attempts}/${maxAttempts})`);
        if (failOnText && event.data.text.includes(failOnText)) {
            throw new Error(`falha simulada: texto contém '${failOnText}'`);
        }
        if (processingDelayMs > 0) {
            log.log(`[Notification ${instanceName}] Processando por ${processingDelayMs} ms antes do ack...`);
            await delay(processingDelayMs);
        }
        await broadcastBus.publish(event);
        log.log(`[Notification ${instanceName}] Evento ${event.eventId} distribuído e confirmado (ack)`);
    };
}

module.exports = { createEventProcessor };
