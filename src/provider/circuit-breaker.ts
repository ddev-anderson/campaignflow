export enum CircuitState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN',
}

export interface CircuitBreakerOptions {
  /** Número de falhas transitórias consecutivas para abrir o circuito. */
  failureThreshold: number;
  /** Tempo em OPEN antes de permitir uma chamada de teste (HALF_OPEN). */
  resetTimeoutMs: number;
  /**
   * Atraso aplicado a chamadas que chegam enquanto outra chamada de teste
   * está em andamento em HALF_OPEN. Default: min(resetTimeoutMs, 1000).
   */
  halfOpenRetryDelayMs?: number;
  /** Relógio injetável para testes. Default: Date.now. */
  now?: () => number;
}

export type CircuitAcquireResult =
  { allowed: true; probe: boolean } | { allowed: false; retryAfterMs: number };

/**
 * Circuit Breaker em memória com três estados.
 *
 * - CLOSED: chamadas permitidas; falhas transitórias consecutivas são contadas.
 * - OPEN: chamadas bloqueadas até resetTimeoutMs; falhas de chamadas antigas
 *   ainda em voo não estendem o período de bloqueio.
 * - HALF_OPEN: exatamente uma chamada de teste é permitida. Sucesso fecha o
 *   circuito; falha reabre por mais resetTimeoutMs.
 */
export class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED; // CLOSED | OPEN | HALF_OPEN
  private consecutiveFailures = 0;                   // falhas transitórias consecutivas
  private openedAt: number | null = null;            // timestamp de quando abriu (Date.now)
  private probeInFlight = false;                     // já existe chamada de teste em HALF_OPEN?

  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly halfOpenRetryDelayMs: number;
  private readonly now: () => number;

  constructor(options: CircuitBreakerOptions) {
    if (!Number.isInteger(options.failureThreshold) || options.failureThreshold < 1) {
      throw new RangeError('failureThreshold must be a positive integer');
    }
    if (!Number.isFinite(options.resetTimeoutMs) || options.resetTimeoutMs < 1) {
      throw new RangeError('resetTimeoutMs must be a number greater than or equal to 1');
    }

    this.failureThreshold = options.failureThreshold;
    this.resetTimeoutMs = options.resetTimeoutMs;
    this.halfOpenRetryDelayMs = Math.max(
      1,
      options.halfOpenRetryDelayMs ?? Math.min(options.resetTimeoutMs, 1000),
    );
    this.now = options.now ?? Date.now;
  }

  getState(): CircuitState {
    return this.state;
  }

  getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  /**
   * Tenta obter permissão para chamar o provedor. Deve ser chamado
   * imediatamente antes da chamada; o resultado precisa ser confirmado com
   * onSuccess() ou onFailure().
   */
  tryAcquire(): CircuitAcquireResult {
    const currentTime = this.now();

    if (this.state === CircuitState.CLOSED) {
      return { allowed: true, probe: false };
    }

    if (this.state === CircuitState.OPEN) {
      const elapsed = currentTime - (this.openedAt ?? currentTime);

      if (elapsed >= this.resetTimeoutMs) {
        this.state = CircuitState.HALF_OPEN;
        this.probeInFlight = true;
        return { allowed: true, probe: true };
      }

      return {
        allowed: false,
        retryAfterMs: Math.max(1, this.resetTimeoutMs - elapsed),
      };
    }

    // HALF_OPEN: apenas uma chamada de teste por vez.
    if (!this.probeInFlight) {
      this.probeInFlight = true;
      return { allowed: true, probe: true };
    }

    return { allowed: false, retryAfterMs: this.halfOpenRetryDelayMs };
  }

  onSuccess(): void {
    this.state = CircuitState.CLOSED;
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.probeInFlight = false;
  }

  onFailure(): void {
    const currentTime = this.now();

    if (this.state === CircuitState.HALF_OPEN) {
      this.open(currentTime);
      return;
    }

    if (this.state === CircuitState.OPEN) {
      // Falha de chamada iniciada antes da abertura: não prolonga o bloqueio.
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.open(currentTime);
    }
  }

  private open(currentTime: number): void {
    this.state = CircuitState.OPEN;
    this.openedAt = currentTime;
    this.probeInFlight = false;
  }
}
