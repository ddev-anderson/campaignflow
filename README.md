# CampaignFlow

API REST em Node.js/NestJS para criar campanhas de mensagens WhatsApp, cadastrar contatos com variáveis dinâmicas, enviar em massa de forma assíncrona com BullMQ e acompanhar o ciclo de vida das mensagens por webhooks e métricas.

**Stack:** NestJS 10 · TypeScript · PostgreSQL 16 · TypeORM 0.3 · Redis 7 · BullMQ 5 · Jest · Swagger · Docker Compose.

<img width="1918" height="869" alt="image" src="https://github.com/user-attachments/assets/840a2579-ceed-4062-b9f2-62e41e3cac8e" />

## 1. O Problema
 
O CampaignFlow precisa permitir que uma empresa crie uma campanha com um template contendo variáveis (`{{nome}}`, `{{pedido}}` etc.), cadastre uma lista de contatos (que costuma vir de planilhas com erros), inicie o disparo e acompanhe cada mensagem.

O ponto central é que o envio **não pode bloquear a requisição HTTP**. O PostgreSQL é a fonte da verdade de todo o estado (campanhas, contatos, mensagens e eventos de webhook). O Redis, com BullMQ, é usado apenas para distribuir e controlar os jobs; o envio real é feito pelo `fakeProvider.js` fornecido, sem alterações.

Fluxo principal:

1. `POST /campaigns` cria a campanha em `draft`.
2. `POST /campaigns/:id/contacts` valida cada contato individualmente e persiste todos, inclusive os inválidos.
3. `POST /campaigns/:id/start` cria uma mensagem `pending` por contato válido (já com o texto final em `body`), muda a campanha para `processing` e publica um job por mensagem.
4. O worker consome os jobs, envia o texto ao provedor com retry e Circuit Breaker e persiste o resultado (`sent` ou `failed`).
5. `POST /webhooks/provider` recebe `delivered`, `read` e `failed`, registra o evento de forma idempotente e atualiza a mensagem sem regressão de status.
6. Métricas e consultas (`/campaigns/:id/metrics` e `/campaigns/:id/messages`) são sempre calculadas no PostgreSQL.

### Regras identificadas

- **Ciclo da campanha:** `draft → processing → completed`.
  - Contatos só podem ser adicionados em `draft` (depois retorna `409`).
  - Iniciar exige ao menos um contato válido (senão `400`, campanha continua `draft`) e não pode ser repetido (inclusive em concorrência: `409`).
  - A campanha vira `completed` quando não restam mensagens `pending` ou `processing`. Webhooks posteriores atualizam apenas as mensagens, sem reabrir a campanha.
- **Contatos:** o lote nunca é interrompido por um contato inválido. Cada contato é salvo com `validationStatus` (`valid`/`invalid`) e `validationError`; inválidos ficam para auditoria, mas não geram mensagens nem jobs.
- **Telefone:** formato `^\+?[1-9]\d{9,14}$` (10 a 15 dígitos, `+` opcional, sem separadores). O telefone válido é normalizado sem `+`.
- **Duplicidade:** telefone normalizado já usado por um contato **válido** da mesma campanha (incluindo o mesmo lote) vira `invalid` com `duplicate_phone`. Contatos inválidos não reservam o telefone.
- **Template e variáveis:** placeholders seguem `\{\{\s*([a-zA-Z0-9_]+)\s*\}\}` (`{{ nome }}` é válido); placeholders malformados são ignorados. Um contato é válido quando possui todas as variáveis obrigatórias com string não vazia ou número finito.
- **Mensagens:** `pending → processing → sent`, além de `delivered`, `read` e `failed`.
  - `failed` ocorre por erro definitivo do provedor, por esgotar tentativas ou por webhook.
  - O texto final renderizado é gravado em `messages.body` no início da campanha e usado em todas as tentativas.
  - `attempts` conta chamadas concluídas ao provedor; adiamentos por Circuit Breaker não incrementam.
- **Falhas do provedor:**
  - HTTP 4xx (exceto 408/429) é definitivo: sem retry, mensagem `failed`.
  - HTTP 5xx, 408, 429, erro de rede ou resposta sem `providerMessageId` são transitórios: retry com backoff exponencial.
  - O `fakeProvider.js` responde `400 invalid_number` para telefones terminados em `0000`, `400 invalid_payload` para payload inválido, `503 provider_unavailable` em `FAKE_FAIL_RATE` (padrão 20%) das chamadas e retorna `{ providerMessageId }` no sucesso.
- **Webhooks:** payload exato `{ event_id, provider_message_id, status }`, com `status ∈ { delivered, read, failed }`.
  - Idempotente por `event_id`: duplicados retornam `200` com `duplicate: true, applied: false`.
  - `sent → delivered → read`; `read` pode chegar antes de `delivered`; `read` e `failed` são terminais; nenhum evento regride o status.
  - `failed` por webhook grava `failureReason = provider_reported_failed`.
  - Mensagem desconhecida retorna `404` e o evento não é registrado.

Códigos de `validationError` (múltiplos são unidos por `; `):

| Código | Situação |
|---|---|
| `missing_phone` | telefone ausente, `null`, vazio ou só espaços |
| `invalid_phone_format` | telefone não é string ou não segue o formato |
| `duplicate_phone` | telefone já usado por contato válido da campanha |
| `invalid_variables` | `variables` existe, mas não é um objeto JSON |
| `missing_variables: nome, pedido` | variável obrigatória ausente, `null` ou vazia |
| `invalid_variable_values: pedido` | valor não é string nem número finito |

### Premissas assumidas

- Telefones terminados em `0000` **passam** na validação de formato de propósito: quem os rejeita com `invalid_number` é o `fakeProvider`.
- Telefone inválido é salvo como texto aparado (até 32 caracteres) para auditoria; telefone ausente é salvo como `NULL`.
- Placeholders repetidos contam uma vez; `{{ nome inválido }}` é tratado como texto literal.
- O payload de webhook não possui motivo de falha; por isso é usado o marcador `provider_reported_failed`.
- Não há autenticação, assinatura de webhook nem validação de DDI/operadora/WhatsApp real, pois o enunciado não define esses requisitos.
- O envio é **at-least-once**: o `fakeProvider` não oferece chave de idempotência por mensagem.

## 2. Decisões e por quê

- **NestJS modular por domínio** (`campaigns`, `messages`, `queue`, `provider`, `webhooks`, `health`, `config`, `common`, `database`), com controllers finos, services pequenos e regras puras em `template.util.ts`, `contact-validator.ts` e `message-status.transitions.ts`. Mantém o código simples, testável e sem camadas cerimoniais.
- **PostgreSQL como fonte da verdade e Redis só como fila.** Métricas são `COUNT`/`GROUP BY` no banco, nunca lidas da fila. `synchronize: false`; o schema vem de migrations versionadas (`InitialSchema` e `AddMessageBody`, que adiciona `body` e preenche mensagens existentes).
- **Transações e locks para consistência.** Cadastro de contatos e início da campanha usam lock pessimista na campanha; webhooks usam transação única com lock da mensagem e unique `event_id`. Índices/constraints no banco protegem os invariantes (telefone válido único por campanha, `event_id` único, `provider_message_id` único).
- **Início assíncrono e resiliente.** O `start` persiste mensagens e texto `body` na transação e só depois publica jobs com `jobId` determinístico (`message-<id>`). Se o Redis falhar nesse intervalo, a API ainda responde `202` com `jobsEnqueued: 0`; um reconciliador periódico busca mensagens `pending` com `queued_at IS NULL` e reenfileira sem duplicar.
- **Worker simples com retry nativo do BullMQ.** O BullMQ cuida de tentativas (4 por padrão) e backoff exponencial (base 1 s). O worker envia o `body` persistido, marca `processing` antes da chamada, persiste `sent`/`failed` com `attempts` e `failureReason`, e converte erros definitivos em `UnrecoverableError`.
- **Circuit Breaker próprio em memória** (~120 linhas, três estados `CLOSED/OPEN/HALF_OPEN`), sem biblioteca adicional. Quando aberto, o job é adiado com `moveToDelayed` + `DelayedError` sem consumir tentativa. É local ao processo — adequado para uma instância; limitação registrada na seção 4.
- **Webhooks transacionais e idempotentes.** Verifica `event_id`, trava a mensagem, calcula a transição, registra o evento e atualiza a mensagem na mesma transação. Concorrência duplicada é resolvida pela unique constraint (`23505` tratado como duplicata); eventos fora de ordem são registrados para auditoria com `applied: false`.
- **Validação em duas camadas.** `ValidationPipe` global (`whitelist`, `forbidNonWhitelisted`, `transform`) rejeita payloads estruturais inválidos; no lote de contatos, regras de negócio são avaliadas contato a contato para não abortar o lote inteiro.
- **Observabilidade mínima e útil.** `GET /health` testa PostgreSQL e Redis; logs via `Logger` do Nest; Swagger em `/docs` com descrições, DTOs de entrada e exemplos de resposta.
- **Testes em dois níveis.** Unitários sem serviços externos (16 suítes, 196 testes) e integração com PostgreSQL/Redis reais isolados (3 suítes, 14 testes), usando o `fakeProvider` real ou mockado conforme o cenário.

## 3. Como rodar o projeto e os testes

### Pré-requisitos

- Docker com Docker Compose v2+ (suficiente para a stack completa).
- Node.js 18+ e npm para rodar/testar fora dos containers.
- Portas livres no host: `3000` (API), `5432` (PostgreSQL), `6379` (Redis) — configuráveis no Compose.

### Subir com Docker Compose

```bash
docker compose up --build
```

O Compose sobe PostgreSQL 16 e Redis 7 com health checks e volumes, aguarda ambos ficarem saudáveis, executa as migrations no entrypoint da API e inicia a aplicação.

- API: `http://localhost:3000`
- Swagger UI: `http://localhost:3000/docs`
- OpenAPI JSON: `http://localhost:3000/docs-json`
- Health: `http://localhost:3000/health`
- Interface front-end: `http://localhost:5173` (após iniciar com `cd front-end && npm start`)

Para uma execução determinística sem falhas transitórias aleatórias do provedor:

```bash
FAKE_FAIL_RATE=0 docker compose up --build
```

Telefones terminados em `0000` continuam falhando com `invalid_number` mesmo com `FAKE_FAIL_RATE=0`.

### Rodar localmente (sem container da API)

```bash
docker compose up -d postgres redis
npm install
cp .env.example .env
npm run migration:run
npm run start:dev
# ou: npm run build && npm run start:prod
```

### Variáveis de ambiente

O `.env.example` documenta todas as variáveis. No Docker Compose os padrões funcionam sem `.env`.

| Variável | Padrão | Descrição |
|---|---|---|
| `DATABASE_URL` | — (obrigatória) | `postgresql://campaignflow:campaignflow@localhost:5432/campaignflow` |
| `DB_SSL` | `false` | Habilita SSL no PostgreSQL |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` / `REDIS_DB` | `localhost` / `6379` / vazio / `0` | Conexão Redis |
| `WORKER_CONCURRENCY` | `5` | Jobs simultâneos no worker |
| `MESSAGE_MAX_ATTEMPTS` | `4` | Tentativas por mensagem (inclui a primeira) |
| `RETRY_BACKOFF_MS` | `1000` | Base do backoff exponencial |
| `QUEUE_RECONCILE_INTERVAL_MS` | `5000` | Intervalo do reconciliador |
| `CIRCUIT_BREAKER_FAILURE_THRESHOLD` | `5` | Falhas transitórias consecutivas para abrir o circuito |
| `CIRCUIT_BREAKER_RESET_TIMEOUT_MS` | `30000` | Tempo em `OPEN` antes do teste em `HALF_OPEN` |
| `FAKE_FAIL_RATE` | `0.2` | Probabilidade de `503` no `fakeProvider.js` |

### Testes

```bash
# Unitários: não precisam de PostgreSQL/Redis
npm test

# Integração: usam PostgreSQL e Redis locais (banco campaignflow_test e Redis DB 15)
docker compose up -d postgres redis
npm run test:integration

# Build e lint
npm run build
npm run lint
```

- `npm test`: 16 suítes / 196 testes unitários (dublês para repositórios, fila e provedor; relógio do Circuit Breaker injetável).
- `npm run test:integration`: 3 suítes / 14 testes com API + worker + reconciliador reais, cobrindo fluxo completo, webhooks e resiliência (retry, Circuit Breaker e mensagens órfãs).
- Os testes de integração **truncam** tabelas e limpam a fila entre cenários; não aponte `TEST_DATABASE_URL` para dados que precise preservar.

### Endpoints

| Método | Rota | Descrição | Respostas |
|---|---|---|---|
| `POST` | `/campaigns` | Cria campanha `draft` | `201`, `400` |
| `GET` | `/campaigns` | Lista campanhas (mais recentes primeiro) | `200` |
| `GET` | `/campaigns/:id` | Detalhe da campanha | `200`, `400`, `404` |
| `POST` | `/campaigns/:id/contacts` | Cadastra lote de contatos | `201`, `400`, `404`, `409` |
| `POST` | `/campaigns/:id/start` | Inicia envio assíncrono | `202`, `400`, `404`, `409` |
| `GET` | `/campaigns/:id/metrics` | Métricas da campanha | `200`, `404` |
| `GET` | `/campaigns/:id/messages` | Lista mensagens (`status`, `page`, `limit`) | `200`, `400`, `404` |
| `GET` | `/campaigns/:id/messages/:messageId` | Detalhe da mensagem (inclui `body`) | `200`, `400`, `404` |
| `POST` | `/webhooks/provider` | Eventos `delivered`, `read`, `failed` do provedor | `200`, `400`, `404` |
| `GET` | `/health` | Saúde da API, PostgreSQL e Redis | `200`, `503` |

### Exemplos de chamadas

#### Criar campanha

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
  "totalContacts": 0
}
```

```bash
export CAMPAIGN_ID="5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60"
```

#### Cadastrar contatos

O lote abaixo tem 2 válidos e 3 inválidos. Maria termina em `0000`: passa na validação, mas falhará no provedor. Os contatos inválidos ficam salvos para auditoria.

```bash
curl -s -X POST http://localhost:3000/campaigns/$CAMPAIGN_ID/contacts \
  -H 'Content-Type: application/json' \
  -d '{
    "contacts": [
      { "phone": "5511999999999", "variables": { "nome": "João", "pedido": "12345" } },
      { "phone": "551199990000",  "variables": { "nome": "Maria", "pedido": "67890" } },
      { "phone": "+5511999999999", "variables": { "nome": "João Duplicado", "pedido": "11111" } },
      { "phone": "123", "variables": { "nome": "Ana", "pedido": "22222" } },
      { "phone": "5511777777777", "variables": { "nome": "Pedro" } }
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
      "phone": "5511999999999",
      "variables": { "nome": "João", "pedido": "12345" },
      "validationStatus": "valid",
      "validationError": null
    }
  ]
}
```

Depois que a campanha é iniciada, um novo envio para este endpoint retorna `409 Conflict`.

#### Iniciar a campanha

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

Iniciar novamente retorna `409`; campanha sem contatos válidos retorna `400`.

#### Acompanhar métricas e mensagens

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
  "messages": { "total": 2, "pending": 0, "processing": 0, "sent": 0, "delivered": 0, "read": 1, "failed": 1 }
}
```

```bash
curl -s "http://localhost:3000/campaigns/$CAMPAIGN_ID/messages?status=failed&page=1&limit=20"
curl -s "http://localhost:3000/campaigns/$CAMPAIGN_ID/messages/6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d"
```

```json
200 OK
{
  "id": "6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d",
  "campaignId": "5f0c7c3e-9a1b-4d2e-8f3a-1b2c3d4e5f60",
  "body": "Olá João, seu pedido 12345 saiu para entrega.",
  "status": "read",
  "attempts": 1,
  "failureReason": null,
  "providerMessageId": "pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f",
  "sentAt": "2026-12-22T18:00:02.100Z",
  "deliveredAt": "2026-12-22T18:00:05.000Z",
  "readAt": "2026-12-22T18:00:08.000Z"
}
```

`status` aceita `pending`, `processing`, `sent`, `delivered`, `read` ou `failed`; `page` padrão `1` e `limit` padrão `20` (máximo `100`).

#### Simular webhook do provedor

Pegue o `providerMessageId` no detalhe ou na listagem de mensagens.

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

- Reenviar o mesmo `event_id` retorna `{ "eventId": "evt_001", "duplicate": true, "applied": false }`.
- `delivered` depois de `read` retorna `duplicate: false, applied: false, status: "read"`.
- `failed` em `sent`/`delivered` grava `failureReason = "provider_reported_failed"`; `read` e `failed` são terminais.

#### Health check

```bash
curl -s http://localhost:3000/health
```

```json
{ "status": "ok", "dependencies": { "postgres": "up", "redis": "up" } }
```

Retorna `503` com `status: "error"` se PostgreSQL ou Redis estiverem indisponíveis.

### Interface front-end

O front-end em [`front-end/`](front-end/README.md) usa HTML, CSS e JavaScript puros, sem build e sem dependências. Com o backend no ar, em outro terminal:

```bash
cd front-end
npm start
```

Depois **abra no navegador: `http://localhost:5173`**.

O servidor local faz proxy de `/campaigns` e `/health` para `http://localhost:3000` (configurável com `API_TARGET`; a porta com `PORT`). Para rodar os testes do front-end:

```bash
npm test           # 32 testes unitários
```

## 4. O que ficou de fora e o que faria com mais tempo ou em produção

### O que ficou de fora

- **Autenticação/autorização e multi-tenant**, assinatura/origem de webhooks e validação de DDI/operadora/WhatsApp real.
- **Operações de campanha:** editar/excluir, cancelar, pausar/retomar, agendar, reenviar manualmente e paginação/filtros no `GET /campaigns`.
- **Controle de vazão:** rate limiting/throughput por campanha ou provedor, filas prioritárias e dead-letter queue com replay.
- **Garantia exactly-once:** o envio é at-least-once; se o worker cair depois de o provedor aceitar e antes de persistir `sent`, a mensagem pode ser reenviada. O `fakeProvider` não possui chave de idempotência.
- **Circuit Breaker distribuído:** o estado fica em memória por processo; múltiplas réplicas teriam circuitos independentes.
- **Reconciliação limitada:** cobre mensagens `pending` com `queued_at IS NULL`. Se o Redis perder jobs já publicados, mensagens `pending` já enfileiradas podem ficar sem job; e uma falha ao atualizar a conclusão da campanha não tem reparo automático.
- **Webhook `failed` genérico:** o contrato não traz motivo, então o registro é `provider_reported_failed`.
- **Observabilidade avançada:** sem métricas Prometheus, tracing distribuído ou correlação de requests; logs e `/health` apenas.
- **Swagger:** entradas possuem schemas completos; respostas usam exemplos declarados, não classes de resposta.

### Com mais tempo

- Idempotência ponta a ponta no envio (contrato do provedor) e outbox/reconciliação mais ampla verificando jobs no Redis e campanhas presas em `processing`.
- Dead-letter queue com endpoint de replay e classificação de erros por código do provedor.
- Rate limiting, testes de carga (ex.: k6) para dimensionar concorrência e enfileiramento em lotes.
- Paginação/filtros em `GET /campaigns`, schemas de resposta no Swagger e pipeline de CI (lint, build, testes unitários e integração).

### Em produção

- Autenticação, autorização, segredos gerenciados, validação de assinatura dos webhooks e suporte ao motivo de falha do provedor real.
- Circuit Breaker compartilhado (ex.: estado em Redis) ou política de resiliência no cliente/serviço.
- PostgreSQL e Redis gerenciados com alta disponibilidade, backups, TLS, réplicas de leitura e migrations sem downtime.
- Observabilidade completa (métricas de fila e negócio, tracing, logs correlacionados e alertas), processamento particionado/prioritizado e testes de contrato com o provedor em homologação.
