/**
 * Erro definitivo do provedor (ex.: 400 invalid_number / invalid_payload).
 * Não deve ser repetido.
 */
export class ProviderPermanentError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderPermanentError';
    this.status = status;
  }
}

/**
 * Erro transitório do provedor (ex.: 503, 429, timeout, falha de rede).
 * Pode ser repetido com backoff.
 */
export class ProviderTransientError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderTransientError';
    this.status = status;
  }
}

/**
 * Circuito aberto (ou com uma chamada de teste já em andamento em HALF_OPEN).
 * O job deve ser adiado sem consumir tentativas.
 */
export class CircuitOpenError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super('circuit_open');
    this.name = 'CircuitOpenError';
    this.retryAfterMs = retryAfterMs;
  }
}

export function extractHttpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return undefined;
  }

  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}

/**
 * 4xx são erros definitivos, exceto 408 (timeout) e 429 (rate limit), que
 * são transitórios. 5xx e erros sem status (rede) também são transitórios.
 */
export function isPermanentHttpStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '') {
    return error.message;
  }
  if (typeof error === 'string' && error.trim() !== '') {
    return error;
  }
  return 'provider_error';
}
