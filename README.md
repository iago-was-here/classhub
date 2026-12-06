# ClassHub

Plataforma distribuída para comunicação acadêmica desenvolvida como projeto da disciplina de **Sistemas Distribuídos** do Instituto Federal do Sul de Minas Gerais (IFSULDEMINAS) – Campus Poços de Caldas.

O objetivo do projeto é oferecer um ambiente organizado para comunicação entre estudantes e docentes, permitindo a criação de canais por disciplina, troca de mensagens em tempo real, compartilhamento de imagens e materiais de apoio, criação de tópicos de discussão e publicação de avisos importantes.

A aplicação foi projetada utilizando uma **arquitetura baseada em microsserviços**, aplicando conceitos fundamentais de Sistemas Distribuídos como comunicação síncrona e assíncrona, mensageria, containerização, autenticação distribuída e escalabilidade.

## Principais funcionalidades

* Cadastro e autenticação de usuários
* Criação e gerenciamento de canais por disciplina
* Envio de mensagens em tempo real
* Compartilhamento de imagens e arquivos
* Criação de tópicos de discussão
* Publicação de avisos para os participantes do canal
* Notificações em tempo real via WebSocket

## Arquitetura

O sistema é composto pelos seguintes componentes:

* **Frontend** — Interface web da aplicação.
* **API Gateway** — Responsável pelo roteamento das requisições para os microsserviços.
* **Auth Service** — Gerenciamento de autenticação, cadastro e autorização utilizando JWT.
* **Message Service** — Gerenciamento de canais, tópicos e mensagens.
* **Notification Service** — Consome eventos publicados no RabbitMQ e envia notificações em tempo real aos clientes conectados.
* **RabbitMQ** — Broker de mensagens responsável pela comunicação assíncrona entre os serviços.
* **PostgreSQL** — Banco de dados relacional utilizado para persistência das informações.

## Tecnologias

* Node.js
* Express
* PostgreSQL
* RabbitMQ
* Docker
* Docker Compose
* JWT
* WebSocket
* REST API

## Canais e Mensagens

As rotas são disponibilizadas pelo Gateway em `http://localhost:8080` e exigem um JWT válido no cabeçalho `Authorization: Bearer <token>`.

* `POST /api/channels` — cria `{ "name": "...", "description": "..." }`; o criador já fica inscrito.
* `GET /api/channels` — lista canais disponíveis, contagem de membros e `isMember` para o usuário atual.
* `POST /api/channels/:channelId/subscriptions` — inscreve o usuário no canal.
* `DELETE /api/channels/:channelId/subscriptions` — remove a inscrição.
* `POST /api/channels/:channelId/messages` — envia `{ "text": "..." }`; requer inscrição no canal.
* `GET /api/channels/:channelId/messages?limit=50&before=<ISO-8601>` — consulta o histórico do canal; limite máximo de 100 por página.
* `GET /health` — verifica a disponibilidade do PostgreSQL no serviço.

O envio grava a mensagem e um evento na outbox em uma única transação. O evento inclui o `channelId`, é publicado na fila durável `notifications.message-created.v1` e entregue por WebSocket apenas aos membros inscritos e conectados. A conexão usa `ws://localhost:8083/ws?token=<jwt>`; clientes desconectados podem consultar o histórico ao retornar. Mensagens antigas são migradas para o canal `Geral`.

O frontend lista todos os canais, inscreve o usuário ao selecionar um canal disponível e cria canais pela mesma API.

Os testes do serviço podem ser executados sem Node.js instalado no host:

```sh
docker compose -f docker-compose-dev.yml run --rm --build --no-deps message-service npm test
```

## Notificações em Tempo Real

O serviço consome os eventos `message.created.v1` da fila `notifications.message-created.v1` e os transmite aos clientes conectados por WebSocket. A conexão fica disponível em `ws://localhost:8083/ws?token=<jwt>`; o token é validado pelo Auth Service e as origens permitidas são configuradas em `WS_ALLOWED_ORIGINS`. Como o modelo atual de mensagens não define canais ou destinatários, os eventos são transmitidos a todos os clientes autenticados conectados. Clientes desconectados podem consultar o histórico pela API de mensagens.

### Convenção de nomes para recursos de mensageria

Os nomes dos eventos seguem `<domínio>.<ação>.v<versão>`, por exemplo `message.created.v1`. Os nomes das filas RabbitMQ seguem `<consumidor>.<evento-em-kebab-case>.v<versão>`, por exemplo `notifications.message-created.v1`. Use o mesmo nome de evento e versão no produtor, no consumidor e nos clientes que interpretam o evento. Mudanças incompatíveis no contrato devem criar uma nova versão do evento e da fila, preservando a anterior enquanto houver consumidores que dependam dela.

Os testes também rodam no container, sem instalar dependências no host:

```sh
docker compose -f docker-compose-dev.yml run --rm --build --no-deps notification-service npm test
```

O teste de integração abaixo usa o RabbitMQ real para demonstrar distribuição entre consumidores concorrentes (`prefetch`), confirmação de mensagens (`ack`) e reentrega após desconexão do consumidor. Inicie o broker e execute o teste isoladamente:

```sh
docker compose -f docker-compose-dev.yml up -d rabbitmq
docker compose -f docker-compose-dev.yml run --rm --build --no-deps -e RABBITMQ_URL=amqp://guest:guest@rabbitmq:5672 notification-service npm run test:rabbit
```

## Tolerância a Falhas

O `docker-compose.yml` sobe a aplicação preparada para continuar funcionando quando um componente falha.

| Falha | Mecanismo | Onde |
|---|---|---|
| Uma instância do Message ou do Notification cai | Duas réplicas de cada serviço (`deploy.replicas: 2`) atrás de um balanceador nginx (`lb`), que desvia o tráfego para a réplica viva (`proxy_next_upstream`) | `docker-compose.yml`, `lb/nginx.conf` |
| Um processo trava ou encerra | `healthcheck` em `/health` e `restart: unless-stopped`; o container `autoheal` reinicia containers marcados como *unhealthy*, já que o Docker sozinho só reinicia containers que encerram | `docker-compose.yml` |
| Um consumidor morre no meio do processamento | A fila `notifications.message-created.v1` é durável e o ack só é enviado depois do processamento; o RabbitMQ reentrega mensagens sem ack a outra réplica | `services/notificaton-service/src/rabbit-consumer.js` |
| Um evento falha sempre (mensagem "envenenada") | O consumidor tenta 3 vezes, republicando com o cabeçalho `x-attempts`, e depois move o evento para a fila de mensagens mortas `notifications.message-created.v1.dlq` com o motivo em `x-dead-letter-reason`. Eventos com JSON inválido vão direto para a DLQ. Assim, um evento ruim não trava a fila principal | `services/notificaton-service/src/rabbit-consumer.js` |
| O banco primário cai | `scripts/db-failover.sh` detecta a queda, isola o primário antigo, promove a réplica (`pg_promote`) e move para ela o apelido de rede `db-primary`, usado por todos os serviços | `scripts/db-failover.sh` |

**Notificações com várias réplicas.** Cada cliente WebSocket fica conectado a uma única réplica, mas a fila de trabalho entrega cada evento a apenas uma delas. Por isso, a réplica que consome o evento o republica na exchange *fanout* `notifications.broadcast.v1`; cada réplica tem uma fila exclusiva ligada a ela e entrega o evento aos seus próprios clientes. O ack na fila de trabalho só acontece depois dessa publicação ser confirmada pelo broker. A entrega é "pelo menos uma vez", então cada réplica descarta `eventId` repetidos.

**Failover do banco.** O apelido `db-primary` funciona como um IP virtual: os serviços não precisam ser reconfigurados nem reiniciados, só abrem novas conexões. Antes de promover a réplica, o script desliga o reinício automático do primário antigo, evitando que ele volte como um segundo primário (*split-brain*). Reintegrar o primário antigo como réplica (com `pg_rewind`) fica fora do escopo; para voltar ao estado inicial, use `docker compose down -v && docker compose up -d`, que apaga os dados.

### Demonstração

Com a stack no ar (`docker compose up -d --build`), rode no Git Bash ou em um terminal Linux:

```sh
./demo-tolerancia-falhas.sh          # as 5 partes, pausando entre os passos
./demo-tolerancia-falhas.sh 3        # só uma parte
./demo-tolerancia-falhas.sh --auto   # sem pausas
```

1. **Réplicas e balanceamento:** mostra o estado dos healthchecks e requisições alternando entre `classhub-message-service-1` e `-2` (cabeçalho `X-Upstream-Instance`).
2. **Queda de instância:** mata o processo de uma réplica com `kill -9`. As requisições continuam com HTTP 200 e o Docker reinicia o container (`RestartCount` aumenta). Depois, para uma réplica com `docker stop` e mostra todo o tráfego indo para a outra.
3. **Reentrega do RabbitMQ:** reinicia o Notification com 10 s de atraso antes do ack (`NOTIFICATION_PROCESSING_DELAY_MS`), envia uma mensagem, mata a réplica que a recebeu e mostra a outra réplica recebendo o mesmo evento marcado como `(REENTREGA)`.
4. **Failover do banco:** inicia o monitor, para o `postgres-primary`, mostra a promoção da réplica e uma nova mensagem gravada nela. Essa parte deixa o banco no estado pós-failover, por isso o script a executa por último.
5. **DLQ:** envia uma mensagem com `#falha-simulada` (o consumidor está configurado para falhar nela, via `NOTIFICATION_FAIL_ON_TEXT`) e publica um evento com JSON inválido. Mostra as 3 tentativas, as duas mensagens paradas na DLQ e o motivo registrado em cada uma. Para esvaziar a DLQ: `docker exec rabbitmq rabbitmqctl purge_queue notifications.message-created.v1.dlq`.

## Consistência na Replicação

A replicação entre `postgres-primary` e `postgres-replica` é assíncrona: o primário confirma a escrita sem esperar a réplica. É o modelo de **consistência eventual**. A réplica converge em milissegundos, mas uma leitura feita nela logo após a escrita pode não ver o dado. Ainda assim, as escritas continuam rápidas e funcionam mesmo com a réplica fora do ar.

O script `./demo-consistencia.sh` compara esse modelo com a **consistência forte**:

1. Aplica um atraso artificial de 3 s na réplica (`recovery_min_apply_delay`) para tornar o efeito visível.
2. **Eventual:** escreve no primário, que confirma na hora. A leitura imediata na réplica não encontra o dado (*stale read*), e ele aparece cerca de 3 s depois.
3. **Forte:** ativa a replicação síncrona (`synchronous_standby_names = '*'`) e escreve com `synchronous_commit = remote_apply`. O COMMIT só retorna depois que a réplica aplica a escrita, cerca de 3 s depois, e a leitura imediata na réplica sempre encontra o dado.
4. Desfaz as duas configurações ao terminar, inclusive se for interrompido.

O custo da consistência forte é a latência de cada escrita e a disponibilidade: se a única réplica síncrona cair, as escritas param. Por isso o ClassHub usa a replicação assíncrona. O Auth Service lê o login na réplica, mas o cadastro já devolve o token, então o fluxo normal não depende de ler um dado recém-escrito.

## Eleição de Líder (Algoritmo Bully) e Outbox

As três instâncias do Message Service (`message-1`, `message-2`, `message-3`) possuem IDs numéricos distintos (`NODE_ID=1`, `2` e `3`) e executam eleição de líder pelo **algoritmo Bully**:

* O líder atual envia heartbeats periódicos (`ELECTION_HEARTBEAT_INTERVAL_MS=1000`).
* Se o líder parar de responder por `ELECTION_TIMEOUT_MS` (padrão `3000` ms), os seguidores iniciam eleição enviando `ELECTION` aos nós de ID maior; quando nenhum nó superior responde, o nó assume a liderança e anuncia `COORDINATOR`.
* Apenas a instância eleita como líder executa a publicação de eventos pendentes do `message_outbox` no RabbitMQ (com bloqueio transacional `pg_try_advisory_xact_lock` e `FOR UPDATE SKIP LOCKED` para evitar duplicidade em trocas de liderança). Nós seguidores permanecem com a publicação do outbox pausada.

### Como rodar e testar a queda do líder

Suba a stack e execute o script de demonstração:

```sh
docker compose up -d --build
./demo-eleicao-lider.sh          # passo a passo com pausas
./demo-eleicao-lider.sh --auto   # execução contínua
```

Para testar manualmente a queda do líder e acompanhar os logs em tempo real:

```sh
# 1. Acompanhar logs de eleição e outbox das 3 instâncias
docker compose logs -f message-1 message-2 message-3

# 2. Em outro terminal, consultar o estado atual de eleição (ex.: message-3 é o líder inicial)
docker exec message-3 node -e "fetch('http://127.0.0.1:8082/internal/election').then(r=>r.text()).then(console.log)"

# 3. Derrubar o líder atual e observar message-2 assumir em poucos segundos
docker stop message-3

# 4. Religar message-3 e observar a reeleição devolvendo a liderança ao nó de maior ID
docker start message-3
```

## Monitoramento

O serviço `dozzle` é um painel web leve, com cerca de 15 MB de memória, que mostra os logs de cada container e o uso de CPU e memória em tempo real. O Docker socket é montado como somente leitura.

* **Localmente:** http://localhost:9999/monitor (escuta só em `127.0.0.1`).
* **No servidor:** https://classhub.duckdns.org/monitor, servido pelo Caddy com autenticação básica. O usuário e o hash da senha ficam no `.env` (`MONITOR_USER`, `MONITOR_PASSWORD_HASH`, gerado com `caddy hash-password`). A senha em texto fica só no servidor, em `~/classhub/monitor-password.txt`.

O estado dos healthchecks aparece em `docker compose ps`, e as filas (incluindo a DLQ) no painel do RabbitMQ. Na AWS, o próprio EC2 envia ao CloudWatch, sem custo, as métricas básicas da instância (CPU, rede e disco), visíveis na aba *Monitoramento* da instância no console.

## Deploy na AWS EC2

A aplicação roda em uma instância EC2 com Amazon Linux 2023, usando o mesmo `docker-compose.yml`.

1. No security group, libere as portas 3000 (frontend), 8080 (gateway) e 8083 (WebSocket). Libere a porta 22 apenas para o seu IP.
2. Na instância, instale o Docker com os plugins Compose e Buildx. Em instâncias de 1 GB, crie um swap de 2 GB, porque a stack tem 12 containers.
3. Copie o projeto sem `node_modules` e crie um `.env` com `WS_ALLOWED_ORIGINS=http://<IP-PUBLICO>:3000`.
4. Rode `COMPOSE_PARALLEL_LIMIT=1 docker compose up -d --build`. Os builds sequenciais economizam memória.

O frontend monta as URLs do gateway e do WebSocket a partir do host da página (`frontend/js/config.js`). Por isso, o mesmo código funciona em `localhost` e no IP público.

### HTTPS com domínio gratuito

A aplicação está em **https://classhub.duckdns.org**. O subdomínio gratuito vem do DuckDNS e aponta para o IP da instância. O serviço `caddy` (perfil `https` do compose, configurado em `proxy/Caddyfile`) obtém e renova sozinho um certificado do Let's Encrypt e redireciona HTTP para HTTPS. Ele também roteia `/api/*` para o gateway, `/ws` para o balanceador do Notification (WSS) e o resto para o frontend. No servidor, o `.env` contém:

```sh
DOMAIN=classhub.duckdns.org
WS_ALLOWED_ORIGINS=https://classhub.duckdns.org
COMPOSE_PROFILES=https
```

Localmente o perfil não é ativado e nada muda.

## Conceitos de Sistemas Distribuídos Aplicados

* Arquitetura de Microsserviços
* Comunicação síncrona utilizando REST
* Comunicação assíncrona utilizando RabbitMQ
* Containerização com Docker
* API Gateway
* Identificadores Globais (UUID)
* Autenticação Stateless com JWT
* Tolerância a falhas: réplicas com balanceamento de carga, healthchecks, reinício automático, reentrega de mensagens, fila de mensagens mortas (DLQ) e failover do banco
* Consistência eventual x forte na replicação do banco
* Monitoramento dos containers
* Escalabilidade horizontal dos serviços

## Estrutura do Projeto

```text
.
├── frontend/
├── gateway/
├── services/
│   ├── auth-service/
│   ├── message-service/
│   └── notification-service/
├── database/
├── lb/                  # balanceador nginx
├── scripts/             # db-failover.sh
├── docker-compose-dev.yml
└── README.md
```

## Objetivo Acadêmico

Este projeto tem como finalidade aplicar, de forma prática, os conceitos estudados na disciplina de Sistemas Distribuídos, explorando a construção de uma aplicação distribuída baseada em microsserviços, comunicação por APIs REST, mensageria assíncrona, persistência de dados e notificações em tempo real.

## Equipe

* Caio Henrique Madalena
* Iago Ananias Silva
* João Gabriel Souza

**Instituto Federal do Sul de Minas Gerais – Campus Poços de Caldas**

Disciplina: **Sistemas Distribuídos**
