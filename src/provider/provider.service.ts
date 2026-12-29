import { Inject, Injectable } from '@nestjs/common';
import { CircuitBreaker, CircuitState } from './circuit-breaker';
import {
  CircuitOpenError,
  errorMessage,
  extractHttpStatus,
  isPermanentHttpStatus,
  ProviderPermanentError,
  ProviderTransientError,
} from './provider.errors';
import {
  FAKE_PROVIDER,
  MessageProvider,
  ProviderSendInput,
  ProviderSendResult,
} from './provider.types';

/**
 * Encapsula a comunicação com o provedor externo. Controllers e worker não
 * acessam o fakeProvider diretamente. Também concentra a classificação de
 * falhas e o controle do Circuit Breaker.
 */
@Injectable()
export class ProviderService {
  constructor(
    @Inject(FAKE_PROVIDER) private readonly provider: MessageProvider,
    private readonly circuitBreaker: CircuitBreaker,
  ) {}

  async sendMessage(input: ProviderSendInput): Promise<ProviderSendResult> {
    const permission = this.circuitBreaker.tryAcquire();

    if (!permission.allowed) {
      throw new CircuitOpenError(permission.retryAfterMs);
    }

    let result: ProviderSendResult;

    try {
      result = await this.provider.sendMessage(input);
    } catch (error) {
      const status = extractHttpStatus(error);
      const message = errorMessage(error);

      if (status !== undefined && isPermanentHttpStatus(status)) {
        // O provedor respondeu: está disponível. O erro é do payload/número.
        this.circuitBreaker.onSuccess();
        throw new ProviderPermanentError(message, status);
      }

      this.circuitBreaker.onFailure(); // linha 51 — 503/rede: falha transitória
      throw new ProviderTransientError(message, status);
    }

    if (
      !result ||
      typeof result.providerMessageId !== 'string' ||
      result.providerMessageId.trim() === ''
    ) {
      // Resposta inválida é tratada como indisponibilidade transitória.
      this.circuitBreaker.onFailure();
      throw new ProviderTransientError('invalid_provider_response');
    }

    this.circuitBreaker.onSuccess();
    return result;
  }

  getCircuitState(): CircuitState {
    return this.circuitBreaker.getState();
  }
}
