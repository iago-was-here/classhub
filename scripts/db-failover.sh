#!/bin/bash
# Failover do PostgreSQL: monitora o primário e, se ele cair, promove a réplica.
#
# As aplicações se conectam ao nome "db-primary", um apelido (alias) na rede do
# Docker. Ele funciona como um IP virtual: depois de promover a réplica, o
# script move o apelido para ela, e as novas conexões passam a ir para o novo
# primário sem reconfigurar nem reiniciar nenhum serviço.
#
# Uso: scripts/db-failover.sh            (monitora até detectar a falha)
#      scripts/db-failover.sh --now      (promove imediatamente)

export MSYS_NO_PATHCONV=1   # Git Bash no Windows: não converter caminhos

PRIMARY=postgres-primary
REPLICA=postgres-replica
ALIAS=db-primary
# Senha do PostgreSQL: do ambiente ou do .env na raiz do projeto (padrão: postgres).
ENV_FILE="$(dirname "$0")/../.env"
PG_PASS=${POSTGRES_PASSWORD:-$([ -f "$ENV_FILE" ] && sed -n 's/^POSTGRES_PASSWORD=//p' "$ENV_FILE" | tail -n 1 | tr -d '\r"'"'"'"')}; PG_PASS=${PG_PASS:-postgres}
MAX_FAILS=${MAX_FAILS:-3}
INTERVAL=${INTERVAL:-2}

log() { echo "[failover $(date +%H:%M:%S)] $*"; }

primary_ok() {
    docker exec "$PRIMARY" pg_isready -h 127.0.0.1 -U postgres -t 2 >/dev/null 2>&1
}

if [ "$1" != "--now" ]; then
    log "Monitorando $PRIMARY a cada ${INTERVAL}s (failover após $MAX_FAILS falhas seguidas)..."
    fails=0
    while [ "$fails" -lt "$MAX_FAILS" ]; do
        if primary_ok; then
            fails=0
        else
            fails=$((fails + 1))
            log "Primário não responde ($fails/$MAX_FAILS)"
        fi
        sleep "$INTERVAL"
    done
fi

# 1. Fencing: garante que o primário antigo não volte sozinho (restart: always),
#    o que criaria dois primários aceitando escrita (split-brain).
log "Isolando o primário antigo ($PRIMARY)..."
docker update --restart=no "$PRIMARY" >/dev/null
docker stop "$PRIMARY" >/dev/null 2>&1

# 2. Promove a réplica a primário (sai do modo somente leitura).
log "Promovendo $REPLICA a primário..."
docker exec -e PGPASSWORD="$PG_PASS" "$REPLICA" \
    psql -h 127.0.0.1 -U postgres -d communication -tAc "SELECT pg_promote(true, 30);" >/dev/null || {
    log "ERRO: não foi possível promover a réplica"; exit 1; }

# 3. Move o apelido de rede "db-primary" para o novo primário.
NETWORK=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}' "$REPLICA")
log "Movendo o apelido '$ALIAS' para $REPLICA na rede $NETWORK..."
docker network disconnect "$NETWORK" "$REPLICA"
docker network connect --alias "$ALIAS" --alias "$REPLICA" "$NETWORK" "$REPLICA"

IN_RECOVERY=$(docker exec -e PGPASSWORD="$PG_PASS" "$REPLICA" \
    psql -h 127.0.0.1 -U postgres -d communication -tAc "SELECT pg_is_in_recovery();")
log "Failover concluído. $REPLICA em recuperação? $IN_RECOVERY (f = aceita escrita)"
