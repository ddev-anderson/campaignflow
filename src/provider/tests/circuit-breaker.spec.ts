import { CircuitBreaker, CircuitState } from '../circuit-breaker';

describe('CircuitBreaker', () => {
  let now: number;
  let breaker: CircuitBreaker;

  const createBreaker = (
    overrides: Partial<ConstructorParameters<typeof CircuitBreaker>[0]> = {},
  ) =>
    new CircuitBreaker({
      failureThreshold: 3,
      resetTimeoutMs: 1000,
      halfOpenRetryDelayMs: 250,
      now: () => now,
      ...overrides,
    });

  const trip = (cb: CircuitBreaker = breaker, times = 3) => {
    for (let index = 0; index < times; index += 1) {
      cb.onFailure();
    }
  };

  beforeEach(() => {
    now = 10_000;
    breaker = createBreaker();
  });

  it('validates constructor options', () => {
    expect(() => createBreaker({ failureThreshold: 0 })).toThrow(RangeError);
    expect(() => createBreaker({ failureThreshold: 1.5 })).toThrow(RangeError);
    expect(() => createBreaker({ resetTimeoutMs: 0 })).toThrow(RangeError);
    expect(() => createBreaker({ resetTimeoutMs: Number.NaN })).toThrow(RangeError);
  });

  it('starts CLOSED and allows calls', () => {
    expect(breaker.getState()).toBe(CircuitState.CLOSED);
    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: false });
  });

  it('stays CLOSED below the failure threshold and opens when it is reached', () => {
    breaker.onFailure();
    breaker.onFailure();

    expect(breaker.getState()).toBe(CircuitState.CLOSED);
    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: false });

    breaker.onFailure();

    expect(breaker.getState()).toBe(CircuitState.OPEN);
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 1000 });
  });

  it('resets the consecutive failure counter after a success', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onSuccess();
    breaker.onFailure();
    breaker.onFailure();

    expect(breaker.getState()).toBe(CircuitState.CLOSED);
    expect(breaker.getConsecutiveFailures()).toBe(2);

    breaker.onFailure();
    expect(breaker.getState()).toBe(CircuitState.OPEN);
  });

  it('reports the remaining time while OPEN', () => {
    trip();

    now += 400;
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 600 });

    now += 599;
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 1 });
  });

  it('moves to HALF_OPEN after resetTimeoutMs and allows only one probe at a time', () => {
    trip();

    now += 1000;

    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: true });
    expect(breaker.getState()).toBe(CircuitState.HALF_OPEN);

    // Outras chamadas ficam bloqueadas enquanto o probe está em andamento.
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 250 });
  });

  it('closes the circuit after a successful probe', () => {
    trip();
    now += 1000;
    breaker.tryAcquire();

    breaker.onSuccess();

    expect(breaker.getState()).toBe(CircuitState.CLOSED);
    expect(breaker.getConsecutiveFailures()).toBe(0);
    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: false });

    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe(CircuitState.CLOSED);
  });

  it('reopens the circuit for a full reset timeout when the probe fails', () => {
    trip();
    now += 1000;
    breaker.tryAcquire();

    now = 12_000;
    breaker.onFailure();

    expect(breaker.getState()).toBe(CircuitState.OPEN);
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 1000 });

    now = 12_999;
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 1 });

    now = 13_000;
    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: true });
  });

  it('does not extend the open window when older in-flight calls fail', () => {
    trip();

    now = 10_400;
    breaker.onFailure();

    now = 10_999;
    expect(breaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 1 });

    now = 11_000;
    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: true });
  });

  it('closes the circuit if an older in-flight call succeeds while OPEN', () => {
    trip();

    now = 10_500;
    breaker.onSuccess();

    expect(breaker.getState()).toBe(CircuitState.CLOSED);
    expect(breaker.tryAcquire()).toEqual({ allowed: true, probe: false });
  });

  it('defaults the half-open retry delay to min(resetTimeoutMs, 1000)', () => {
    const longTimeoutBreaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 5000,
      now: () => now,
    });
    const shortTimeoutBreaker = new CircuitBreaker({
      failureThreshold: 1,
      resetTimeoutMs: 300,
      now: () => now,
    });

    longTimeoutBreaker.onFailure();
    shortTimeoutBreaker.onFailure();
    now += 5000;

    expect(longTimeoutBreaker.tryAcquire()).toEqual({ allowed: true, probe: true });
    expect(longTimeoutBreaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 1000 });

    now += 300;
    expect(shortTimeoutBreaker.tryAcquire()).toEqual({ allowed: true, probe: true });
    expect(shortTimeoutBreaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 300 });
  });
});
