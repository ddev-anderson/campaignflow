# CampaignFlow

API REST em Node.js/NestJS para criar campanhas de mensagens WhatsApp, cadastrar contatos com variáveis dinâmicas, processar envios em massa de forma assíncrona com BullMQ e acompanhar o ciclo de vida das mensagens por webhooks e métricas.

**Stack:** NestJS 10 · TypeScript · PostgreSQL 16 · TypeORM 0.3 · Redis 7 · BullMQ 5 · Jest · Swagger · Docker Compose.

## Sumário

1. [Como você entendeu o problema](#1-como-você-entendeu-o-problema)
2. [Decisões técnicas e justificativas](#2-decisões-técnicas-e-justificativas)
3. [Como executar](#3-como-executar)
4. [O que ficou de fora](#4-o-que-ficou-de-fora)

---

## 1. Como você entendeu o problema

O CampaignFlow resolve um fluxo de disparo em massa de mensagens WhatsApp: uma empresa cria uma campanha com um template contendo variáveis (`{{nome}}`, `{{pedido}}` etc.), cadastra uma lista de contatos, inicia a campanha e acompanha o resultado.

O ponto central é que o envio **não pode bloquear a requisição HTTP**. O PostgreSQL guarda o estado de tudo (campanha, contatos, mensagens e eventos de webhook) e é a única fonte da verdade. O Redis, com BullMQ, é usado apenas para distribuir e controlar a execução dos jobs. O envio real é feito pelo `fakeProvider.js` fornecido no desafio, usado sem alterações.

Fluxo principal:

1. `POST /campaigns` cria a campanha em `draft`.
2. `POST /campaigns/:id/contacts` recebe um lote e valida cada contato individualmente.
3. `POST /campaigns/:id/start` cria uma mensagem `pending` por contato válido em uma transação, muda a campanha para `processing` e publica um job individual por mensagem.
4. O worker consome os jobs, renderiza o template e chama o provedor com retry, backoff e Circuit Breaker.
5. O resultado de cada envio é persistido no PostgreSQL (`sent` ou `failed`, tentativas, motivo, `providerMessageId`).
6. `POST /webhooks/provider` recebe `delivered`, `read` e `failed`, registra o evento de forma idempotente e atualiza a mensagem sem regressão de status.
7. `GET /campaigns/:id/metrics`, `GET /campaigns/:id/messages` e `GET /campaigns/:id/messages/:messageId` expõem o acompanhamento, sempre calculado no PostgreSQL.

### 1.1 Regras identificadas e premissas assumidas

- **Ciclo da campanha:** `draft → processing → completed`.
  - A campanha só aceita novos contatos enquanto está em `draft`. Após o início, o cadastro retorna `409 Conflict`.
  - O início exige ao menos um contato válido; caso contrário retorna `400 Bad Request` e a campanha permanece `draft`.
  - Iniciar duas vezes (inclusive de forma concorrente) retorna `409`. O controle usa lock pessimista na linha da campanha dentro de uma transação.
  - A campanha vira `completed` quando não restam mensagens `pending` ou `processing`, ou seja, quando o despacho terminou com todas as mensagens em `sent` ou `failed`. Webhooks posteriores continuam atualizando mensagens individualmente (`delivered`, `read`, `failed`) sem alterar o status da campanha.
- **Contatos:** o lote nunca é interrompido por um contato inválido. Cada item é validado e persistido com `validationStatus` (`valid`/`invalid`) e `validationError`. Contatos inválidos ficam no banco para auditoria, mas não geram mensagens nem jobs.
- **Telefone:** formato aceito `^\+?[1-9]\d{9,14}$` — de 10 a 15 dígitos, começando por dígito diferente de zero, com `+` opcional e sem separadores. O valor válido é normalizado sem o `+` antes de ser salvo e comparado. Não há validação de DDI, operadora ou existência no WhatsApp.
  - Telefones terminados em `0000` **passam** na validação de formato de propósito: é o contrato do `fakeProvider` que os classifica como erro definitivo (`400 invalid_number`), e isso precisa aparecer no histórico de tentativas/falhas.
  - Telefones inválidos são guardados como texto aparado (limitado a 32 caracteres) apenas para auditoria; telefone ausente é salvo como `NULL`.
- **Duplicidade:** um telefone normalizado que já pertence a um contato **válido** da mesma campanha (persistido ou aceito antes no mesmo lote) é marcado como `invalid` com `duplicate_phone`. Contatos inválidos não reservam o telefone, então um registro corrigido com o mesmo telefone pode ser aceito depois. Além da verificação na aplicação, um índice único parcial em `(campaign_id, phone) WHERE validation_status = 'valid' AND phone IS NOT NULL` protege o invariante no banco.
- **Variáveis do template:** placeholders seguem `\{\{\s*([a-zA-Z0-9_]+)\s*\}\}`, aceitando espaços internos (`{{ pedido }}`). Placeholders repetidos contam uma vez; placeholders malformados são ignorados. Um contato é válido quando possui todas as variáveis obrigatórias com valor string não vazia ou número finito (números são aceitos e convertidos para string na renderização). `totalContacts` da campanha conta todos os contatos persistidos, válidos e inválidos.

Códigos de `validationError` (múltiplos problemas são unidos por `; `):

| Código | Situação |
|---|---|
| `missing_phone` | `phone` ausente, `null`, string vazia ou só espaços |
| `invalid_phone_format` | `phone` não é string ou não corresponde ao formato aceito |
| `duplicate_phone` | telefone normalizado já usado por contato válido da campanha |
| `invalid_variables` | `variables` foi informado, mas não é um objeto JSON |
| `missing_variables: nome, pedido` | variável obrigatória ausente, `null` ou string vazia |
| `invalid_variable_values: pedido` | valor existe, mas não é string nem número finito (ex.: objeto, array, booleano) |

### 1.2 Comportamento dos envios

**Estados da mensagem**

- `pending`: persistida; aguardando na fila, em backoff de retry ou adiada pelo Circuit Breaker.
- `processing`: o worker está realizando a chamada ao provedor.
- `sent`: provedor aceitou e retornou `providerMessageId`; `sentAt` preenchido.
- `delivered` / `read` / `failed`: atualizados por webhook; `failed` também ocorre quando o envio esgota tentativas ou recebe erro definitivo.

**Tentativas (`attempts`) e motivos (`failureReason`)**

- `attempts` é incrementado quando uma chamada ao provedor **termina** (sucesso ou erro). Adiar um job porque o circuito está aberto não incrementa `attempts`, pois nenhuma chamada foi feita.
- Em sucesso, `failureReason` é limpo. Em falha, guarda a mensagem do erro do provedor (`provider_unavailable`, `invalid_number` etc.); em retries intermediários a mensagem volta a `pending` mantendo o último motivo. Na última tentativa permitida, o status vira `failed`.

**Classificação de falhas**

| Classificação | Critério | Tratamento |
|---|---|---|
| Permanente | HTTP 4xx, exceto 408 e 429 | Sem retry. Mensagem vira `failed`; job termina com `UnrecoverableError` |
| Transitória | HTTP 5xx, 408, 429, erros sem status (rede), resposta sem `providerMessageId` válido | Retry nativo do BullMQ com backoff exponencial; não conta como falha do Circuit Breaker quando é erro permanente |
| Circuito aberto | Circuit Breaker em `OPEN`/`HALF_OPEN` ocupado | Nenhuma chamada ao provedor; job movido para `delayed` até o momento permitido, sem consumir tentativa |

O `fakeProvider.js` retorna `400 invalid_number` para telefones terminados em `0000`, `400 invalid_payload` para payload inválido, `503 provider_unavailable` em uma fração aleatória das chamadas (`FAKE_FAIL_RATE`, padrão `0.2`) e `{ providerMessageId }` em sucesso, com latência aleatória de 50–200 ms.

**Retry e Circuit Breaker**

- Retry: configuração nativa do BullMQ (`attempts` = `MESSAGE_MAX_ATTEMPTS`, padrão 4; `backoff` exponencial com atraso base `RETRY_BACKOFF_MS`, padrão 1000 ms → 1 s, 2 s, 4 s). Não existe mecanismo de retry paralelo na aplicação.
- Circuit Breaker próprio, em memória, com estados `CLOSED`, `OPEN` e `HALF_OPEN`:
  - `CLOSED`: chamadas permitidas; falhas transitórias consecutivas são contadas. Sucesso zera a contagem.
  - `OPEN`: após `CIRCUIT_BREAKER_FAILURE_THRESHOLD` falhas transitórias consecutivas (padrão 5), chamadas ficam bloqueadas por `CIRCUIT_BREAKER_RESET_TIMEOUT_MS` (padrão 30 s). O worker adia os jobs com `job.moveToDelayed(...)` + `DelayedError`, sem incrementar `attempts`.
  - `HALF_OPEN`: após o timeout, exatamente uma chamada de teste é permitida. Sucesso fecha o circuito; falha reabre por mais um timeout. Enquanto o teste está em andamento, outras chamadas são adiadas por `min(resetTimeoutMs, 1000 ms)`.
  - Erros permanentes (ex.: `400 invalid_number`) indicam que o provedor está respondendo; não abrem o circuito.

**Confiabilidade entre PostgreSQL e Redis**

- O início da campanha faz commit das mensagens `pending` (com `queued_at = NULL`) e só depois tenta publicar os jobs com `jobId` determinístico `message-<messageId>`. Jobs são adicionados em lote; após a confirmação do BullMQ, `queued_at` é preenchido.
- Se a publicação falhar (Redis indisponível ou queda do processo entre o commit e a fila), a API ainda responde `202` com `jobsEnqueued: 0` e o **reconciliador** (a cada `QUEUE_RECONCILE_INTERVAL_MS`, padrão 5 s, e uma vez na inicialização) busca mensagens `pending` com `queued_at IS NULL`, em lotes de 500, e reenfileira usando o mesmo `jobId`. O BullMQ ignora `jobId` já existente, portanto a operação é idempotente e não duplica jobs.
- O estado das mensagens e as métricas **nunca** dependem do estado da fila no Redis.

### 1.3 Tratamento de eventos externos (webhooks)

`POST /webhooks/provider` recebe exatamente `{ event_id, provider_message_id, status }`, com `status ∈ { delivered, read, failed }`. Campos extras ou ausentes/inválidos retornam `400`.

Progressão e proteção contra eventos fora de ordem:

| Status atual da mensagem | Evento `delivered` | Evento `read` | Evento `failed` |
|---|---|---|---|
| `sent` | vira `delivered`, define `delivered_at` | vira `read`, define `read_at` | vira `failed`, define `failure_reason = provider_reported_failed` |
| `delivered` | ignorado (evento registrado) | vira `read`, define `read_at` | vira `failed`, define `failure_reason = provider_reported_failed` |
| `read` | ignorado | ignorado | ignorado (`read` é terminal) |
| `failed` | ignorado | ignorado | ignorado (`failed` é terminal) |

- `read` pode chegar antes de `delivered`: a mensagem vai direto para `read` com `readAt` preenchido e `deliveredAt` permanece `NULL`. Se `delivered` chegar depois, o evento é registrado para auditoria, mas o status e os timestamps não são alterados.
- `failed` é terminal e prevalece sobre `sent`/`delivered`. Como o payload obrigatório não possui motivo de falha, não há invenção de causa: grava-se o marcador interno `provider_reported_failed`. Se um contrato real do provedor passar a enviar um motivo, o DTO e a transição podem incorporá-lo.
- **Idempotência:** `event_id` é único no banco. Um evento já registrado é ignorado com `200` e `{ duplicate: true, applied: false }`. Eventos duplicados concorrentes são resolvidos pela constraint única: o perdedor recebe `23505`, tem a transação revertida e também responde como duplicado. O registro do evento e a atualização da mensagem ocorrem na mesma transação; a linha da mensagem é travada com `SELECT ... FOR UPDATE`, serializando eventos diferentes para a mesma mensagem (ex.: `read` e `delivered` simultâneos).
- **Mensagem desconhecida:** `404 Not Found` e o evento **não** é registrado, permitindo que o provedor reenvie a notificação caso ela tenha chegado antes de o worker persistir o `providerMessageId`.

---

## 2. Decisões técnicas e justificativas

### 2.1 Arquitetura

Aplicação NestJS modular por domínio, sem camadas cerimoniais desnecessárias. Controllers só traduzem HTTP; regras ficam em services e funções puras testáveis.

```text
src/
├── app.module.ts, app.setup.ts, main.ts   # composição, ValidationPipe + Swagger, bootstrap
├── campaigns/    # Campaign, Contact, DTOs, validação, CRUD, início da campanha (+ tests/)
├── messages/     # Message, métricas e consultas de mensagens (+ tests/)
├── queue/        # fila BullMQ, worker, processor, reconciliador, conclusão da campanha (+ tests/)
├── provider/     # ProviderService, erros, CircuitBreaker, loader do fakeProvider (+ tests/)
├── webhooks/     # WebhookEvent, DTO, transições de status, serviço transacional (+ tests/)
├── health/       # GET /health (PostgreSQL + Redis) (+ tests/)
├── redis/        # cliente ioredis para health check
├── config/       # validação/normalização de variáveis de ambiente (+ tests/)
├── common/       # utilitários de template (extração e renderização) (+ tests/)
└── database/     # DataSource da CLI e migrations
tests/
├── integration/  # suítes HTTP/banco/Redis reais
├── utils/        # criação/migração do banco de teste, app de teste e polling
├── jest-integration.json
└── setup-integration.ts
```

Os testes unitários ficam sempre em uma subpasta `tests/` dentro do domínio correspondente (`src/<domínio>/tests/*.spec.ts`); os testes de integração e seus utilitários ficam na pasta `tests/` na raiz.

Responsabilidades principais:

- **`ProviderService`** encapsula todo acesso ao provedor, classifica erros e controla o Circuit Breaker. Nenhum controller, service de campanha ou processor chama o `fakeProvider` diretamente.
- **`MessageProcessorService`** executa o fluxo de uma mensagem: carrega mensagem/contato/campanha, renderiza o template, marca `processing`, chama o provedor, persiste o resultado e, quando aplicável, adia o job ou lança `UnrecoverableError`.
- **`MessageQueueService` / `MessageWorkerService`** criam e encerram `Queue` e `Worker`, com opções nativas de retry/backoff.
- **`QueueReconcilerService`** cobre a lacuna transacional entre PostgreSQL e Redis.
- **`WebhooksService`** concentra idempotência, transação e transição de status; a função pura `resolveWebhookStatusUpdate` isola a máquina de estados.

### 2.2 Stack e versões

| Tecnologia | Uso | Justificativa |
|---|---|---|
| Node.js 18+ (imagem Docker `node:22-alpine`) | Runtime | Requisito do desafio; suporte LTS na imagem |
| NestJS 10 + TypeScript 5.6 (strict) | API modular e tipada | Injeção de dependência simples, módulos por domínio, suporte de primeira classe a TypeORM e Swagger |
| PostgreSQL 16 + TypeORM 0.3 | Persistência e fonte da verdade | Transações ACID, JSONB para variáveis, constraints/índices parciais e locks pessimistas |
| Redis 7 + BullMQ 5 | Fila de jobs | Retry, backoff exponencial, `jobId` idempotente, jobs `delayed`, detecção de jobs stalled e controle de concorrência sem reinventar fila |
| Jest 29 + ts-jest | Testes | Unitários sem serviços externos e integração com Postgres/Redis reais |
| class-validator + class-transformer | Validação/transformação de DTOs | Integração nativa com `ValidationPipe`; validações de negócio por contato ficam no service para não abortar o lote |
| @nestjs/swagger | Documentação | OpenAPI em `/docs-json` e Swagger UI em `/docs`, com exemplos e validação de rotas na suíte de integração |
| Docker / Docker Compose | Infraestrutura local | Sobe API, PostgreSQL e Redis com health checks, volumes e migrations automáticas |
| ioredis + dotenv | Cliente Redis para `/health` e carregamento de `.env` na CLI do TypeORM | Dependências diretas e pequenas; `dotenv` evita exigir exportação manual de variáveis |

Versões maiores foram fixadas em gerações estáveis e compatíveis com Node 18+ (Nest 10, TypeORM 0.3, BullMQ 5), evitando breaking changes sem ganho para o desafio.

### 2.3 TypeORM e PostgreSQL

- `synchronize: false` em todos os ambientes. O schema nasce de uma migration versionada (`InitialSchema1797800000000`), executada pela CLI em desenvolvimento e pelo entrypoint do container antes de subir a API. `migration:revert` também foi validado.
- Tabelas: `campaigns`, `contacts`, `messages`, `webhook_events`, com enums PostgreSQL (`campaign_status_enum`, `contact_validation_status_enum`, `message_status_enum`, `webhook_event_status_enum`).
- Relacionamentos: campanha 1:N contatos; campanha 1:N mensagens; cada mensagem pertence a um contato; `UNIQUE (campaign_id, contact_id)` garante no máximo uma mensagem por contato na campanha.
- Restrições e índices relevantes:
  - `contacts`: índice parcial único `(campaign_id, phone)` apenas para contatos válidos; índices por `campaign_id` e `(campaign_id, validation_status)`.
  - `messages`: unique em `provider_message_id` (PostgreSQL permite múltiplos `NULL`); índice `(campaign_id, status, created_at)` para métricas/listagem; índice parcial `(created_at) WHERE status = 'pending' AND queued_at IS NULL` para o reconciliador.
  - `webhook_events`: unique em `event_id` e índice em `provider_message_id`.
- `variables` usa `JSONB`. `queued_at` é um campo interno da mensagem que registra quando o job foi confirmado na fila, usado pelo reconciliador e exposto junto aos demais timestamps da mensagem.
- Operações que exigem consistência usam transação: cadastro de contatos (com lock da campanha), início da campanha (lock da campanha + criação de mensagens + mudança de status) e processamento de webhook (evento + atualização da mensagem, com lock da mensagem).
- `totalContacts` é um contador denormalizado atualizado no cadastro e no início; **métricas não dependem dele**, são sempre `COUNT`/`GROUP BY` no PostgreSQL.

### 2.4 BullMQ e Redis

- Fila `messages`, job `send-message`, dados `{ messageId }`, `jobId = message-<messageId>`. Um job por mensagem, com concorrência configurável (`WORKER_CONCURRENCY`, padrão 5).
- Opções padrão dos jobs: `attempts = MESSAGE_MAX_ATTEMPTS` (4), `backoff` exponencial com base `RETRY_BACKOFF_MS` (1000 ms), `removeOnComplete: true` e retenção dos últimos 1000 jobs falhos (`removeOnFail: { count: 1000 }`) apenas para diagnóstico — a verdade está no PostgreSQL.
- Workers são idempotentes quanto a jobs duplicados: mensagens já em estado terminal (`sent`, `delivered`, `read`, `failed`) são ignoradas antes de qualquer chamada.
- Estratégia simples para a lacuna PostgreSQL ↔ Redis: commit primeiro, publicação depois e reconciliador periódico baseado em `pending` + `queued_at IS NULL`, com `jobId` determinístico. Não há outbox transacional nem orquestração distribuída.
- O Redis está configurado no Compose com `appendonly yes` e volume próprio.

### 2.5 Retry e Circuit Breaker

- **Retry:** delegado ao BullMQ. A aplicação só registra `attempts`, `failureReason`, status resultante e converte erros definitivos em `UnrecoverableError`. Não há contador ou loop de retry próprio.
- **Circuit Breaker:** implementação própria (~120 linhas) em vez de biblioteca adicional, pois o requisito é um comportamento simples de três estados e o estado é local ao processo. O relógio é injetável para testes determinísticos.
- **Adiamento com circuito aberto:** o processor captura `CircuitOpenError`, devolve a mensagem para `pending` (sem incrementar `attempts`), chama `job.moveToDelayed(Date.now() + retryAfterMs, token)` e lança `DelayedError`, o padrão do BullMQ para adiamento manual sem consumir tentativa. O `attemptsMade` do BullMQ permanece inalterado, então o job continua com todas as tentativas disponíveis quando o provedor voltar.
- **Quando o circuito abre:** o job que recebeu a falha real já registra sua tentativa e segue o retry nativo; os demais jobs são adiados pelo tempo restante até o timeout ou, em `HALF_OPEN` com teste em andamento, por até 1 s.
- O teste de integração `resilience.integration-spec.ts` executa o Worker e a Queue reais contra Redis/PostgreSQL e comprova que os adiamentos não incrementam `attempts`: com 4 mensagens e threshold 2, apenas 2 tentativas são consumidas enquanto o circuito está aberto e, após a recuperação, a soma de `attempts` no banco é igual ao total de chamadas efetivamente realizadas ao provedor.

### 2.6 Webhooks e idempotência

- `event_id` como chave de idempotência, com verificação prévia e unique constraint no banco. A violação `23505` concorrente é capturada e tratada como duplicata, garantindo que apenas uma transação aplique o evento.
- A ordem das operações dentro da transação é: verificar `event_id` existente → localizar e travar a mensagem por `provider_message_id` → calcular a transição → inserir o evento → atualizar a mensagem, se houver transição. Se a mensagem não existir, a transação é revertida e o evento não fica registrado.
- Eventos aceitos que não alteram o status (ex.: `delivered` depois de `read`, `failed` depois de `read`) são registrados para auditoria e retornam `applied: false` com o status atual.
- Não há validação de assinatura/origem do webhook porque o contrato do desafio não define assinatura, segredo ou IP do provedor (ver seção 4).

### 2.7 Validação, erros e documentação

- `ValidationPipe` global com `whitelist: true`, `forbidNonWhitelisted: true` e `transform: true`: campos extras e tipos inválidos retornam `400`; parâmetros de query são convertidos e validados (`page ≥ 1`, `1 ≤ limit ≤ 100`, `status` no enum).
- No cadastro de contatos, o DTO valida apenas a estrutura do lote (`contacts` como array não vazio de objetos). Regras de telefone, duplicidade e variáveis são avaliadas contato a contato no service, exatamente para que um registro inválido não derrube os demais.
- Erros HTTP usam o formato padrão do Nest (`{ statusCode, message, error }`): `400` payload inválido, `404` recurso inexistente, `409` conflito de estado. `POST /campaigns/:id/start` retorna `202 Accepted` com o resumo do que foi criado/enfileirado.
- `GET /health` consulta `SELECT 1` no PostgreSQL e `PING` no Redis; retorna `200` com `{ status: "ok", dependencies: { postgres: "up", redis: "up" } }` ou `503` se algo estiver indisponível. É usado também nos health checks do Compose/Dockerfile.
- Configuração centralizada e validada no boot (`src/config/env.validation.ts`): números são convertidos e checados por faixa, `DATABASE_URL` é obrigatória e erros são reportados de forma clara. `src/app.setup.ts` compartilha `ValidationPipe` e Swagger entre `main.ts` e os testes de integração.

### 2.8 Testes

- **Unitários — 16 suítes, 195 testes, sem dependências externas (`npm test`).** Os arquivos ficam em `src/<domínio>/tests/*.spec.ts`. O `fakeProvider` é substituído por mocks; repositórios, fila e relógio do Circuit Breaker são dublês.
  - Contatos e campanhas: `contact-validator.spec.ts`, `campaigns.service.spec.ts`, `campaign-start.service.spec.ts`, `template.util.spec.ts`.
  - Processamento e fila: `message-processor.service.spec.ts`, `message-queue.service.spec.ts`, `queue-reconciler.service.spec.ts`, `campaign-progress.service.spec.ts`.
  - Provedor e resiliência: `provider.service.spec.ts`, `circuit-breaker.spec.ts`.
  - Webhooks: matriz completa de transições em `message-status.transitions.spec.ts` e comportamento transacional/idempotente em `webhooks.service.spec.ts`.
  - Métricas e consultas: `campaign-insights.service.spec.ts`, `list-messages-query.dto.spec.ts`.
- **Integração — 3 suítes, 14 testes, com PostgreSQL e Redis reais e isolados (`npm run test:integration`).**
  - `campaign-flow.integration-spec.ts`: sobe a aplicação completa (API + worker + reconciliador), usa o `fakeProvider.js` real com `FAKE_FAIL_RATE=0` e valida saúde, Swagger, CRUD, lote de contatos, início assíncrono, envio, falha permanente (`0000`), webhooks fora de ordem/duplicados, métricas, paginação, filtros e erros HTTP.
  - `webhooks.integration-spec.ts`: eventos fora de ordem, `failed` terminal, payload inválido, mensagem desconhecida, 8 entregas concorrentes do mesmo `event_id` (1 processada, 7 duplicadas, 1 linha) e eventos diferentes concorrentes para a mesma mensagem.
  - `resilience.integration-spec.ts`: provedor mockado via override do token `FAKE_PROVIDER` sobre BullMQ real; cobre retry transitório, ausência de retry para erro permanente, abertura/bloqueio/recuperação do Circuit Breaker sem consumir tentativas e recuperação de mensagens órfãs pelo reconciliador.
  - O banco `campaignflow_test` é criado automaticamente se não existir e recebe as migrations no `beforeAll`; o Redis usa o database 15. Tabelas são truncadas e a fila é limpa entre os cenários. Nenhum serviço externo real é chamado.

---

## 3. Como executar

### 3.1 Pré-requisitos

- Docker com Docker Compose v2+ (único pré-requisito para executar a stack completa).
- Para desenvolvimento/testes fora dos containers: Node.js 18+ e npm.
- Portas livres no host: `3000` (API), `5432` (PostgreSQL) e `6379` (Redis) — podem ser alteradas via `API_PORT`, `POSTGRES_PORT` e `REDIS_PORT` no ambiente do Compose.

### 3.2 Variáveis de ambiente

O `.env.example` documenta todas as variáveis. Para desenvolvimento local, copie-o para `.env`; no Docker Compose os valores padrão já funcionam sem `.env`.

| Variável | Padrão | Descrição |
|---|---|---|
| `NODE_ENV` | `development` | Ambiente da aplicação |
| `PORT` | `3000` | Porta HTTP da API (dentro do container, 3000) |
| `DATABASE_URL` | — (obrigatória) | Ex.: `postgresql://campaignflow:campaignflow@localhost:5432/campaignflow` |
| `DB_SSL` | `false` | Habilita SSL na conexão PostgreSQL |
| `REDIS_HOST` | `localhost` | Host do Redis (`redis` no Compose) |
| `REDIS_PORT` | `6379` | Porta do Redis |
| `REDIS_PASSWORD` | vazio | Senha do Redis, se houver |
| `REDIS_DB` | `0` | Database do Redis (0–15) |
| `WORKER_CONCURRENCY` | `5` | Jobs processados simultaneamente pelo worker |
| `MESSAGE_MAX_ATTEMPTS` | `4` | Total de tentativas por mensagem (inclui a primeira) |
| `RETRY_BACKOFF_MS` | `1000` | Atraso base do backoff exponencial do BullMQ |
| `QUEUE_RECONCILE_INTERVAL_MS` | `5000` | Intervalo do reconciliador de mensagens órfãs |
| `CIRCUIT_BREAKER_FAILURE_THRESHOLD` | `5` | Falhas transitórias consecutivas para abrir o circuito |
| `CIRCUIT_BREAKER_RESET_TIMEOUT_MS` | `30000` | Tempo em `OPEN` antes do teste em `HALF_OPEN` |
| `FAKE_FAIL_RATE` | `0.2` | Probabilidade de `503` no `fakeProvider.js` (lida diretamente pelo arquivo) |

No Docker Compose, `DATABASE_URL` e `REDIS_HOST` do container são montadas automaticamente (`postgres` e `redis`). O Compose também aceita `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `API_PORT`, `POSTGRES_PORT` e `REDIS_PORT` para customização.

### 3.3 Subindo com Docker Compose

```bash
docker compose up --build
```

O Compose:

1. Inicia `postgres` (PostgreSQL 16) e `redis` (Redis 7 com AOF), ambos com volumes nomeados e health checks.
2. Aguarda os dois ficarem saudáveis (`depends_on: condition: service_healthy`).
3. Constrói e inicia `api`; o entrypoint executa `migration:run` com o TypeORM compilado e só então inicia `node dist/main.js`.
4. Monitora a API pelo `GET /health` (Dockerfile e Compose).

Em uma subida com volume novo, os logs da API mostram a criação das tabelas e `Migration InitialSchema1797800000000 has been executed successfully.`; em subidas seguintes, `No migrations are pending`.

Endpoints após ficar saudável:

- API: `http://localhost:3000`
- Swagger UI: `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs-json`
- Health: `http://localhost:3000/health`

Para uma demonstração determinística (sem falhas transitórias aleatórias do `fakeProvider`):

```bash
FAKE_FAIL_RATE=0 docker compose up --build
```

Para acompanhar logs ou encerrar:

```bash
docker compose logs -f api
docker compose down          # mantém os volumes (dados)
docker compose down -v       # remove também os volumes (zera banco e Redis)
```

> Telefones terminados em `0000` continuam falhando com `invalid_number` mesmo com `FAKE_FAIL_RATE=0`, pois esse é um comportamento fixo do provedor simulado.

### 3.4 Executando localmente (sem container da API)

```bash
# 1. Infraestrutura
docker compose up -d postgres redis

# 2. Dependências e configuração
npm install
cp .env.example .env

# 3. Schema
npm run migration:run

# 4. API em modo watch (ou build + start:prod)
npm run start:dev
# npm run build && npm run start:prod
```

Scripts de migration disponíveis: `npm run migration:run`, `npm run migration:revert`, `npm run migration:show` e `npm run migration:generate -- src/database/migrations/NomeDaMigration`.

### 3.5 Executando os testes

```bash
# Unitários: não precisam de PostgreSQL/Redis
npm test

# Integração: precisam da infraestrutura local
docker compose up -d postgres redis
npm run test:integration

# Tudo + lint
npm run test:all
npm run lint
```

- `npm test` executa 16 suítes / 195 testes unitários.
- `npm run test:integration` executa 3 suítes / 14 testes com `--runInBand`. O helper de teste cria o banco `campaignflow_test` se necessário e roda as migrations; em um volume novo do Compose ele também é criado pelo script `docker/postgres/init/01-create-test-database.sql`.
- Os testes de integração usam o banco `campaignflow_test` e o database `15` do Redis, e **truncam** as tabelas / removem jobs da fila entre cenários. Não aponte `TEST_DATABASE_URL` para dados que precise preservar. Overrides opcionais: `TEST_DATABASE_URL`, `TEST_REDIS_HOST`, `TEST_REDIS_PORT`, `TEST_REDIS_DB`.
- Configurações usadas nos testes de integração: `FAKE_FAIL_RATE=0`, 3 tentativas, backoff de 50 ms, concorrência 2, Circuit Breaker com threshold 2 e reset de 2000 ms (ver `tests/setup-integration.ts`).

### 3.6 Endpoints

| Método | Rota | Descrição | Respostas principais |
|---|---|---|---|
| `POST` | `/campaigns` | Cria campanha em `draft` | `201`, `400` |
| `GET` | `/campaigns` | Lista campanhas (mais recentes primeiro) | `200` |
| `GET` | `/campaigns/:id` | Consulta campanha | `200`, `400`, `404` |
| `POST` | `/campaigns/:id/contacts` | Cadastra lote de contatos com validação individual | `201`, `400`, `404`, `409` |
| `POST` | `/campaigns/:id/start` | Cria mensagens e inicia processamento assíncrono | `202`, `400`, `404`, `409` |
| `GET` | `/campaigns/:id/metrics` | Métricas calculadas no PostgreSQL | `200`, `404` |
| `GET` | `/campaigns/:id/messages` | Lista mensagens (`status`, `page`, `limit`) | `200`, `400`, `404` |
| `GET` | `/campaigns/:id/messages/:messageId` | Detalhe de uma mensagem da campanha | `200`, `400`, `404` |
| `POST` | `/webhooks/provider` | Recebe eventos do provedor | `200`, `400`, `404` |
| `GET` | `/health` | Saúde da API, PostgreSQL e Redis | `200`, `503` |
| `GET` | `/docs`, `/docs-json` | Swagger UI e documento OpenAPI | `200` |

Recursos inexistentes e UUIDs malformados retornam, respectivamente, `404` e `400`.

### 3.7 Exemplos de chamadas e respostas

Os exemplos abaixo formam uma sequência completa. Substitua os IDs pelos valores retornados; os IDs aqui são ilustrativos. Use `FAKE_FAIL_RATE=0` se quiser reproduzir o cenário sem falhas transitórias aleatórias.

#### 1) Criar campanha

```bash
curl -s -X POST http://localhost:3000/campaigns \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "Campanha de entrega",
    "messageTemplate": "Olá {{nome}}, seu pedido {{pedido}} saiu para entrega."
  }'
```

```json
201 Created
{
  "id": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
  "name": "Campanha de entrega",
  "messageTemplate": "Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.",
  "status": "draft",
  "totalContacts": 0,
  "createdAt": "2026-12-22T18:00:00.000Z",
  "updatedAt": "2026-12-22T18:00:00.000Z"
}
```

Payload inválido:

```json
400 Bad Request
{
  "message": ["name should not be empty", "messageTemplate should not be empty"],
  "error": "Bad Request",
  "statusCode": 400
}
```

```bash
export CAMPAIGN_ID="5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60"

curl -s http://localhost:3000/campaigns
curl -s http://localhost:3000/campaigns/$CAMPAIGN_ID
```

#### 2) Cadastrar contatos

O lote abaixo tem 2 contatos válidos e 3 inválidos. Maria usa um telefone terminado em `0000`: passa na validação de contato e falhará de forma permanente no provedor.

```bash
curl -s -X POST http://localhost:3000/campaigns/$CAMPAIGN_ID/contacts \
  -H 'Content-Type: application/json' \
  -d '{
    "contacts": [
      {
        "phone": "5511999999999",
        "variables": { "nome": "João", "pedido": "12345" }
      },
      {
        "phone": "551199990000",
        "variables": { "nome": "Maria", "pedido": "67890" }
      },
      {
        "phone": "+5511999999999",
        "variables": { "nome": "João Duplicado", "pedido": "11111" }
      },
      {
        "phone": "123",
        "variables": { "nome": "Ana", "pedido": "22222" }
      },
      {
        "phone": "5511777777777",
        "variables": { "nome": "Pedro" }
      }
    ]
  }'
```

```json
201 Created
{
  "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
  "total": 5,
  "valid": 2,
  "invalid": 3,
  "contacts": [
    {
      "id": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
      "phone": "5511999999999",
      "variables": { "nome": "João", "pedido": "12345" },
      "validationStatus": "valid",
      "validationError": null,
      "createdAt": "2026-12-22T18:00:01.000Z"
    },
    {
      "id": "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
      "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
      "phone": "551199990000",
      "variables": { "nome": "Maria", "pedido": "67890" },
      "validationStatus": "valid",
      "validationError": null,
      "createdAt": "2026-12-22T18:00:01.000Z"
    },
    {
      "id": "2c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f",
      "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
      "phone": "5511999999999",
      "variables": { "nome": "João Duplicado", "pedido": "11111" },
      "validationStatus": "invalid",
      "validationError": "duplicate_phone",
      "createdAt": "2026-12-22T18:00:01.000Z"
    },
    {
      "id": "3d4e5f6a-7b8c-4d9e-bf0a-2b3c4d5e6f70",
      "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
      "phone": "123",
      "variables": { "nome": "Ana", "pedido": "22222" },
      "validationStatus": "invalid",
      "validationError": "invalid_phone_format",
      "createdAt": "2026-12-22T18:00:01.000Z"
    },
    {
      "id": "4e5f6a7b-8c9d-4e0f-8a1b-3c4d5e6f7081",
      "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
      "phone": "5511777777777",
      "variables": { "nome": "Pedro" },
      "validationStatus": "invalid",
      "validationError": "missing_variables: pedido",
      "createdAt": "2026-12-22T18:00:01.000Z"
    }
  ]
}
```

Lote vazio ou sem a chave `contacts` retorna `400` (erro estrutural do DTO). Depois do início da campanha, o mesmo endpoint retorna:

```json
409 Conflict
{
  "message": "Contacts cannot be added after the campaign has been started",
  "error": "Conflict",
  "statusCode": 409
}
```

#### 3) Iniciar a campanha

```bash
curl -s -X POST http://localhost:3000/campaigns/$CAMPAIGN_ID/start
```

```json
202 Accepted
{
  "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
  "status": "processing",
  "totalContacts": 5,
  "validContacts": 2,
  "messagesCreated": 2,
  "jobsEnqueued": 2
}
```

- Segundo `POST /start`: `409 Conflict` — `{ "message": "Campaign has already been started", "error": "Conflict", "statusCode": 409 }`.
- Campanha sem contatos válidos: `400 Bad Request` — `{ "message": "Campaign has no valid contacts to send", "error": "Bad Request", "statusCode": 400 }` e o status continua `draft`.
- Se a publicação na fila falhar após o commit, a resposta é `202` com `jobsEnqueued: 0`; o reconciliador enfileira as mensagens pendentes depois.

#### 4) Acompanhar métricas e mensagens

Depois que o worker processa os jobs (João fica `sent`; Maria vira `failed` com `invalid_number`) e após os webhooks de entrega/leitura de João, as métricas ficam:

```bash
curl -s http://localhost:3000/campaigns/$CAMPAIGN_ID/metrics
```

```json
200 OK
{
  "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
  "campaignStatus": "completed",
  "totalContacts": 5,
  "validContacts": 2,
  "invalidContacts": 3,
  "messages": {
    "total": 2,
    "pending": 0,
    "processing": 0,
    "sent": 0,
    "delivered": 0,
    "read": 1,
    "failed": 1
  }
}
```

Listagem paginada e filtrada:

```bash
curl -s "http://localhost:3000/campaigns/$CAMPAIGN_ID/messages?status=failed&page=1&limit=20"
```

```json
200 OK
{
  "data": [
    {
      "id": "7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
      "contactId": "1b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
      "providerMessageId": null,
      "status": "failed",
      "attempts": 1,
      "failureReason": "invalid_number",
      "queuedAt": "2026-12-22T18:00:02.000Z",
      "sentAt": null,
      "deliveredAt": null,
      "readAt": null,
      "createdAt": "2026-12-22T18:00:02.000Z",
      "updatedAt": "2026-12-22T18:00:02.050Z"
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

Detalhe da mensagem de João após `delivered` e `read`:

```bash
curl -s http://localhost:3000/campaigns/$CAMPAIGN_ID/messages/6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d
```

```json
200 OK
{
  "id": "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d",
  "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
  "contactId": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  "providerMessageId": "pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f",
  "status": "read",
  "attempts": 1,
  "failureReason": null,
  "queuedAt": "2026-12-22T18:00:02.000Z",
  "sentAt": "2026-12-22T18:00:02.100Z",
  "deliveredAt": "2026-12-22T18:00:05.000Z",
  "readAt": "2026-12-22T18:00:08.000Z",
  "createdAt": "2026-12-22T18:00:02.000Z",
  "updatedAt": "2026-12-22T18:00:08.000Z"
}
```

Observações sobre a listagem:

- Mensagens são ordenadas por `createdAt ASC, id ASC`.
- `status` aceita `pending`, `processing`, `sent`, `delivered`, `read` ou `failed`.
- `page` padrão `1`; `limit` padrão `20`, máximo `100`. Valores inválidos ou parâmetros desconhecidos retornam `400`.

#### 5) Webhooks do provedor

Entrega da mensagem de João:

```bash
curl -s -X POST http://localhost:3000/webhooks/provider \
  -H 'Content-Type: application/json' \
  -d '{
    "event_id": "evt_001",
    "provider_message_id": "pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f",
    "status": "delivered"
  }'
```

```json
200 OK
{
  "eventId": "evt_001",
  "duplicate": false,
  "applied": true,
  "messageId": "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d",
  "status": "delivered"
}
```

Leitura e reenvio duplicado do primeiro evento:

```bash
curl -s -X POST http://localhost:3000/webhooks/provider \
  -H 'Content-Type: application/json' \
  -d '{ "event_id": "evt_002", "provider_message_id": "pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f", "status": "read" }'
# => { "eventId": "evt_002", "duplicate": false, "applied": true, "messageId": "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d", "status": "read" }

curl -s -X POST http://localhost:3000/webhooks/provider \
  -H 'Content-Type: application/json' \
  -d '{ "event_id": "evt_001", "provider_message_id": "pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f", "status": "delivered" }'
# => { "eventId": "evt_001", "duplicate": true, "applied": false }
```

`delivered` chegando depois de `read` (evento registrado, sem regressão):

```json
200 OK
{
  "eventId": "evt_003",
  "duplicate": false,
  "applied": false,
  "messageId": "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d",
  "status": "read"
}
```

Evento `failed` para uma mensagem em `sent`/`delivered`: retorna `applied: true`, `status: "failed"` e grava `failureReason = "provider_reported_failed"`. Eventos posteriores (`delivered`/`read`) para essa mensagem retornam `applied: false` com `status: "failed"`.

Erros:

```json
400 Bad Request
{
  "message": ["status must be one of the following values: delivered, read, failed"],
  "error": "Bad Request",
  "statusCode": 400
}
```

```json
404 Not Found
{
  "message": "Message not found for providerMessageId pm_inexistente",
  "error": "Not Found",
  "statusCode": 404
}
```

#### 6) Health check

```bash
curl -s http://localhost:3000/health
```

```json
200 OK
{
  "status": "ok",
  "dependencies": { "postgres": "up", "redis": "up" }
}
```

Se PostgreSQL ou Redis estiverem indisponíveis, o endpoint retorna `503` com `status: "error"` e a dependência como `"down"`.

---

## 4. O que ficou de fora

### 4.1 Limitações conhecidas

- **Entrega at-least-once:** se o worker cair depois de o provedor aceitar a mensagem e antes de persistir `sent`/`providerMessageId`, o job pode ser reprocessado (stalled ou retry) e a mensagem enviada novamente. O `fakeProvider.js` não oferece chave de idempotência por mensagem, então eliminar esse caso exigiria suporte do provedor. `attempts` conta chamadas concluídas; uma queda no meio de uma chamada pode subcontar tentativas.
- **Circuit Breaker local ao processo:** o estado fica em memória. Com múltiplas réplicas da API/worker, cada processo tem seu próprio circuito; não há coordenação para "meia-abertura" global. Para uma única instância (escopo do desafio) o comportamento é o esperado.
- **Reconciliação cobre a lacuna de publicação:** o reconciliador busca mensagens `pending` com `queued_at IS NULL`. Se o Redis perder jobs já publicados (por exemplo, um `FLUSHDB` ou perda de dados mesmo com AOF), mensagens `pending` com `queued_at` preenchido podem ficar sem job. O Compose usa AOF e volume para reduzir esse risco; uma varredura que verifique a existência do `jobId` no Redis para todo `pending` seria a evolução natural.
- **Conclusão da campanha:** a atualização para `completed` é feita após o resultado de cada mensagem; se essa atualização secundária falhar, o erro é logado e a campanha pode permanecer `processing` até intervenção (não há job de reparo para isso).
- **Webhooks sem autenticação:** não há verificação de assinatura, token ou IP de origem, pois o contrato do desafio não especifica nenhum mecanismo. Em produção, isso é obrigatório para impedir eventos forjados.
- **`failed` sem motivo do provedor:** o payload obrigatório não inclui razão; por isso o motivo registrado é o marcador interno `provider_reported_failed`. Não há distinção entre tipos de falha reportados apenas por webhook.
- **Telefone:** validação apenas de formato (10–15 dígitos, `+` opcional, sem separadores). Não valida DDI, país, operadora ou existência no WhatsApp; números com formatação como `(11) 99999-9999` são considerados inválidos.
- **Campos não persistidos:** o corpo renderizado da mensagem não é armazenado; ele é recalculado no worker a partir do template e das variáveis. Como não há edição de template/contatos, isso não gera divergência hoje, mas limita auditoria do texto exato enviado.
- **Sem controles operacionais:** não há cancelamento, pausa/retomada, agendamento, reenvio manual, exclusão/edição de campanhas ou contatos, rate limiting de envio, filas prioritárias ou dead-letter queue com replay. `GET /campaigns` não é paginado.
- **Escala do enfileiramento:** o início cria as mensagens em transação (lotes de 500 no `save`) e tenta publicar todos os jobs em um único `addBulk` antes de responder. Para milhares de contatos isso é adequado; volumes muito maiores pediriam enfileiramento em lotes/assíncrono.
- **Observabilidade básica:** há logs estruturados pelo `Logger` do Nest e `/health`, mas não há métricas Prometheus, tracing distribuído, correlação por request ou alertas.
- **Documentação de resposta no Swagger:** os DTOs de entrada têm schemas completos; as respostas usam exemplos declarados nos controllers em vez de schemas derivados de classes de resposta.

### 4.2 Melhorias possíveis

- Chave de idempotência ponta a ponta no envio (contrato do provedor) para garantir exactly-once efetivo.
- Reconciliação mais ampla: verificar no Redis a existência do job para mensagens `pending`, incluindo as já marcadas como enfileiradas, e reparo periódico de campanhas presas em `processing`.
- Dead-letter queue com endpoint de replay controlado e classificação de erros por código do provedor.
- Rate limiting/throughput por campanha ou por número de origem, com jobs `delayed` ou limitador no worker.
- Testes de carga (ex.: k6) para medir throughput com milhares de contatos e ajustar `WORKER_CONCURRENCY`, `addBulk` e tamanho de transação.
- Pipeline de CI executando lint, build, testes unitários e integração com serviços Docker.
- Paginação e filtros em `GET /campaigns`; armazenamento do corpo renderizado da mensagem para auditoria.

### 4.3 Evoluções para um ambiente de produção

- Autenticação/autorização, isolamento multi-tenant e segredos gerenciados (não em `.env`).
- Validação de assinatura e origem dos webhooks, além de suporte ao campo de motivo de falha caso o provedor real o envie.
- Circuit Breaker compartilhado (ex.: estado em Redis) ou política de resiliência no nível do serviço, com métricas de estado do circuito.
- PostgreSQL e Redis gerenciados com alta disponibilidade, backups, TLS e réplicas de leitura para consultas; migrations com estratégia de zero-downtime.
- Observabilidade completa: métricas de fila/negócio, tracing, logs correlacionados e alertas sobre fila parada, circuitos abertos e taxa de falhas.
- Processamento particionado/priorizado, limites de vazão por provedor e reexecução segura de falhas definitivas após correção de cadastro.
- Testes de contrato com o provedor real e ambiente de homologação dedicado.
