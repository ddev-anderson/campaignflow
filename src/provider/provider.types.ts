export const FAKE_PROVIDER = Symbol('FAKE_PROVIDER');

export interface ProviderSendInput {
  to: string;
  body: string;
}

export interface ProviderSendResult {
  providerMessageId: string;
}

export interface MessageProvider {
  sendMessage(input: ProviderSendInput): Promise<ProviderSendResult>;
}
