---
title: "ClassHub — Relatório Técnico Final"
subtitle: "Trabalho Prático de Sistemas Distribuídos — Entrega Final (14/12/2026)"
author: "Caio Henrique Madalena · Iago Ananias Silva · João Gabriel Souza"
date: "IFSULDEMINAS — Campus Poços de Caldas"
lang: pt-BR
toc-title: "Sumário"
---

# 1. Visão geral

O **ClassHub** é uma plataforma distribuída de comunicação acadêmica. Professores criam canais por disciplina, alunos entram nesses canais com um código de convite, e todos trocam mensagens, avisos e arquivos em tempo real. O sistema roda em uma instância **AWS EC2** e está publicado em **https://classhub.duckdns.org**.

O sistema foi construído como um conjunto de microsserviços que se comunicam por REST, WebSocket e RabbitMQ, com banco PostgreSQL replicado. O objetivo foi tornar visível na implementação cada conceito da disciplina: arquitetura, processos, comunicação, coordenação, nomeação, consistência e replicação, tolerância a falhas e segurança.

**Funcionalidades entregues**

* Cadastro, login, recuperação de senha e papéis (aluno, professor e admin).
* Painel administrativo para listar usuários e alterar papéis (um admin não pode remover o próprio papel de admin).
* Canais por disciplina, criados por professores e admins, com código de convite (UUID) que pode ser regenerado.
* Mensagens em tempo real por WebSocket, entregues apenas aos membros do canal.
* Avisos (mensagens do tipo `announcement`), exclusivos de professores e admins, destacados no chat.
* Envio e download de anexos de até 5 MB (PDF, imagens, documentos do Office, ZIP etc.).
* Histórico paginado de mensagens lido na réplica do banco.

## 1.1 Equipe e responsabilidades

| Integrante | Responsabilidades principais |
|---|---|
| **Iago Ananias Silva** | Message Service (canais, mensagens, Lamport, eleição Bully, outbox), API Gateway, tolerância a falhas, deploy na AWS e documentação |
| **Caio Henrique Madalena** | Frontend (login, cadastro, chat, painel admin) e replicação do PostgreSQL (primário/réplica, demos de consistência) |
| **João Gabriel Souza** | Auth Service (JWT, bcrypt, RBAC, recuperação de senha) e Notification Service (consumo do RabbitMQ, broadcast e WebSocket) |

# 2. Arquitetura do sistema

![Diagrama de arquitetura do ClassHub](arquitetura-classhub.png)

## 2.1 Estilo arquitetural: microsserviços com API Gateway

Escolhemos **microsserviços** com um **API Gateway** como ponto único de entrada, comunicação síncrona (REST) para operações em que o cliente precisa da resposta e comunicação assíncrona orientada a eventos (RabbitMQ) para as notificações. Os motivos foram:

* **Escalar e replicar só o que precisa.** O Message Service roda com 3 instâncias e o Notification com 2, enquanto o Auth roda com 1. Num monólito seria preciso replicar tudo junto.
* **Isolamento de falhas.** Se o Notification cair, o envio de mensagens continua: os eventos ficam na outbox e na fila durável até ele voltar.
* **Comunicação adequada a cada caso.** REST onde há resposta imediata (login, envio, histórico) e mensageria onde não há (notificações).
* **Divisão do trabalho.** Cada integrante desenvolveu e testou um serviço com contrato próprio (API REST ou evento versionado).

O custo é a complexidade operacional: mais containers, consistência eventual entre serviços, necessidade de outbox, healthchecks e monitoramento. Para um sistema deste porte um monólito seria mais simples, mas não exercitaria os conceitos da disciplina.

## 2.2 Componentes

| Componente | Instâncias | Papel |
|---|---|---|
| **Caddy** | 1 | Proxy reverso de borda e único ponto exposto (80/443). Obtém e renova o certificado Let's Encrypt, redireciona HTTP para HTTPS e roteia `/api/*` e `/ws` para o Gateway, `/monitor` para o Dozzle e o resto para o Frontend. |
| **Frontend** | 1 | Páginas HTML/JS servidas por Express (login, cadastro, recuperação, chat e admin). Monta as URLs da API a partir do host da página. |
| **API Gateway** | 1 | Express + `http-proxy-middleware`. Valida o JWT nas rotas protegidas, remove cabeçalhos de identidade forjados (`x-user-*`), emite tickets de uso único para o WebSocket e valida a origem do handshake. |
| **Auth Service** | 1 | Cadastro, login, emissão e validação de JWT (HS256), hash bcrypt, RBAC, listagem de usuários e troca de papéis, recuperação de senha. |
| **LB (nginx)** | 1 | Balanceador entre as réplicas do Message (porta 8082) e do Notification (porta 8083, com WebSocket). Desvia o tráfego de réplicas fora do ar. |
| **Message Service** | 3 (`message-1..3`) | Canais, convites, inscrições, mensagens, avisos e anexos. Relógio de Lamport, eleição Bully e publicação da outbox pelo líder. |
| **Notification Service** | 2 réplicas | Consome eventos da fila, republica no fanout e entrega por WebSocket aos membros conectados do canal. |
| **RabbitMQ** | 1 | Fila durável `notifications.message-created.v1`, DLQ e exchange fanout `notifications.broadcast.v1`. |
| **PostgreSQL** | primário + réplica | Replicação por streaming. O primário recebe as escritas pelo apelido `db-primary`; a réplica atende a leitura do histórico. |
| **Dozzle / autoheal** | 1 cada | Monitoramento de logs e recursos; reinício de containers *unhealthy*. |

## 2.3 Fluxo principal: envio de uma mensagem

1. O navegador envia `POST /api/channels/:id/messages` por HTTPS ao Caddy, que repassa ao Gateway.
2. O Gateway valida o JWT e encaminha ao `lb`, que escolhe uma instância do Message Service.
3. A instância valida o token no Auth Service, confere no primário se o usuário é membro do canal, incrementa o relógio de Lamport e grava, **na mesma transação**, a mensagem e um evento na tabela `message_outbox`.
4. A instância propaga o timestamp de Lamport às outras instâncias (`POST /internal/messages`).
5. O **líder** eleito pelo algoritmo Bully lê a outbox com `pg_try_advisory_xact_lock` e `FOR UPDATE SKIP LOCKED` e publica o evento `message.created.v1` na fila durável, com confirmação do broker.
6. Uma das réplicas do Notification consome o evento e o republica na exchange fanout; o ack só é enviado depois da confirmação dessa publicação.
7. Todas as réplicas do Notification recebem o broadcast, descartam `eventId` repetidos e entregam a mensagem por WebSocket apenas aos clientes conectados que são membros do canal.

## 2.4 Fluxo do WebSocket

O navegador não envia o cabeçalho `Authorization` no handshake WebSocket. Por isso o cliente troca o JWT por um **ticket de uso único** (`POST /api/ws/ticket`, validade de 30 s) e conecta em `wss://<host>/ws?ticket=<ticket>`. O Gateway valida a origem (`WS_ALLOWED_ORIGINS`), consome o ticket, injeta o JWT e repassa a conexão ao `lb:8083`. O Notification valida o JWT no Auth Service antes de aceitar a conexão.

# 3. Tecnologias utilizadas (quadro de seleção)

| Requisito | Tecnologias escolhidas |
|---|---|
| Arquitetura / Middleware | Microsserviços, API Gateway (Express + http-proxy-middleware), Nginx (balanceador), Caddy (proxy reverso), REST, RabbitMQ |
| Processos e Virtualização | Docker, Docker Compose, AWS EC2, Node.js (event loop assíncrono, threadpool libuv), múltiplas instâncias e consumidores concorrentes |
| Comunicação | REST (HTTP/JSON), WebSocket (`ws`), RabbitMQ (AMQP, fila durável, exchange fanout, DLQ) |
| Coordenação | Relógio lógico de Lamport, algoritmo de eleição Bully, exclusão mútua com `pg_try_advisory_xact_lock` + `FOR UPDATE SKIP LOCKED` |
| Nomeação | UUID, convenção versionada de nomes de eventos e filas, DNS interno do Docker, apelido de rede `db-primary`, DuckDNS |
| Consistência e Replicação | PostgreSQL Streaming Replication (primário/réplica), consistência eventual (assíncrona) e forte (`synchronous_commit = remote_apply`) |
| Tolerância a Falhas | Healthchecks, `restart`, autoheal, réplicas atrás do nginx com `proxy_next_upstream`, ack manual + reentrega, retry + DLQ, failover do banco (`pg_promote`), timeouts |
| Segurança | TLS (Let's Encrypt via Caddy), JWT HS256, bcrypt, RBAC, ticket WebSocket de uso único, segredos no `.env`, Basic Auth no monitoramento, security group da AWS |
| Monitoramento | Dozzle (logs e CPU/memória por container), painel do RabbitMQ, `docker compose ps`, AWS CloudWatch (métricas básicas do EC2) |
| Testes | `node:test` (executor nativo do Node.js 22), testes de integração com RabbitMQ real, scripts de demonstração em Bash |

# 4. Implementação de cada requisito

## 4.1 Arquitetura

* **Estilo arquitetural:** microsserviços com API Gateway, justificado na seção 2.1.
* **Middleware de comunicação:** o API Gateway (`gateway/`) centraliza autenticação e roteamento; o nginx (`lb/nginx.conf`) distribui as requisições entre as réplicas; o RabbitMQ é o middleware orientado a mensagens entre o Message e o Notification; o Caddy (`proxy/Caddyfile`) faz a terminação TLS.
* Todos os serviços foram refatorados em camadas (`http/`, `services/`, `repositories/`, `domain/`, `infra/`), com injeção de dependências no `bootstrap.js` para facilitar testes.

## 4.2 Processos e virtualização

* **Containers:** 15 containers definidos em `docker-compose.yml` (frontend, gateway, auth, 3 × message, 2 × notification, lb, caddy, dozzle, autoheal, postgres-primary, postgres-replica, rabbitmq), rodando em uma instância **AWS EC2** com Amazon Linux 2023.
* **Concorrência:**
  * Três processos do Message Service atendem requisições em paralelo atrás do balanceador e disputam a publicação da outbox, coordenados por eleição e por exclusão mútua no banco.
  * Duas réplicas do Notification são **consumidores concorrentes** da mesma fila (`prefetch(100)`, ack manual): o RabbitMQ distribui os eventos entre elas.
  * Dentro de cada processo, o Node.js atende muitas requisições simultâneas pelo event loop assíncrono; o hash bcrypt, o DNS e o I/O de arquivos rodam no threadpool do libuv (`UV_THREADPOOL_SIZE=16` no Message Service).
  * A propagação do relógio de Lamport chama todos os pares em paralelo (`Promise.allSettled`).

## 4.3 Comunicação

* **RPC (REST):** API pública (`/api/auth/*`, `/api/channels/*`, `/api/messages`) e chamadas internas entre serviços (validação de JWT em `/api/auth/validate`, rotas `/internal/*` entre as instâncias do Message Service).
* **Comunicação orientada a mensagens:** o evento `message.created.v1` é publicado na fila durável `notifications.message-created.v1` com mensagens persistentes e confirmação do broker (*publisher confirms*). O padrão **Transactional Outbox** garante que nenhum evento se perca entre o banco e a fila.
* **Broadcast:** a réplica do Notification que consome o evento o republica na exchange **fanout** `notifications.broadcast.v1`; cada réplica tem uma fila exclusiva ligada a ela e entrega o evento aos seus próprios clientes WebSocket. O Message Service também faz um multicast HTTP do timestamp de Lamport para todas as outras instâncias.
* **WebSocket:** entrega em tempo real das mensagens ao navegador, filtrada por membros do canal.

## 4.4 Coordenação

* **Relógio lógico de Lamport** (`services/message-service/src/distributed/lamport-clock.js`): cada instância incrementa o relógio ao enviar uma mensagem (`tick`) e, ao receber de um par, aplica `local = max(local, recebido) + 1`. O timestamp é gravado na mensagem (migração `003_lamport_clock.sql`), vai no evento e nos cabeçalhos AMQP (`x-lamport-timestamp`) e aparece nos logs.
* **Eleição de líder — algoritmo Bully** (`bully-election.js`): cada instância tem um `NODE_ID` (1, 2, 3). O líder envia heartbeats a cada 1 s; se um seguidor ficar 3 s sem heartbeat, envia `ELECTION` aos nós de ID maior. Se nenhum responder, assume a liderança e anuncia `COORDINATOR`. Quando o nó de maior ID volta, ele retoma a liderança.
* **Exclusão mútua:** apenas o líder publica a outbox, e ainda assim cada lote é protegido por `pg_try_advisory_xact_lock` e `FOR UPDATE SKIP LOCKED`. Assim, mesmo numa janela de troca de liderança em que dois nós se achem líderes, um evento nunca é publicado em duplicidade.

## 4.5 Nomeação

* **Identificadores de entidades (nomes puros):** usuários, canais, mensagens, anexos, eventos e códigos de convite recebem **UUID** (`gen_random_uuid()` ou `crypto.randomUUID()`). Como podem ser gerados em qualquer nó sem coordenação, servem também para descartar entregas duplicadas (`eventId`).
* **Nomes estruturados de eventos e filas:** eventos seguem `<domínio>.<ação>.v<versão>` (ex.: `message.created.v1`) e filas seguem `<consumidor>.<evento>.v<versão>` (ex.: `notifications.message-created.v1` e a DLQ `…v1.dlq`). Mudanças incompatíveis geram uma nova versão.
* **Resolução de nomes de serviços:** os serviços se encontram pelo nome do container, resolvido pelo DNS interno do Docker (`127.0.0.11`). O nome `notification-service` resolve para todas as réplicas, e o nginx refaz a resolução a cada 5 s.
* **Nome lógico do banco primário:** as aplicações apontam para o apelido `db-primary`, e não para um container específico. No failover, o apelido é movido para a réplica promovida, funcionando como um IP virtual.
* **Nome externo:** o domínio `classhub.duckdns.org` (DuckDNS) aponta para o IP público da instância EC2.

## 4.6 Consistência e replicação

* **Replicação de dados:** `postgres-primary` e `postgres-replica` usam replicação por streaming (imagem Bitnami, modos `master`/`slave`). Anexos ficam no próprio PostgreSQL (`bytea`), então também são replicados e sobrevivem ao failover.
* **Modelo adotado:** replicação **assíncrona**, ou seja, **consistência eventual**: o primário confirma a escrita sem esperar a réplica.
* **Uso real da réplica:** o histórico de mensagens (`GET /api/channels/:id/messages`) é lido na réplica por um pool separado (`DB_READ_HOST`). Leituras que exigem dado atualizado ficam no primário: a verificação de inscrição no canal e o login (*read-your-writes*). Se a réplica falhar, a consulta é repetida no primário.
* **Teste de diferentes modelos** (`scripts/demo-consistencia.sh`): o script aplica um atraso de 3 s na réplica (`recovery_min_apply_delay`) e compara:
  * **Eventual:** escrita confirmada na hora; a leitura imediata na réplica não encontra o dado (*stale read*), que aparece cerca de 3 s depois.
  * **Forte:** com `synchronous_standby_names = '*'` e `synchronous_commit = remote_apply`, o COMMIT só retorna depois que a réplica aplica a escrita, e a leitura imediata sempre encontra o dado.
  * O script desfaz as configurações ao terminar. O custo da consistência forte (latência e indisponibilidade de escrita se a réplica cair) justifica a escolha pela assíncrona.
* `scripts/demo-replica.sh` mostra um usuário cadastrado pelo site aparecendo na réplica.

## 4.7 Tolerância a falhas

| Falha | Detecção | Recuperação |
|---|---|---|
| Instância do Message ou do Notification cai | nginx detecta erro/timeout (`max_fails=1`) | `proxy_next_upstream` envia a requisição a outra réplica; o Docker reinicia o container |
| Processo trava sem encerrar | `healthcheck` em `/health` (Gateway, Auth, Message, Notification) | container `autoheal` reinicia o que ficar *unhealthy* |
| Líder do Message Service cai | ausência de heartbeat por 3 s | nova eleição Bully; o novo líder assume a outbox |
| Consumidor morre durante o processamento | conexão AMQP encerrada sem ack | RabbitMQ reentrega o evento à outra réplica; duplicatas são descartadas por `eventId` |
| Evento que sempre falha (mensagem envenenada) | contador `x-attempts` | após 3 tentativas vai para a DLQ com `x-dead-letter-reason` |
| Banco primário cai | `scripts/db-failover.sh` testa `pg_isready` a cada 2 s | após 3 falhas: isola o primário antigo (evita *split-brain*), promove a réplica (`pg_promote`) e move o apelido `db-primary` |
| Réplica de leitura indisponível | erro na consulta | o Message Service repete a leitura no primário |
| Serviço dependente indisponível | timeouts (`AbortSignal.timeout`) | Gateway responde 503; reconexão automática ao RabbitMQ com espera |

As demonstrações estão em `scripts/demo-tolerancia-falhas.sh` (5 partes: balanceamento, queda de instância com `kill -9`, reentrega do RabbitMQ, failover do banco e DLQ) e `scripts/demo-eleicao-lider.sh` (queda e volta do líder).

## 4.8 Segurança

* **Criptografia das comunicações:** todo o tráfego externo usa HTTPS e WSS com certificado Let's Encrypt emitido e renovado automaticamente pelo Caddy; HTTP é redirecionado para HTTPS. Apenas as portas 80 e 443 ficam abertas no security group (22 só para o IP do administrador); os demais serviços ficam na rede interna do Docker ou ligados a `127.0.0.1`.
* **Autenticação:** JWT HS256 assinado com `JWT_SECRET`, validado no Gateway e no Auth Service. Senhas com **bcrypt** (12 rodadas), com migração transparente de hashes scrypt antigos. Recuperação de senha por token temporário cujo hash é guardado no banco.
* **Autorização (RBAC):** papéis `aluno`, `professor` e `admin`. Só professores e admins criam canais e publicam avisos; só o criador ou um admin vê e regenera o código de convite; alunos só entram em canais com o código; só membros leem e escrevem no canal e recebem suas notificações; só admins listam usuários e alteram papéis.
* **Proteções adicionais:** o Gateway remove cabeçalhos `x-user-*` enviados pelo cliente; ticket WebSocket de uso único com validação de origem; validação de entrada e de anexos (extensão permitida, tamanho máximo, nome sanitizado, tipo MIME definido pelo servidor, SHA-256); segredos e senhas do banco e do RabbitMQ no `.env`; painel `/monitor` protegido por Basic Auth.

## 4.9 Monitoramento e logs

* **Dozzle** (`/monitor`): logs em tempo real e uso de CPU e memória de cada container.
* **Logs estruturados por serviço:** cada serviço identifica sua instância nos logs (ex.: eleição, `lamport=…`, tentativas e DLQ). O nginx registra para qual réplica cada requisição foi (`X-Upstream-Instance`).
* **RabbitMQ Management** para filas e DLQ, `docker compose ps` para o estado dos healthchecks, e **AWS CloudWatch** para CPU, rede e disco da instância.

# 5. Testes e resultados

As evidências desta seção foram geradas em 14/12/2026 a partir da branch `main` (commit `6713e60`). A stack completa (15 containers) foi executada com o mesmo `docker-compose.yml` usado na instância EC2, em um ambiente Linux com `DOMAIN=localhost`, em que o Caddy usa um certificado autoassinado. Os scripts de demonstração foram executados sem alterações, com a opção `--auto`. Os logs completos em texto acompanham este relatório na pasta `evidencias/logs/`.

## 5.1 Testes automatizados

Os testes usam o executor nativo `node:test` e rodam com `npm test` em cada serviço (ou no container, via `docker-compose-dev.yml`).

| Serviço | Testes | Passaram | Falharam | O que cobrem |
|---|---|---|---|---|
| API Gateway | 30 | 30 | 0 | exigência de JWT, repasse aos serviços, remoção de cabeçalhos forjados, tickets WS (uso único, expiração), validação de origem, 503 com serviço fora do ar |
| Auth Service | 27 | 27 | 0 | login, cadastro, validação de token, RBAC e troca de papéis, autodemissão de admin, bcrypt/scrypt legado, recuperação de senha, `/health` |
| Message Service | 50 | 50 | 0 | relógio de Lamport, eleição Bully, outbox, canais e convites, avisos, anexos, validação, leitura na réplica com fallback |
| Notification Service | 34 | 34 | 0 | consumidor da fila (ack, retry, DLQ), broadcast fanout, deduplicação, entrega só a membros, servidor WS e integração com RabbitMQ real |
| **Total** | **141** | **141** | **0** | |

O teste de integração do Notification (`npm run test:rabbit`) é pulado no `npm test` comum porque precisa do broker. Com o RabbitMQ da stack no ar, ele foi executado à parte e passou. Esse teste demonstra a distribuição entre consumidores concorrentes, o ack e a reentrega após a desconexão de um consumidor.

![Saída dos testes automatizados](evidencias/log-testes.png)

## 5.2 Tolerância a falhas (`scripts/demo-tolerancia-falhas.sh`)

**Parte 1: réplicas, healthcheck e balanceamento.** Todas as réplicas estão *healthy*, e o nginx alterna as requisições entre `message-1`, `message-2` e `message-3` (cabeçalho `X-Upstream-Instance`).

![Parte 1: réplicas e balanceamento](evidencias/log-ft-p1.png)

**Parte 2: queda de instância.** O processo de `message-1` é morto com `kill -9`. Todas as requisições continuam com HTTP 200, e o Docker reinicia o container (`RestartCount` 0 → 1). Com `message-2` parado, o tráfego vai só para as instâncias vivas.

![Parte 2: queda de instância](evidencias/log-ft-p2.png)

**Parte 3: reentrega do RabbitMQ.** A réplica que recebeu o evento é morta antes do ack. O RabbitMQ devolve o evento à fila e a outra réplica o recebe, marcado como `(REENTREGA)`, e confirma.

![Parte 3: reentrega](evidencias/log-ft-p3.png)

**Parte 5: fila de mensagens mortas (DLQ).** Um evento que sempre falha é tentado 3 vezes e vai para a DLQ, assim como um evento com JSON inválido. A fila principal fica vazia e não trava, e cada mensagem morta registra o motivo em `x-dead-letter-reason`.

![Parte 5: DLQ](evidencias/log-ft-p5.png)

**Parte 4: failover do banco.** O monitor detecta 3 falhas seguidas do primário, isola o primário antigo, promove a réplica (`pg_promote`) e move o apelido `db-primary`. Durante a troca, uma escrita recebe HTTP 503. Depois do failover, a escrita volta a funcionar (HTTP 201) e fica gravada na antiga réplica, sem reiniciar nenhum serviço. Da parada do primário à promoção concluída, o failover levou cerca de 12 s.

![Parte 4: failover do banco](evidencias/log-ft-4.png)

## 5.3 Coordenação: eleição Bully, outbox e Lamport (`scripts/demo-eleicao-lider.sh`)

Com as 3 instâncias no ar, `message-3` (maior ID) é o líder, e só ele publica a outbox. Quando `message-3` é derrubado, `message-1` detecta o fim dos heartbeats e inicia a eleição, e `message-2` assume. As mensagens enviadas nesse período são publicadas uma única vez, pelo novo líder. Quando `message-3` volta, rejeita o heartbeat do líder de ID menor, reassume a liderança, e `message-2` pausa a outbox. A tabela `message_outbox` mostra uma publicação por mensagem e timestamps de Lamport crescentes (5, 7, 9) entre instâncias diferentes.

![Eleição Bully e outbox](evidencias/log-eleicao.png)

## 5.4 Consistência e replicação

**Consistência eventual x forte** (`scripts/demo-consistencia.sh`), com um atraso artificial de 3 s na réplica:

| Modelo | Tempo do COMMIT | Leitura imediata na réplica |
|---|---|---|
| Eventual (assíncrona, padrão) | 154 ms | 0 linhas (*stale read*); o dado aparece 3189 ms depois |
| Forte (`remote_apply`) | 3169 ms | 1 linha (sempre atualizada) |

![Consistência eventual x forte](evidencias/log-consistencia.png)

**Replicação** (`scripts/demo-replica.sh`): um usuário cadastrado aparece na réplica logo em seguida, e uma tentativa de escrita direta na réplica é recusada (`cannot execute INSERT in a read-only transaction`).

![Replicação primário → réplica](evidencias/log-replica.png)

## 5.5 Segurança

As verificações abaixo foram feitas pelo Caddy (`https://localhost`), como faria um cliente externo. HTTP é redirecionado para HTTPS (308) e a conexão usa TLS 1.3. Requisições sem token ou com token forjado recebem 401. Um aluno recebe 403 ao tentar criar um canal e ao acessar a rota de administração. As senhas ficam no banco como hash bcrypt, e só o Caddy publica portas para fora da máquina (os demais serviços ficam em `127.0.0.1` ou só na rede interna).

![Verificações de segurança](evidencias/log-seguranca.png)

## 5.6 Aplicação em funcionamento

As telas abaixo foram capturadas com dois navegadores abertos ao mesmo tempo, um com a professora e outro com o aluno Bruno. A professora publicou um aviso, que aparece destacado, e mensagens comuns. O código de convite do canal aparece no topo, visível só para ela. A última mensagem foi enviada pela professora com a tela do aluno já aberta e chegou a ele em tempo real pelo WebSocket. Por fim, o painel de administração lista os usuários e seus papéis.

![Tela de login](evidencias/app-login.png)

![Chat visto pela professora: aviso, mensagens e código de convite](evidencias/app-chat-professor.png)

![Chat visto pelo aluno: mensagem recebida em tempo real](evidencias/app-chat-aluno-tempo-real.png)

![Painel de administração de usuários](evidencias/app-admin.png)

## 5.7 Monitoramento

O painel do RabbitMQ mostra a fila durável, a DLQ e as filas exclusivas do broadcast de cada réplica do Notification. O Dozzle (`/monitor`) mostra o estado de cada container, com CPU e memória.

![RabbitMQ: filas](evidencias/rabbitmq-filas.png)

![Dozzle: containers, CPU e memória](evidencias/dozzle.png)

## 5.8 Problema encontrado durante os testes

Os scripts em `scripts/` estão no Git sem permissão de execução (modo `100644`). No Linux, a primeira execução da parte 4 falhou com `scripts/db-failover.sh: Permission denied`, e por isso a réplica não foi promovida. Depois de `chmod +x scripts/*.sh` o failover funcionou, como mostrado acima. No servidor EC2 é preciso rodar `chmod +x scripts/*.sh` antes da demonstração, ou corrigir o modo no repositório com `git update-index --chmod=+x scripts/*.sh`.

# 6. Implantação na AWS

1. Instância EC2 com Amazon Linux 2023, Docker, Compose e Buildx (com swap de 2 GB nas instâncias de 1 GB).
2. Security group com apenas 80 e 443 abertas, e 22 restrita ao IP do administrador.
3. `.env` criado a partir do `.env.example` com `JWT_SECRET`, `ADMIN_SECRET`, `DOMAIN=classhub.duckdns.org`, `WS_ALLOWED_ORIGINS` e as senhas do PostgreSQL e do RabbitMQ.
4. `COMPOSE_PARALLEL_LIMIT=1 docker compose up -d --build` (builds sequenciais para economizar memória).
5. O Caddy obtém o certificado TLS na primeira requisição ao domínio.

# 7. Limitações e trabalhos futuros

* **Gateway e Auth em instância única.** Têm healthcheck e reinício automático, mas são pontos únicos de falha. O ticket WebSocket fica em memória; escalar o Gateway exigiria um armazenamento compartilhado (ex.: Redis).
* **TLS só na borda.** O tráfego interno (REST, AMQP e PostgreSQL) circula sem criptografia dentro da rede Docker da própria instância. Uma evolução seria mTLS entre serviços ou TLS no RabbitMQ e no PostgreSQL.
* **Tudo em uma única instância EC2.** As réplicas protegem contra falhas de processo e de container, mas não contra a perda da máquina. A evolução natural seria ECS/EKS em várias zonas de disponibilidade, ou RDS Multi-AZ para o banco.
* **Failover do banco por script.** A reintegração do primário antigo como réplica (`pg_rewind`) não foi automatizada.
* **Ordenação do histórico** por `created_at`. O timestamp de Lamport é gravado e propagado, mas não é usado para ordenar a exibição.
* **Recuperação de senha sem e-mail.** O token é registrado apenas no log interno do serviço; falta integrar um servidor SMTP.
* **Escopo funcional:** os serviços de disciplinas com limite de vagas e de atividades/submissões, previstos no replanejamento, ficaram como trabalho futuro.

# 8. Conclusão

O ClassHub atende aos oito blocos de requisitos técnicos do trabalho com implementações práticas e demonstráveis: microsserviços com gateway e balanceador, containers na AWS com concorrência entre instâncias e consumidores, REST, mensageria e broadcast, relógio de Lamport, eleição Bully e exclusão mútua, esquema de nomes com UUID, DNS e nomes versionados, replicação do PostgreSQL com comparação entre consistência eventual e forte, detecção e recuperação automática de falhas, e segurança com TLS, JWT, bcrypt e RBAC. Os 141 testes automatizados, todos passando, e os scripts de demonstração permitem verificar cada um desses pontos ao vivo.

**Repositório:** https://github.com/iago-was-here/classhub · **Aplicação:** https://classhub.duckdns.org
