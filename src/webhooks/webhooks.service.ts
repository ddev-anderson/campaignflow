import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Message } from '../messages/message.entity';
import { MessageStatus } from '../messages/message.enums';
import { ProviderWebhookDto } from './dto/provider-webhook.dto';
import { resolveWebhookStatusUpdate } from './message-status.transitions';
import { WebhookEvent } from './webhook-event.entity';

export interface ProviderWebhookResult {
  eventId: string;
  duplicate: boolean;
  applied: boolean;
  messageId?: string;
  /** Status resultante da mensagem (após aplicar ou ignorar o evento). */
  status?: MessageStatus;
}

export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const candidate = error as { code?: unknown; driverError?: { code?: unknown } };
  return candidate.code === '23505' || candidate.driverError?.code === '23505';
}

@Injectable()
export class WebhooksService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Processa um evento do provedor em uma única transação:
   * 1. ignora eventId já registrado;
   * 2. localiza e trava a mensagem por providerMessageId;
   * 3. registra o evento (unique em event_id);
   * 4. aplica a transição de status sem regressão.
   *
   * Concorrência:
   * - eventos diferentes para a mesma mensagem são serializados pelo lock da linha;
   * - eventos duplicados concorrentes são resolvidos pela unique constraint
   *   (o perdedor recebe 23505, tem a transação revertida e é tratado como duplicado).
   */
  async handle(dto: ProviderWebhookDto): Promise<ProviderWebhookResult> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const webhookEventRepository = manager.getRepository(WebhookEvent);
        const messageRepository = manager.getRepository(Message);

        const existingEvent = await webhookEventRepository.findOne({
          where: { eventId: dto.event_id },
        });

        if (existingEvent) {
          return {
            eventId: dto.event_id,
            duplicate: true,
            applied: false,
          };
        }

        const message = await messageRepository.findOne({
          where: { providerMessageId: dto.provider_message_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!message) {
          throw new NotFoundException(
            `Message not found for providerMessageId ${dto.provider_message_id}`,
          );
        }

        const receivedAt = new Date();
        const update = resolveWebhookStatusUpdate(message.status, dto.status, receivedAt);

        await webhookEventRepository.insert({
          eventId: dto.event_id,
          providerMessageId: dto.provider_message_id,
          status: dto.status,
          receivedAt,
        });

        if (!update) {
          return {
            eventId: dto.event_id,
            duplicate: false,
            applied: false,
            messageId: message.id,
            status: message.status,
          };
        }

        await messageRepository.update({ id: message.id }, update);

        return {
          eventId: dto.event_id,
          duplicate: false,
          applied: true,
          messageId: message.id,
          status: update.status,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return {
          eventId: dto.event_id,
          duplicate: true,
          applied: false,
        };
      }
      throw error;
    }
  }
}
