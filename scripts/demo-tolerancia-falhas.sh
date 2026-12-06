#!/bin/bash
# Demonstração de tolerância a falhas do ClassHub.
#
#   1. Réplicas + balanceamento de carga
#   2. Queda de uma instância: o tráfego continua e o container é reiniciado
#   3. RabbitMQ reentrega uma mensagem quando o consumidor morre antes do ack
#   4. Failover do banco: a réplica é promovida quando o primário cai
#   5. DLQ: eventos que falham repetidamente vão para a fila de mensagens mortas
#
# Pré-requisito: docker compose up -d --build (stack saudável).
# Uso: ./demo-tolerancia-falhas.sh [--auto] [parte...]   ex.: ./demo-tolerancia-falhas.sh 3
#      --auto não pausa entre os passos.

export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."

GREEN='\033[0;32m'; CYAN='\033[0;36m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
# O gateway (porta 8080) não é mais exposto: tudo passa pelo Caddy em https://$DOMAIN.
# DOMAIN e ADMIN_SECRET vêm do ambiente ou do .env (lido sem "source", pois hashes bcrypt contêm '$').
env_from_file() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r"'"'"; }
PG_PASS=${POSTGRES_PASSWORD:-$(env_from_file POSTGRES_PASSWORD)}; PG_PASS=${PG_PASS:-postgres}
RABBIT_USER=${RABBITMQ_USER:-$(env_from_file RABBITMQ_USER)}; RABBIT_USER=${RABBIT_USER:-guest}
RABBIT_PASS=${RABBITMQ_PASSWORD:-$(env_from_file RABBITMQ_PASSWORD)}; RABBIT_PASS=${RABBIT_PASS:-guest}
DOMAIN=${DOMAIN:-$(env_from_file DOMAIN)}; DOMAIN=${DOMAIN:-localhost}
ADMIN_SECRET=${ADMIN_SECRET:-$(env_from_file ADMIN_SECRET)}
GATEWAY=${GATEWAY:-https://$DOMAIN}
CURL_TLS=(); [ "$DOMAIN" = "localhost" ] && CURL_TLS=(-k)   # certificado autoassinado do Caddy em localhost
AUTO=0
PARTS=()
for arg in "$@"; do
    if [ "$arg" = "--auto" ]; then AUTO=1; else PARTS+=("$arg"); fi
done
[ ${#PARTS[@]} -eq 0 ] && PARTS=(1 2 3 5 4)   # a parte 4 (failover) roda por último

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

# Nome do container a partir do IP (o balanceador informa o IP da réplica).
name_of_ip() {
    for c in $(docker ps --format '{{.Names}}'); do
        ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$c")
        [ "$ip" = "$1" ] && { echo "$c"; return; }
    done
    echo "$1"
}

wait_healthy() {
    local service=$1 expected=$2   # $1 pode ter vários serviços, ex.: "message-1 message-2 message-3"
    for _ in $(seq 1 60); do
        healthy=$(docker compose ps $service --format '{{.Status}}' 2>/dev/null | grep -c '(healthy)')
        [ "$healthy" -ge "$expected" ] && return 0
        sleep 2
    done
    warn "Timeout esperando $service ficar saudável"; return 1
}

# ---------- Preparação: usuário, token e canal ----------
setup() {
    local suffix=$RANDOM$RANDOM
    local body="{\"name\":\"Demo FT\",\"username\":\"ft$suffix\",\"email\":\"ft$suffix@classhub.local\",\"password\":\"senha12345\"}"
    TOKEN=$(curl -s "${CURL_TLS[@]}" -X POST "$GATEWAY/api/auth/create_user" -H 'Content-Type: application/json' -d "$body" \
        | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
    [ -z "$TOKEN" ] && { warn "Falha ao criar usuário. A stack está no ar?"; exit 1; }
    promote_to_professor "ft$suffix" "senha12345"
    CHANNEL=$(curl -s "${CURL_TLS[@]}" -X POST "$GATEWAY/api/channels" -H "Authorization: Bearer $TOKEN" \
        -H 'Content-Type: application/json' -d '{"name":"Demo tolerância a falhas","description":"demo"}' \
        | sed -n 's/.*"channel":{"id":"\([^"]*\)".*/\1/p')
    echo "Usuário ft$suffix criado; canal $CHANNEL"
}

send_message() {
    curl -s "${CURL_TLS[@]}" -o /dev/null -w '%{http_code}' -X POST "$GATEWAY/api/channels/$CHANNEL/messages" \
        -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "{\"text\":\"$1\"}"
}

request_channels() {
    curl -s "${CURL_TLS[@]}" -o /dev/null -D - "$GATEWAY/api/channels" -H "Authorization: Bearer $TOKEN" \
        | tr -d '\r' | awk '/^HTTP/{s=$2} tolower($1)=="x-upstream-instance:"{u=$NF} END{print s" "u}'
}

# ---------- Parte 1 ----------
part1() {
    title "PARTE 1: RÉPLICAS, HEALTHCHECK E BALANCEAMENTO"
    step "Containers e estado do healthcheck:"
    docker compose ps --format 'table {{.Name}}\t{{.Status}}' message-1 message-2 message-3 notification-service lb autoheal
    pause
    step "6 requisições ao Gateway. O nginx (lb) alterna entre as 3 instâncias do Message Service:"
    for i in $(seq 1 6); do
        read -r status ip <<<"$(request_channels)"
        echo "   requisição $i -> HTTP $status atendida por $(name_of_ip "${ip%%:*}")"
    done
    pause
}

# ---------- Parte 2 ----------
part2() {
    title "PARTE 2: QUEDA DE UMA INSTÂNCIA (CRASH)"
    local victim=message-1
    local before
    before=$(docker inspect -f '{{.RestartCount}}' $victim)
    step "Derrubando o processo Node de $victim (kill -9, simula um crash)..."
    pause
    docker exec $victim pkill -9 node
    step "Requisições continuam funcionando durante a queda (o lb desvia para as outras instâncias):"
    for i in $(seq 1 6); do
        read -r status ip <<<"$(request_channels)"
        echo "   requisição $i -> HTTP $status atendida por $(name_of_ip "${ip%%:*}")"
        sleep 0.5
    done
    step "A política restart: unless-stopped reinicia o container sozinho:"
    wait_healthy "message-1 message-2 message-3" 3
    echo "   RestartCount de $victim: $before -> $(docker inspect -f '{{.RestartCount}}' $victim)"
    docker compose ps --format 'table {{.Name}}\t{{.Status}}' message-1 message-2 message-3
    pause
    step "Agora uma réplica fica fora do ar por mais tempo (docker stop message-2):"
    sleep 5   # deixa o lb voltar a considerar a réplica reiniciada como disponível
    docker stop message-2 >/dev/null
    for i in $(seq 1 4); do
        read -r status ip <<<"$(request_channels)"
        echo "   requisição $i -> HTTP $status atendida por $(name_of_ip "${ip%%:*}")"
    done
    echo "   Todo o tráfego vai para as instâncias vivas. Religando message-2..."
    docker start message-2 >/dev/null
    wait_healthy "message-1 message-2 message-3" 3
    pause
}

# ---------- Parte 3 ----------
part3() {
    title "PARTE 3: REENTREGA DO RABBITMQ QUANDO O CONSUMIDOR MORRE"
    step "Reiniciando o Notification Service com 10 s de processamento antes do ack (só para a demo)..."
    NOTIFICATION_PROCESSING_DELAY_MS=10000 docker compose up -d --no-deps notification-service 2>/dev/null
    wait_healthy notification-service 2
    sleep 3
    local since
    since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    step "Enviando uma mensagem (o Message Service publica o evento na fila durável)..."
    echo "   POST -> HTTP $(send_message "Mensagem que sobrevive a queda do consumidor")"

    local victim=""
    for _ in $(seq 1 20); do
        for c in classhub-notification-service-1 classhub-notification-service-2; do
            docker logs --since "$since" "$c" 2>&1 | grep -q "Processando" && victim=$c
        done
        [ -n "$victim" ] && break
        sleep 1
    done
    [ -z "$victim" ] && { warn "Nenhum consumidor recebeu o evento"; return 1; }
    docker logs --since "$since" "$victim" 2>&1 | grep "Notification"
    local survivor=classhub-notification-service-1
    [ "$victim" = "$survivor" ] && survivor=classhub-notification-service-2

    step "$victim recebeu o evento mas ainda NÃO confirmou (ack). Matando o container agora..."
    pause
    docker kill "$victim" >/dev/null
    echo "   $victim morto (SIGKILL)."
    step "O RabbitMQ devolve a mensagem não confirmada à fila e entrega a $survivor:"
    for _ in $(seq 1 30); do
        docker logs --since "$since" "$survivor" 2>&1 | grep -q "REENTREGA" && \
        docker logs --since "$since" "$survivor" 2>&1 | grep -q "confirmado" && break
        sleep 1
    done
    docker logs --since "$since" "$survivor" 2>&1 | grep "Notification"
    pause

    step "Restaurando o Notification Service sem atraso..."
    docker compose up -d --no-deps notification-service 2>/dev/null
    wait_healthy notification-service 2
}

# ---------- Parte 4 ----------
part4() {
    title "PARTE 4: FAILOVER DO BANCO (PROMOÇÃO DA RÉPLICA)"
    step "Papéis atuais (pg_is_in_recovery: f = primário, t = réplica somente leitura):"
    for c in postgres-primary postgres-replica; do
        echo "   $c: $(docker exec -e PGPASSWORD="$PG_PASS" $c psql -h 127.0.0.1 -U postgres -d communication -tAc 'SELECT pg_is_in_recovery();')"
    done
    pause
    step "Iniciando o monitor de failover em segundo plano..."
    scripts/db-failover.sh &
    local monitor=$!
    sleep 3
    step "Derrubando o primário (docker stop postgres-primary)..."
    pause
    docker stop postgres-primary >/dev/null
    echo -n "   Envio de mensagem com o primário fora do ar: HTTP "; send_message "durante a falha"; echo
    wait $monitor
    sleep 2
    step "Enviando mensagem depois do failover (vai para o novo primário):"
    local status
    for _ in $(seq 1 10); do
        status=$(send_message "Mensagem gravada no novo primario")
        [ "$status" = "201" ] && break
        sleep 2
    done
    echo "   POST -> HTTP $status"
    step "A mensagem está na antiga réplica, agora primário:"
    docker exec -e PGPASSWORD="$PG_PASS" postgres-replica psql -h 127.0.0.1 -U postgres -d communication \
        -c "SELECT text, created_at FROM messages ORDER BY created_at DESC LIMIT 3;"
    echo -e "${YELLOW}Para voltar ao estado inicial (apaga os dados): docker compose down -v && docker compose up -d${NC}"
}

# ---------- Parte 5 ----------
RABBIT_API=${RABBIT_API:-http://localhost:15672/api}
part5() {
    title "PARTE 5: FILA DE MENSAGENS MORTAS (DLQ)"
    docker compose up -d --no-deps notification-service 2>/dev/null
    wait_healthy notification-service 2
    local since
    since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    step "Enviando uma mensagem que sempre falha no consumidor (texto com #falha-simulada)..."
    echo "   POST -> HTTP $(send_message "Mensagem envenenada #falha-simulada")"
    step "O Notification tenta 3 vezes, com intervalo, e então desiste:"
    for _ in $(seq 1 30); do
        docker compose logs --since "$since" notification-service 2>/dev/null | grep -q "DLQ" && break
        sleep 1
    done
    docker compose logs --no-log-prefix --since "$since" notification-service 2>/dev/null | grep -E "tentativa|DLQ"
    pause
    step "Publicando direto na fila um evento com JSON inválido (pela API do RabbitMQ)..."
    curl -s -u "$RABBIT_USER:$RABBIT_PASS" -H 'Content-Type: application/json' -X POST "$RABBIT_API/exchanges/%2F/amq.default/publish" \
        -d '{"properties":{},"routing_key":"notifications.message-created.v1","payload":"{isto nao e json","payload_encoding":"string"}' >/dev/null
    sleep 2
    docker compose logs --no-log-prefix --since "$since" notification-service 2>/dev/null | grep "JSON inválido"
    step "As duas mensagens estão paradas na DLQ, sem travar a fila principal:"
    docker exec rabbitmq rabbitmqctl list_queues -q name messages | grep -E "^name|notifications\.message-created"
    step "Motivo registrado em cada mensagem da DLQ (cabeçalho x-dead-letter-reason):"
    curl -s -u "$RABBIT_USER:$RABBIT_PASS" -H 'Content-Type: application/json' -X POST \
        "$RABBIT_API/queues/%2F/notifications.message-created.v1.dlq/get" \
        -d '{"count":10,"ackmode":"ack_requeue_true","encoding":"auto"}' \
        | grep -o '"x-dead-letter-reason":"[^"]*"' | sed 's/^/   /'
    echo -e "${YELLOW}A DLQ também aparece no painel do RabbitMQ: http://localhost:15672 (usuário e senha de RABBITMQ_USER/RABBITMQ_PASSWORD no .env)${NC}"
    pause
}

setup
for p in "${PARTS[@]}"; do "part$p"; done
title "FIM DA DEMONSTRAÇÃO"
