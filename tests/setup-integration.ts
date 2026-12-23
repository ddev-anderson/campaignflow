/**
 * Ambiente isolado dos testes de integração.
 * Executado pelo Jest antes de qualquer import dos módulos da aplicação,
 * garantindo que o ConfigModule carregue estes valores.
 *
 * Pré-requisito: PostgreSQL e Redis locais (docker compose up -d postgres redis).
 * O banco de teste é criado automaticamente pelo helper prepareTestDatabase.
 */
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://campaignflow:campaignflow@localhost:5432/campaignflow_test';
process.env.DB_SSL = 'false';

process.env.REDIS_HOST = process.env.TEST_REDIS_HOST ?? '127.0.0.1';
process.env.REDIS_PORT = process.env.TEST_REDIS_PORT ?? '6379';
process.env.REDIS_PASSWORD = '';
process.env.REDIS_DB = process.env.TEST_REDIS_DB ?? '15';

// Parâmetros acelerados e determinísticos para os cenários de resiliência.
process.env.WORKER_CONCURRENCY = '2';
process.env.MESSAGE_MAX_ATTEMPTS = '3';
process.env.RETRY_BACKOFF_MS = '50';
process.env.QUEUE_RECONCILE_INTERVAL_MS = '600000';
process.env.CIRCUIT_BREAKER_FAILURE_THRESHOLD = '2';
process.env.CIRCUIT_BREAKER_RESET_TIMEOUT_MS = '2000';
process.env.FAKE_FAIL_RATE = '0';
