import { MessageStatus } from '../messages/message.enums';
import { WebhookEventStatus } from './webhook-event-status.enum';

/**
 * Marcador interno usado quando o provedor reporta failed sem detalhar o motivo.
 * O payload obrigatório do webhook não possui campo de razão de falha.
 */
export const PROVIDER_REPORTED_FAILED_REASON = 'provider_reported_failed';

export interface WebhookStatusUpdate {
  status: MessageStatus.DELIVERED | MessageStatus.READ | MessageStatus.FAILED;
  deliveredAt?: Date;
  readAt?: Date;
  failureReason?: string;
}

/**
 * Resolve o efeito de um evento de webhook sobre o status persistido.
 *
 * Regras:
 * - Progressão normal: sent -> delivered -> read.
 * - read pode chegar antes de delivered e leva a mensagem direto para read.
 * - delivered/read nunca regridem uma mensagem já em read.
 * - failed é terminal e prevalece sobre sent/delivered.
 * - read e failed são terminais: uma vez nesses estados, nenhum evento altera a mensagem.
 * - Eventos recebidos em pending/processing são ignorados (não há providerMessageId válido nesses estados).
 */
export function resolveWebhookStatusUpdate(
  current: MessageStatus,
  incoming: WebhookEventStatus,
  receivedAt: Date,
): WebhookStatusUpdate | null {
  if (current === MessageStatus.READ || current === MessageStatus.FAILED) {
    return null;
  }

  if (incoming === WebhookEventStatus.DELIVERED) {
    if (current === MessageStatus.SENT) {
      return { status: MessageStatus.DELIVERED, deliveredAt: receivedAt };
    }
    return null;
  }

  if (incoming === WebhookEventStatus.READ) {
    if (current === MessageStatus.SENT || current === MessageStatus.DELIVERED) {
      return { status: MessageStatus.READ, readAt: receivedAt };
    }
    return null;
  }

  if (incoming === WebhookEventStatus.FAILED) {
    if (current === MessageStatus.SENT || current === MessageStatus.DELIVERED) {
      return { status: MessageStatus.FAILED, failureReason: PROVIDER_REPORTED_FAILED_REASON };
    }
    return null;
  }

  return null;
}
