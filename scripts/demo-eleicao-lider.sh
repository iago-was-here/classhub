#!/bin/bash
# Demonstração de eleição de líder (algoritmo Bully) entre message-1, message-2 e message-3
# e publicação exclusiva do outbox pelo líder sem duplicidade.
#
# Uso: ./demo-eleicao-lider.sh [--auto]

export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

GREEN='\033[0;32m'; CYAN='\033[0;36m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
# O gateway (porta 8080) não é mais exposto: tudo passa pelo Caddy em https://$DOMAIN.
# DOMAIN e ADMIN_SECRET vêm do ambiente ou do .env (lido sem "source", pois hashes bcrypt contêm '$').
env_from_file() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r"'"'"; }
PG_PASS=${POSTGRES_PASSWORD:-$(env_from_file POSTGRES_PASSWORD)}; PG_PASS=${PG_PASS:-postgres}
DOMAIN=${DOMAIN:-$(env_from_file DOMAIN)}; DOMAIN=${DOMAIN:-localhost}
ADMIN_SECRET=${ADMIN_SECRET:-$(env_from_file ADMIN_SECRET)}
GATEWAY=${GATEWAY:-https://$DOMAIN}
CURL_TLS=(); [ "$DOMAIN" = "localhost" ] && CURL_TLS=(-k)   # certificado autoassinado do Caddy em localhost
AUTO=0
[ "$1" = "--auto" ] && AUTO=1

title() { echo -e "\n${CYAN}=====================================================${NC}"; echo -e "${CYAN}  $*${NC}"; echo -e "${CYAN}=====================================================${NC}"; }
step()  { echo -e "\n${GREEN}>> $*${NC}"; }
warn()  { echo -e "${RED}$*${NC}"; }
pause() { [ "$AUTO" = 1 ] && return; read -r -p "   [ENTER] para continuar..."; }

# Só professores criam canais (RBAC): promove o usuário de demo via rota administrativa
# e faz login de novo, porque o papel vai dentro do JWT.
promote_to_professor() {
    local username=$1 password=$2 code
    [ -z "$ADMIN_SECRET" ] && { warn "ADMIN_SECRET não definido (.env ou ambiente): necessário para promover o usuário de demo a professor."; exit 1; }
    code=$(curl -s "${CURL_TLS[@]}" -o /dev/null -w '%{http_code}' -X PATCH "$GATEWAY/api/auth/users/$username/role" \
        -H "x-admin-key: $ADMIN_SECRET" -H 'Content-Type: application/json' -d '{"role":"professor"}')
    [ "$code" != "200" ] && { warn "Falha ao promover $username a professor (HTTP $code)."; exit 1; }
    TOKEN=$(curl -s "${CURL_TLS[@]}" -X POST "$GATEWAY/api/auth/check" -H 'Content-Type: application/json' \
        -d "{\"username\":\"$username\",\"password\":\"$password\"}" \
        | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
    [ -z "$TOKEN" ] && { warn "Falha ao fazer login novamente como $username."; exit 1; }
}

NODES=(message-1 message-2 message-3)

wait_healthy() {
    local service=$1
    for _ in $(seq 1 45); do
        if docker compose ps "$service" --format '{{.Status}}' 2>/dev/null | grep -q '(healthy)'; then
            return 0
        fi
        sleep 2
    done
    warn "Timeout esperando $service ficar saudável"
    return 1
}

election_state() {
    local container=$1
    docker exec "$container" node -e "fetch('http://127.0.0.1:8082/internal/election').then(r=>r.text()).then(console.log)" 2>/dev/null
}

find_leader() {
    for c in "${NODES[@]}"; do
        local json
        json=$(election_state "$c")
        if echo "$json" | grep -q '"isLeader":true'; then
            echo "$c"
            return 0
        fi
    done
    return 1
}

print_states() {
    for c in "${NODES[@]}"; do
        local state
        state=$(election_state "$c")
        if [ -n "$state" ]; then
            echo "   $c -> $state"
        else
            echo "   $c -> OFFLINE"
        fi
    done
}

# ---------- 1. Verificar ou subir o ambiente ----------
title "1) VERIFICANDO / SUBINDO O AMBIENTE"
need_up=0
for c in "${NODES[@]}"; do
    if ! docker compose ps "$c" --format '{{.Status}}' 2>/dev/null | grep -q '(healthy)'; then
        need_up=1
    fi
done

if [ "$need_up" = 1 ]; then
    step "Subindo a stack com docker compose up -d --build..."
    docker compose up -d --build || exit 1
    for c in "${NODES[@]}"; do
        wait_healthy "$c" || exit 1
    done
else
    step "Instâncias message-1, message-2 e message-3 já estão saudáveis."
fi

step "Aguardando consolidação da eleição inicial..."
LEADER=""
for _ in $(seq 1 20); do
    LEADER=$(find_leader)
    [ -n "$LEADER" ] && break
    sleep 0.5
done
[ -z "$LEADER" ] && { warn "Nenhum líder eleito."; print_states; exit 1; }

print_states
echo -e "   Líder atual: ${YELLOW}$LEADER${NC}"
pause

# ---------- 2. Preparar usuário, canal e testar publicação antes da queda ----------
title "2) PUBLICAÇÃO DO OUTBOX APENAS PELO LÍDER"
suffix=$RANDOM$RANDOM
body="{\"name\":\"Demo Bully\",\"username\":\"bully$suffix\",\"email\":\"bully$suffix@classhub.local\",\"password\":\"senha12345\"}"
TOKEN=$(curl -s "${CURL_TLS[@]}" -X POST "$GATEWAY/api/auth/create_user" -H 'Content-Type: application/json' -d "$body" \
    | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
[ -z "$TOKEN" ] && { warn "Falha ao criar usuário via gateway ($GATEWAY)."; exit 1; }
promote_to_professor "bully$suffix" "senha12345"

CHANNEL=$(curl -s "${CURL_TLS[@]}" -X POST "$GATEWAY/api/channels" -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' -d '{"name":"Demo Eleicao Bully","description":"demo"}' \
    | sed -n 's/.*"channel":{"id":"\([^"]*\)".*/\1/p')
[ -z "$CHANNEL" ] && { warn "Falha ao criar canal."; exit 1; }

before_send=$(date -u +%Y-%m-%dT%H:%M:%SZ)
step "Enviando mensagem 1 via Gateway..."
MSG1=$(curl -s "${CURL_TLS[@]}" -X POST "$GATEWAY/api/channels/$CHANNEL/messages" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"text":"Mensagem antes da queda do lider"}')
echo "   Resposta: $MSG1"
sleep 2

step "Logs do outbox (somente o líder $LEADER deve ter publicado):"
docker compose logs --no-log-prefix --since "$before_send" "${NODES[@]}" 2>/dev/null | grep -E "\[Outbox " || true
pause

# ---------- 3. Derrubar o líder atual e acompanhar nova eleição ----------
title "3) QUEDA DO LÍDER ($LEADER) E NOVA ELEIÇÃO BULLY"
since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
step "Derrubando o container do líder atual: docker stop $LEADER"
docker stop "$LEADER" >/dev/null

step "Aguardando detecção por timeout de heartbeat e eleição de novo líder..."
NEW_LEADER=""
for _ in $(seq 1 30); do
    for c in "${NODES[@]}"; do
        [ "$c" = "$LEADER" ] && continue
        state=$(election_state "$c")
        if echo "$state" | grep -q '"isLeader":true'; then
            NEW_LEADER=$c
            break 2
        fi
    done
    sleep 0.5
done

[ -z "$NEW_LEADER" ] && { warn "Novo líder não foi eleito a tempo."; print_states; exit 1; }

echo -e "   Novo líder eleito: ${YELLOW}$NEW_LEADER${NC}"
print_states

step "Logs da eleição e transição de estado desde a queda:"
docker compose logs --no-log-prefix --since "$since" "${NODES[@]}" 2>/dev/null | grep -E "\[Bully |\[Outbox " || true
pause

# ---------- 4. Validar outbox contínuo sem duplicidade ----------
title "4) CONTINUIDADE DO OUTBOX SEM DUPLICIDADE"
after_failover=$(date -u +%Y-%m-%dT%H:%M:%SZ)
step "Enviando duas novas mensagens com $LEADER fora do ar..."
curl -s "${CURL_TLS[@]}" -o /dev/null -w '   Mensagem 2 -> HTTP %{http_code}\n' -X POST "$GATEWAY/api/channels/$CHANNEL/messages" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"text":"Mensagem 2 apos failover"}'
curl -s "${CURL_TLS[@]}" -o /dev/null -w '   Mensagem 3 -> HTTP %{http_code}\n' -X POST "$GATEWAY/api/channels/$CHANNEL/messages" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"text":"Mensagem 3 apos failover"}'

sleep 2
step "Logs do outbox após a eleição (apenas $NEW_LEADER publica):"
docker compose logs --no-log-prefix --since "$after_failover" "${NODES[@]}" 2>/dev/null | grep -E "\[Outbox " || true

step "Estado da tabela message_outbox para o canal de teste (1 publicação por mensagem, sem duplicidade):"
docker exec -e PGPASSWORD="$PG_PASS" postgres-primary psql -h 127.0.0.1 -U postgres -d communication \
    -c "SELECT o.id AS event_id, m.text, m.instance_id, m.lamport_timestamp, o.attempts, o.published_at IS NOT NULL AS published
        FROM message_outbox o
        JOIN messages m ON m.id = o.message_id
        WHERE m.channel_id = '$CHANNEL'
        ORDER BY m.created_at;"
pause

# ---------- 5. Retorno do nó de maior ID ----------
title "5) RETORNO DE $LEADER (RECLAMAÇÃO DE LIDERANÇA NO BULLY)"
rejoin_since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
step "Subindo $LEADER novamente: docker start $LEADER"
docker start "$LEADER" >/dev/null
wait_healthy "$LEADER" || exit 1
sleep 2

print_states
step "Logs de reeleição (nó de maior ID reassume e $NEW_LEADER pausa o outbox):"
docker compose logs --no-log-prefix --since "$rejoin_since" "${NODES[@]}" 2>/dev/null | grep -E "\[Bully |\[Outbox " || true

title "FIM DA DEMONSTRAÇÃO"
