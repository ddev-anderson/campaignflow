import { validateEnv } from '../env.validation';

describe('validateEnv', () => {
  const validEnv = {
    DATABASE_URL: 'postgresql://campaignflow:campaignflow@localhost:5432/campaignflow',
  };

  it('applies defaults and converts numeric values', () => {
    const result = validateEnv({
      ...validEnv,
      PORT: '4000',
      WORKER_CONCURRENCY: '8',
      FAKE_FAIL_RATE: '0.5',
    });

    expect(result.PORT).toBe(4000);
    expect(result.WORKER_CONCURRENCY).toBe(8);
    expect(result.FAKE_FAIL_RATE).toBe(0.5);
    expect(result.REDIS_HOST).toBe('localhost');
    expect(result.REDIS_PORT).toBe(6379);
    expect(result.REDIS_DB).toBe(0);
    expect(result.MESSAGE_MAX_ATTEMPTS).toBe(4);
    expect(result.RETRY_BACKOFF_MS).toBe(1000);
    expect(result.CIRCUIT_BREAKER_FAILURE_THRESHOLD).toBe(5);
    expect(result.CIRCUIT_BREAKER_RESET_TIMEOUT_MS).toBe(30000);
    expect(result.DB_SSL).toBe(false);
    expect(result.QUEUE_RECONCILE_INTERVAL_MS).toBe(5000);
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL is required/);
  });

  it.each([
    ['PORT', '0', /PORT must be an integer/],
    ['PORT', 'abc', /PORT must be an integer/],
    ['WORKER_CONCURRENCY', '0', /WORKER_CONCURRENCY must be an integer/],
    ['MESSAGE_MAX_ATTEMPTS', '1.5', /MESSAGE_MAX_ATTEMPTS must be an integer/],
    ['REDIS_DB', '16', /REDIS_DB must be an integer/],
    ['FAKE_FAIL_RATE', '1.5', /FAKE_FAIL_RATE must be a number/],
    ['DB_SSL', 'maybe', /DB_SSL must be a boolean/],
    ['RETRY_BACKOFF_MS', '-1', /RETRY_BACKOFF_MS must be an integer/],
  ])('rejects invalid %s=%s', (name, value, message) => {
    expect(() => validateEnv({ ...validEnv, [name]: value })).toThrow(message);
  });

  it('collects multiple validation errors in a single message', () => {
    expect(() => validateEnv({ PORT: '0', DB_SSL: 'maybe' })).toThrow(
      /PORT must be an integer.*; DATABASE_URL is required; DB_SSL must be a boolean/,
    );
  });

  it('parses boolean flags', () => {
    expect(validateEnv({ ...validEnv, DB_SSL: 'TRUE' }).DB_SSL).toBe(true);
    expect(validateEnv({ ...validEnv, DB_SSL: '0' }).DB_SSL).toBe(false);
  });
});
