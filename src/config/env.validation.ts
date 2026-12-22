type RawEnv = Record<string, unknown>;

const DEFAULTS = {
  NODE_ENV: 'development',
  PORT: 3000,
  DB_SSL: false,
  REDIS_HOST: 'localhost',
  REDIS_PORT: 6379,
  REDIS_PASSWORD: '',
  REDIS_DB: 0,
  WORKER_CONCURRENCY: 5,
  MESSAGE_MAX_ATTEMPTS: 4,
  RETRY_BACKOFF_MS: 1000,
  QUEUE_RECONCILE_INTERVAL_MS: 5000,
  CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
  CIRCUIT_BREAKER_RESET_TIMEOUT_MS: 30000,
  FAKE_FAIL_RATE: 0.2,
} as const;

interface IntOptions {
  name: string;
  defaultValue: number;
  min: number;
  max: number;
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function parseIntValue(raw: RawEnv, options: IntOptions, errors: string[]): number {
  const { name, defaultValue, min, max } = options;
  const value = raw[name];
  if (isBlank(value)) {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    errors.push(`${name} must be an integer between ${min} and ${max}`);
    return defaultValue;
  }
  return parsed;
}

function parseNumberValue(
  raw: RawEnv,
  name: string,
  defaultValue: number,
  min: number,
  max: number,
  errors: string[],
): number {
  const value = raw[name];
  if (isBlank(value)) {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    errors.push(`${name} must be a number between ${min} and ${max}`);
    return defaultValue;
  }
  return parsed;
}

function parseBooleanValue(
  raw: RawEnv,
  name: string,
  defaultValue: boolean,
  errors: string[],
): boolean {
  const value = raw[name];
  if (isBlank(value)) {
    return defaultValue;
  }

  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }

  errors.push(`${name} must be a boolean (true/false)`);
  return defaultValue;
}

function parseStringValue(
  raw: RawEnv,
  name: string,
  defaultValue: string,
  errors: string[],
  required = false,
): string {
  const value = raw[name];
  if (isBlank(value)) {
    if (required) {
      errors.push(`${name} is required`);
    }
    return defaultValue;
  }
  return String(value).trim();
}

/**
 * Valida e normaliza as variáveis de ambiente usadas pela aplicação.
 * Executado pelo ConfigModule antes da inicialização dos módulos.
 */
export function validateEnv(raw: RawEnv): Record<string, unknown> {
  const errors: string[] = [];

  const env: Record<string, unknown> = {
    ...raw,
    NODE_ENV: parseStringValue(raw, 'NODE_ENV', DEFAULTS.NODE_ENV, errors),
    PORT: parseIntValue(
      raw,
      { name: 'PORT', defaultValue: DEFAULTS.PORT, min: 1, max: 65535 },
      errors,
    ),
    DATABASE_URL: parseStringValue(raw, 'DATABASE_URL', '', errors, true),
    DB_SSL: parseBooleanValue(raw, 'DB_SSL', DEFAULTS.DB_SSL, errors),
    REDIS_HOST: parseStringValue(raw, 'REDIS_HOST', DEFAULTS.REDIS_HOST, errors),
    REDIS_PORT: parseIntValue(
      raw,
      { name: 'REDIS_PORT', defaultValue: DEFAULTS.REDIS_PORT, min: 1, max: 65535 },
      errors,
    ),
    REDIS_PASSWORD: parseStringValue(raw, 'REDIS_PASSWORD', DEFAULTS.REDIS_PASSWORD, errors),
    REDIS_DB: parseIntValue(
      raw,
      { name: 'REDIS_DB', defaultValue: DEFAULTS.REDIS_DB, min: 0, max: 15 },
      errors,
    ),
    WORKER_CONCURRENCY: parseIntValue(
      raw,
      {
        name: 'WORKER_CONCURRENCY',
        defaultValue: DEFAULTS.WORKER_CONCURRENCY,
        min: 1,
        max: 100,
      },
      errors,
    ),
    MESSAGE_MAX_ATTEMPTS: parseIntValue(
      raw,
      {
        name: 'MESSAGE_MAX_ATTEMPTS',
        defaultValue: DEFAULTS.MESSAGE_MAX_ATTEMPTS,
        min: 1,
        max: 20,
      },
      errors,
    ),
    RETRY_BACKOFF_MS: parseIntValue(
      raw,
      {
        name: 'RETRY_BACKOFF_MS',
        defaultValue: DEFAULTS.RETRY_BACKOFF_MS,
        min: 1,
        max: 600000,
      },
      errors,
    ),
    QUEUE_RECONCILE_INTERVAL_MS: parseIntValue(
      raw,
      {
        name: 'QUEUE_RECONCILE_INTERVAL_MS',
        defaultValue: DEFAULTS.QUEUE_RECONCILE_INTERVAL_MS,
        min: 50,
        max: 3600000,
      },
      errors,
    ),
    CIRCUIT_BREAKER_FAILURE_THRESHOLD: parseIntValue(
      raw,
      {
        name: 'CIRCUIT_BREAKER_FAILURE_THRESHOLD',
        defaultValue: DEFAULTS.CIRCUIT_BREAKER_FAILURE_THRESHOLD,
        min: 1,
        max: 10000,
      },
      errors,
    ),
    CIRCUIT_BREAKER_RESET_TIMEOUT_MS: parseIntValue(
      raw,
      {
        name: 'CIRCUIT_BREAKER_RESET_TIMEOUT_MS',
        defaultValue: DEFAULTS.CIRCUIT_BREAKER_RESET_TIMEOUT_MS,
        min: 1,
        max: 3600000,
      },
      errors,
    ),
    FAKE_FAIL_RATE: parseNumberValue(raw, 'FAKE_FAIL_RATE', DEFAULTS.FAKE_FAIL_RATE, 0, 1, errors),
  };

  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration: ${errors.join('; ')}`);
  }

  return env;
}
