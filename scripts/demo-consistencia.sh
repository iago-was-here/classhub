#!/bin/bash
# Demonstração: consistência eventual x consistência forte na replicação do PostgreSQL.
#
# A replicação do ClassHub é assíncrona: o primário confirma a escrita sem
# esperar a réplica, então uma leitura feita na réplica logo depois pode não
# ver o dado (consistência eventual). Para tornar esse atraso visível, a demo
# aplica um atraso artificial de 3 s na réplica (recovery_min_apply_delay).
# Depois, ativa a replicação síncrona com synchronous_commit = remote_apply:
# o COMMIT só retorna quando a réplica já aplicou a escrita (consistência
# forte), ao custo de uma escrita mais lenta. Tudo é desfeito ao final.
#
# Uso: ./demo-consistencia.sh [--auto]

export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
env_from_file() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r"'"'"; }
PG_PASS=${POSTGRES_PASSWORD:-$(env_from_file POSTGRES_PASSWORD)}; PG_PASS=${PG_PASS:-postgres}
GREEN='\033[0;32m'; CYAN='\033[0;36m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
AUTO=0; [ "$1" = "--auto" ] && AUTO=1
DELAY=${DELAY:-3s}

title() { echo -e "\n${CYAN}=====================================================${NC}"; echo -e "${CYAN}  $*${NC}"; echo -e "${CYAN}=====================================================${NC}"; }
step()  { echo -e "\n${GREEN}>> $*${NC}"; }
pause() { [ "$AUTO" = 1 ] && return; read -r -p "   [ENTER] para continuar..."; }
now_ms() { echo $(( $(date +%s%N) / 1000000 )); }

sql() { # sql <container> <comando> [comando...]  (cada comando em sua própria transação)
    local container=$1; shift
    local args=()
    for statement in "$@"; do args+=(-c "$statement"); done
    docker exec -e PGPASSWORD="$PG_PASS" "$container" psql -h 127.0.0.1 -U postgres -d communication -tAq "${args[@]}"
}
sql_table() {
    docker exec -e PGPASSWORD="$PG_PASS" "$1" psql -h 127.0.0.1 -U postgres -d communication -c "$2"
}

PRIMARY=postgres-primary
REPLICA=postgres-replica

cleanup() {
    sql $PRIMARY "ALTER SYSTEM RESET synchronous_standby_names" "SELECT pg_reload_conf();" >/dev/null 2>&1
    sql $REPLICA "ALTER SYSTEM RESET recovery_min_apply_delay" "SELECT pg_reload_conf();" >/dev/null 2>&1
}
trap cleanup EXIT

read_on_replica() { sql $REPLICA "SELECT count(*) FROM consistency_demo WHERE value = '$1';"; }

title "CONSISTÊNCIA NA REPLICAÇÃO PRIMÁRIO -> RÉPLICA"
if [ "$(sql $PRIMARY 'SELECT pg_is_in_recovery();')" != "f" ]; then
    echo -e "${RED}$PRIMARY não está como primário (houve failover?). Restaure a stack antes.${NC}"; exit 1
fi
sql $PRIMARY "CREATE TABLE IF NOT EXISTS consistency_demo (id SERIAL PRIMARY KEY, value TEXT NOT NULL, written_at TIMESTAMPTZ NOT NULL DEFAULT NOW());"
sleep 1

step "Estado da replicação visto pelo primário (sync_state = async):"
sql_table $PRIMARY "SELECT application_name, state, sync_state FROM pg_stat_replication;"
step "Aplicando um atraso artificial de $DELAY na réplica, para o efeito ficar visível..."
sql $REPLICA "ALTER SYSTEM SET recovery_min_apply_delay = '$DELAY'" "SELECT pg_reload_conf();" >/dev/null
sleep 1
pause

# ---------- Consistência eventual ----------
title "1) CONSISTÊNCIA EVENTUAL (replicação assíncrona, padrão do ClassHub)"
value="eventual-$RANDOM"
step "Escrevendo '$value' no primário..."
start=$(now_ms)
sql $PRIMARY "INSERT INTO consistency_demo (value) VALUES ('$value');"
echo "   COMMIT confirmado em $(( $(now_ms) - start )) ms (não espera a réplica; ~0,5 s é só a abertura do docker exec)"
step "Lendo na réplica logo em seguida:"
echo -e "   linhas encontradas: ${RED}$(read_on_replica "$value")${NC}  <- leitura desatualizada (stale read)"
step "Consultando a réplica até o dado aparecer..."
until [ "$(read_on_replica "$value")" = "1" ]; do sleep 0.3; done
echo -e "   linhas encontradas: ${GREEN}1${NC}  -> a réplica convergiu $(( $(now_ms) - start )) ms depois da escrita"
pause

# ---------- Consistência forte ----------
title "2) CONSISTÊNCIA FORTE (replicação síncrona, remote_apply)"
step "Ativando a replicação síncrona no primário (synchronous_standby_names = '*')..."
sql $PRIMARY "ALTER SYSTEM SET synchronous_standby_names = '*'" "SELECT pg_reload_conf();" >/dev/null
sleep 1
sql_table $PRIMARY "SELECT application_name, state, sync_state FROM pg_stat_replication;"
value="forte-$RANDOM"
step "Escrevendo '$value' com synchronous_commit = remote_apply..."
start=$(now_ms)
sql $PRIMARY "SET synchronous_commit = remote_apply; INSERT INTO consistency_demo (value) VALUES ('$value');"
echo -e "   COMMIT confirmado em ${YELLOW}$(( $(now_ms) - start )) ms${NC} (esperou a réplica aplicar a escrita)"
step "Lendo na réplica logo em seguida:"
echo -e "   linhas encontradas: ${GREEN}$(read_on_replica "$value")${NC}  <- leitura sempre atualizada"
pause

title "RESUMO"
echo "  Eventual: escrita rápida e réplica disponível mesmo se o outro nó cair,"
echo "            mas leituras na réplica podem ver dados antigos por um tempo."
echo "  Forte:    toda leitura vê a última escrita, mas cada escrita espera a"
echo "            réplica (mais latência) e as escritas param se a réplica cair."
echo
echo "  No ClassHub: o Message Service lê o histórico de mensagens na réplica."
echo "  Com a replicação assíncrona, uma mensagem recém-enviada pode demorar"
echo "  alguns milissegundos para aparecer no histórico, mas ela já chega ao"
echo "  cliente em tempo real pelo WebSocket. Login, inscrições e escritas"
echo "  ficam no primário, onde é preciso ler o dado mais recente."
step "Desfazendo as alterações (atraso e replicação síncrona)..."
cleanup
sql_table $PRIMARY "SELECT application_name, sync_state FROM pg_stat_replication;"
