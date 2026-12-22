import { Inject, Injectable } from '@nestjs/common';
import {
  FAKE_PROVIDER,
  MessageProvider,
  ProviderSendInput,
  ProviderSendResult,
} from './provider.types';

/**
 * Encapsula a comunicação com o provedor externo. Controllers e worker não
 * acessam o fakeProvider diretamente.
 */
@Injectable()
export class ProviderService {
  constructor(@Inject(FAKE_PROVIDER) private readonly provider: MessageProvider) {}

  async sendMessage(input: ProviderSendInput): Promise<ProviderSendResult> {
    const result = await this.provider.sendMessage(input);

    if (
      !result ||
      typeof result.providerMessageId !== 'string' ||
      result.providerMessageId.trim() === ''
    ) {
      throw new Error('invalid_provider_response');
    }

    return result;
  }
}
