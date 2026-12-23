import { CircuitBreaker, CircuitState } from '../circuit-breaker';
import {
  CircuitOpenError,
  ProviderPermanentError,
  ProviderTransientError,
} from '../provider.errors';
import { ProviderService } from '../provider.service';
import { MessageProvider } from '../provider.types';

describe('ProviderService', () => {
  let now: number;
  let circuitBreaker: CircuitBreaker;
  let provider: { sendMessage: jest.Mock };
  let service: ProviderService;

  const input = { to: '5511999999999', body: 'Olá João' };

  const providerError = (status: number, message: string): Error => {
    const error = new Error(message) as Error & { status: number };
    error.status = status;
    return error;
  };

  beforeEach(() => {
    now = 100_000;
    circuitBreaker = new CircuitBreaker({
      failureThreshold: 2,
      resetTimeoutMs: 5000,
      now: () => now,
    });
    provider = { sendMessage: jest.fn() };
    service = new ProviderService(provider as unknown as MessageProvider, circuitBreaker);
  });

  it('returns the provider result on success and keeps the circuit closed', async () => {
    provider.sendMessage.mockResolvedValue({ providerMessageId: 'pm_1' });

    await expect(service.sendMessage(input)).resolves.toEqual({ providerMessageId: 'pm_1' });
    expect(provider.sendMessage).toHaveBeenCalledWith(input);
    expect(circuitBreaker.getState()).toBe(CircuitState.CLOSED);
  });

  it('classifies 503 as transient, opens the circuit after the threshold and blocks further calls', async () => {
    provider.sendMessage.mockRejectedValue(providerError(503, 'provider_unavailable'));

    await expect(service.sendMessage(input)).rejects.toMatchObject({
      name: 'ProviderTransientError',
      message: 'provider_unavailable',
      status: 503,
    });
    expect(circuitBreaker.getState()).toBe(CircuitState.CLOSED);

    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
    expect(circuitBreaker.getState()).toBe(CircuitState.OPEN);

    await expect(service.sendMessage(input)).rejects.toMatchObject({
      name: 'CircuitOpenError',
      retryAfterMs: 5000,
    });
    expect(provider.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('classifies network errors without HTTP status as transient', async () => {
    provider.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(service.sendMessage(input)).rejects.toMatchObject({
      name: 'ProviderTransientError',
      message: 'connect ECONNREFUSED',
      status: undefined,
    });
    expect(circuitBreaker.getConsecutiveFailures()).toBe(1);
  });

  it.each([500, 502, 503, 504, 408, 429])(
    'treats HTTP %i as a transient failure that counts toward the circuit breaker',
    async (status) => {
      provider.sendMessage.mockRejectedValue(providerError(status, `http_${status}`));

      await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
      expect(circuitBreaker.getConsecutiveFailures()).toBe(1);
    },
  );

  it.each([400, 401, 403, 404, 422])(
    'treats HTTP %i as a permanent failure that does not trip the circuit breaker',
    async (status) => {
      provider.sendMessage.mockRejectedValue(providerError(status, `http_${status}`));

      await expect(service.sendMessage(input)).rejects.toMatchObject({
        name: 'ProviderPermanentError',
        status,
        message: `http_${status}`,
      });

      expect(circuitBreaker.getState()).toBe(CircuitState.CLOSED);
      expect(circuitBreaker.getConsecutiveFailures()).toBe(0);
    },
  );

  it('never opens the circuit for repeated permanent errors such as invalid_number', async () => {
    provider.sendMessage.mockRejectedValue(providerError(400, 'invalid_number'));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderPermanentError);
    }

    expect(provider.sendMessage).toHaveBeenCalledTimes(5);
    expect(circuitBreaker.getState()).toBe(CircuitState.CLOSED);
  });

  it.each([
    ['null', null],
    ['empty object', {}],
    ['empty string id', { providerMessageId: '' }],
    ['blank id', { providerMessageId: '   ' }],
    ['non-string id', { providerMessageId: 123 }],
  ])('treats a malformed provider response (%s) as transient', async (_label, response) => {
    provider.sendMessage.mockResolvedValue(response);

    await expect(service.sendMessage(input)).rejects.toMatchObject({
      name: 'ProviderTransientError',
      message: 'invalid_provider_response',
    });

    provider.sendMessage.mockResolvedValue(response);
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
    expect(circuitBreaker.getState()).toBe(CircuitState.OPEN);
  });

  it('uses a default failure reason when the provider rejects with a non-Error value', async () => {
    provider.sendMessage.mockRejectedValue('unexpected');

    await expect(service.sendMessage(input)).rejects.toMatchObject({
      name: 'ProviderTransientError',
      message: 'unexpected',
    });
  });

  it('allows a probe after the reset timeout and closes the circuit on success', async () => {
    provider.sendMessage.mockRejectedValue(providerError(503, 'provider_unavailable'));
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);

    now += 5000;
    provider.sendMessage.mockResolvedValue({ providerMessageId: 'pm_recovered' });

    await expect(service.sendMessage(input)).resolves.toEqual({
      providerMessageId: 'pm_recovered',
    });
    expect(circuitBreaker.getState()).toBe(CircuitState.CLOSED);
  });

  it('reopens the circuit when the half-open probe fails', async () => {
    provider.sendMessage.mockRejectedValue(providerError(503, 'provider_unavailable'));
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);

    now += 5000;
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
    expect(circuitBreaker.getState()).toBe(CircuitState.OPEN);
    expect(circuitBreaker.tryAcquire()).toEqual({ allowed: false, retryAfterMs: 5000 });
  });

  it('closes the circuit when a half-open probe reaches the provider with a permanent error', async () => {
    provider.sendMessage.mockRejectedValue(providerError(503, 'provider_unavailable'));
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);
    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderTransientError);

    now += 5000;
    provider.sendMessage.mockRejectedValue(providerError(400, 'invalid_number'));

    await expect(service.sendMessage(input)).rejects.toBeInstanceOf(ProviderPermanentError);
    expect(circuitBreaker.getState()).toBe(CircuitState.CLOSED);
  });

  it('reports the circuit state', () => {
    expect(service.getCircuitState()).toBe(CircuitState.CLOSED);
    circuitBreaker.onFailure();
    circuitBreaker.onFailure();
    expect(service.getCircuitState()).toBe(CircuitState.OPEN);
    expect(new CircuitOpenError(10).retryAfterMs).toBe(10);
  });
});
