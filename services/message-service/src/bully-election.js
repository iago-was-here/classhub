/**
 * Implementação do algoritmo de eleição de líder Bully entre instâncias do Message Service.
 */
function parseNodeId(rawNodeId, instanceId = '') {
    if (rawNodeId !== undefined && rawNodeId !== null && /^\d+$/.test(String(rawNodeId).trim())) {
        return Number(String(rawNodeId).trim());
    }
    const match = String(instanceId).match(/(\d+)$/);
    return match ? Number(match[1]) : 1;
}

function parsePeerNodes({ peerNodesEnv = '', peerUrlsEnv = '' } = {}) {
    const entries = String(peerNodesEnv)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

    if (entries.length > 0) {
        return entries
            .map((entry) => {
                const separatorIndex = entry.indexOf('=');
                if (separatorIndex <= 0) return null;
                const idPart = entry.slice(0, separatorIndex).trim();
                const urlPart = entry.slice(separatorIndex + 1).trim().replace(/\/+$/, '');
                if (!/^\d+$/.test(idPart) || !urlPart) return null;
                return { nodeId: Number(idPart), url: urlPart };
            })
            .filter(Boolean);
    }

    return String(peerUrlsEnv)
        .split(',')
        .map((url) => url.trim().replace(/\/+$/, ''))
        .filter(Boolean)
        .map((url) => {
            try {
                const hostname = new URL(url).hostname;
                return { nodeId: parseNodeId(null, hostname), url };
            } catch (error) {
                return null;
            }
        })
        .filter(Boolean);
}

function createBullyCoordinator({
    nodeId,
    instanceId,
    peers = [],
    heartbeatIntervalMs = 1000,
    electionTimeoutMs = 3000,
    requestTimeoutMs = 800,
    coordinatorTimeoutMs = 2000,
    initialDelayMs = 500,
    fetchImpl = fetch,
    onLeadershipChange = () => {},
    log = console
}) {
    const numericNodeId = Number(nodeId);
    if (!Number.isInteger(numericNodeId) || numericNodeId < 0) {
        throw new RangeError('nodeId numérico inválido para eleição Bully');
    }

    const normalizedPeers = peers
        .filter((peer) => Number.isInteger(peer?.nodeId) && peer.nodeId !== numericNodeId && peer.url)
        .map((peer) => ({ nodeId: peer.nodeId, url: peer.url.replace(/\/+$/, '') }));

    let role = 'FOLLOWER';
    let leaderId = null;
    let lastHeartbeatAt = Date.now();
    let electionInProgress = false;
    let stopped = true;

    let bootTimer = null;
    let heartbeatTimer = null;
    let monitorTimer = null;
    let coordinatorTimer = null;

    function prefix() {
        return `[Bully ${instanceId} (id=${numericNodeId})]`;
    }

    function clearCoordinatorTimer() {
        if (coordinatorTimer) {
            clearTimeout(coordinatorTimer);
            coordinatorTimer = null;
        }
    }

    function transitionTo(nextRole, nextLeaderId, reason) {
        const prevRole = role;
        const prevLeader = leaderId;
        const wasLeader = prevRole === 'LEADER';
        const nowLeader = nextRole === 'LEADER';

        role = nextRole;
        leaderId = nextLeaderId;

        if (prevRole !== nextRole || prevLeader !== nextLeaderId) {
            log.log(`${prefix()} Estado: ${prevRole} -> ${nextRole}${reason ? ` (${reason})` : ''}`);
        }

        if (wasLeader !== nowLeader) {
            onLeadershipChange(nowLeader, {
                nodeId: numericNodeId,
                instanceId,
                leaderId: nextLeaderId
            });
        }
    }

    async function postPeer(peer, path, body) {
        const response = await fetchImpl(`${peer.url}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(requestTimeoutMs)
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        return response.json().catch(() => ({}));
    }

    async function announceCoordinator() {
        const payload = { leaderId: numericNodeId, instanceId };
        await Promise.allSettled(
            normalizedPeers.map((peer) => postPeer(peer, '/internal/election/coordinator', payload))
        );
    }

    function becomeLeader(reason = 'nenhum nó superior respondeu') {
        clearCoordinatorTimer();
        electionInProgress = false;
        transitionTo('LEADER', numericNodeId, reason);
        announceCoordinator().catch(() => {});
    }

    function scheduleCoordinatorTimeout() {
        clearCoordinatorTimer();
        coordinatorTimer = setTimeout(() => {
            coordinatorTimer = null;
            if (stopped || !electionInProgress) return;
            electionInProgress = false;
            log.log(`${prefix()} Timeout aguardando COORDINATOR; reiniciando eleição`);
            startElection('timeout aguardando COORDINATOR').catch(() => {});
        }, coordinatorTimeoutMs);
        coordinatorTimer.unref?.();
    }

    async function startElection(reason = 'manual') {
        if (stopped || electionInProgress) return getState();

        electionInProgress = true;
        clearCoordinatorTimer();
        transitionTo('ELECTION', leaderId, reason);

        const higherPeers = normalizedPeers.filter((peer) => peer.nodeId > numericNodeId);
        if (higherPeers.length === 0) {
            becomeLeader('maior ID ativo');
            return getState();
        }

        log.log(
            `${prefix()} Enviando ELECTION para nós superiores: ${higherPeers.map((peer) => peer.nodeId).join(', ')}`
        );

        const results = await Promise.allSettled(
            higherPeers.map((peer) =>
                postPeer(peer, '/internal/election/message', {
                    fromId: numericNodeId,
                    fromInstance: instanceId
                })
            )
        );

        if (stopped || !electionInProgress) {
            return getState();
        }

        const gotOk = results.some(
            (result) => result.status === 'fulfilled' && result.value?.ok === true
        );

        if (!gotOk) {
            becomeLeader('nenhum nó superior respondeu');
            return getState();
        }

        log.log(`${prefix()} Recebeu OK de nó superior; aguardando COORDINATOR`);
        scheduleCoordinatorTimeout();
        return getState();
    }

    function handleElectionMessage({ fromId, fromInstance } = {}) {
        const senderId = Number(fromId);
        log.log(`${prefix()} Recebeu ELECTION de ${fromInstance || senderId} (id=${senderId})`);

        if (Number.isInteger(senderId) && senderId < numericNodeId) {
            if (role === 'LEADER') {
                setImmediate(() => {
                    if (!stopped && role === 'LEADER') {
                        announceCoordinator().catch(() => {});
                    }
                });
            } else if (!stopped && !electionInProgress) {
                setImmediate(() => {
                    startElection(`ELECTION recebido de nó inferior id=${senderId}`).catch(() => {});
                });
            }
            return { ok: true, nodeId: numericNodeId, instanceId };
        }

        return { ok: false, nodeId: numericNodeId, instanceId };
    }

    function handleCoordinator({ leaderId: incomingLeaderId, instanceId: coordinatorInstance } = {}) {
        const nextLeader = Number(incomingLeaderId);
        if (!Number.isInteger(nextLeader) || nextLeader < 0) {
            return { accepted: false, nodeId: numericNodeId, leaderId };
        }

        if (nextLeader < numericNodeId) {
            log.log(
                `${prefix()} Ignorando COORDINATOR de nó inferior (${coordinatorInstance || nextLeader}, id=${nextLeader}); iniciando eleição`
            );
            if (!stopped && !electionInProgress) {
                setImmediate(() => {
                    startElection(`COORDINATOR de nó inferior id=${nextLeader}`).catch(() => {});
                });
            }
            return { accepted: false, nodeId: numericNodeId, leaderId };
        }

        clearCoordinatorTimer();
        electionInProgress = false;
        lastHeartbeatAt = Date.now();

        if (nextLeader === numericNodeId) {
            transitionTo('LEADER', numericNodeId, 'confirmado como coordenador');
        } else {
            transitionTo(
                'FOLLOWER',
                nextLeader,
                `novo líder: ${coordinatorInstance || `id=${nextLeader}`}, id=${nextLeader}`
            );
        }

        return { accepted: true, nodeId: numericNodeId, leaderId };
    }

    function handleHeartbeat({ leaderId: incomingLeaderId, instanceId: senderInstance } = {}) {
        const senderLeader = Number(incomingLeaderId);
        if (!Number.isInteger(senderLeader) || senderLeader < 0) {
            return { ok: false, nodeId: numericNodeId, leaderId };
        }

        if (senderLeader < numericNodeId) {
            log.log(
                `${prefix()} Rejeitando heartbeat de líder inferior (${senderInstance || senderLeader}, id=${senderLeader}); iniciando eleição`
            );
            if (!stopped && !electionInProgress) {
                setImmediate(() => {
                    startElection(`heartbeat de nó inferior id=${senderLeader}`).catch(() => {});
                });
            }
            return { ok: false, nodeId: numericNodeId, leaderId };
        }

        lastHeartbeatAt = Date.now();
        if (role !== 'FOLLOWER' || leaderId !== senderLeader) {
            clearCoordinatorTimer();
            electionInProgress = false;
            transitionTo(
                'FOLLOWER',
                senderLeader,
                `heartbeat de ${senderInstance || `id=${senderLeader}`}, id=${senderLeader}`
            );
        }

        return { ok: true, nodeId: numericNodeId, leaderId };
    }

    async function sendHeartbeats() {
        if (stopped || role !== 'LEADER') return;
        const payload = { leaderId: numericNodeId, instanceId };
        await Promise.allSettled(
            normalizedPeers.map((peer) => postPeer(peer, '/internal/election/heartbeat', payload))
        );
    }

    function checkLeaderTimeout() {
        if (stopped || role !== 'FOLLOWER' || electionInProgress) return;
        if (Date.now() - lastHeartbeatAt >= electionTimeoutMs) {
            log.log(`${prefix()} Heartbeat do líder (id=${leaderId ?? 'nenhum'}) expirou`);
            startElection('timeout de heartbeat do líder').catch(() => {});
        }
    }

    function start() {
        if (!stopped) return;
        stopped = false;
        lastHeartbeatAt = Date.now();

        heartbeatTimer = setInterval(() => {
            sendHeartbeats().catch(() => {});
        }, heartbeatIntervalMs);
        heartbeatTimer.unref?.();

        const monitorIntervalMs = Math.max(200, Math.floor(heartbeatIntervalMs / 2));
        monitorTimer = setInterval(() => {
            checkLeaderTimeout();
        }, monitorIntervalMs);
        monitorTimer.unref?.();

        bootTimer = setTimeout(() => {
            bootTimer = null;
            if (!stopped && role !== 'LEADER' && leaderId === null) {
                startElection('inicialização').catch(() => {});
            }
        }, initialDelayMs);
        bootTimer.unref?.();
    }

    function stop() {
        stopped = true;
        if (bootTimer) {
            clearTimeout(bootTimer);
            bootTimer = null;
        }
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (monitorTimer) {
            clearInterval(monitorTimer);
            monitorTimer = null;
        }
        clearCoordinatorTimer();
        electionInProgress = false;
        if (role === 'LEADER') {
            transitionTo('FOLLOWER', null, 'encerramento do serviço');
        }
    }

    function getState() {
        return {
            nodeId: numericNodeId,
            instanceId,
            role,
            leaderId,
            isLeader: role === 'LEADER',
            electionInProgress
        };
    }

    return {
        start,
        stop,
        startElection,
        handleElectionMessage,
        handleCoordinator,
        handleHeartbeat,
        getState
    };
}

module.exports = {
    parseNodeId,
    parsePeerNodes,
    createBullyCoordinator
};
