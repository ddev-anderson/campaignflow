import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Job, UnrecoverableError } from 'bullmq';
import { In, Repository } from 'typeorm';
import { renderTemplate } from '../common/template.util';
import { Message } from '../messages/message.entity';
import { MessageStatus } from '../messages/message.enums';
import { ProviderService } from '../provider/provider.service';
import { SendMessageJobData } from './queue.constants';

const TERMINAL_STATUSES: ReadonlySet<MessageStatus> = new Set([
  MessageStatus.SENT,
  MessageStatus.DELIVERED,
  MessageStatus.READ,
  MessageStatus.FAILED,
]);

@Injectable()
export class MessageProcessorService {
  private readonly logger = new Logger(MessageProcessorService.name);

  constructor(
    @InjectRepository(Message) private readonly messageRepository: Repository<Message>,
    private readonly providerService: ProviderService,
  ) {}

  async process(job: Job<SendMessageJobData>, _token?: string): Promise<void> {
    const { messageId } = job.data;

    const message = await this.messageRepository.findOne({
      where: { id: messageId },
      relations: { campaign: true, contact: true },
    });

    if (!message) {
      throw new UnrecoverableError(`Message ${messageId} not found`);
    }

    // Jobs duplicados/retardados referentes a mensagens já finalizadas são ignorados.
    if (TERMINAL_STATUSES.has(message.status)) {
      return;
    }

    if (!message.campaign || !message.contact) {
      throw new UnrecoverableError(`Message ${messageId} is missing campaign or contact`);
    }

    const body = renderTemplate(message.campaign.messageTemplate, message.contact.variables ?? {});

    const processingUpdate = await this.messageRepository.update(
      { id: message.id, status: In([MessageStatus.PENDING, MessageStatus.PROCESSING]) },
      { status: MessageStatus.PROCESSING },
    );

    if (processingUpdate.affected === 0) {
      return;
    }

    try {
      const result = await this.providerService.sendMessage({
        to: message.contact.phone ?? '',
        body,
      });

      await this.messageRepository.update(
        { id: message.id, status: MessageStatus.PROCESSING },
        {
          status: MessageStatus.SENT,
          attempts: () => '"attempts" + 1',
          providerMessageId: result.providerMessageId,
          sentAt: new Date(),
          failureReason: null,
        },
      );

      this.logger.debug(`Message ${message.id} sent as ${result.providerMessageId}`);
    } catch (error) {
      const failureReason =
        error instanceof Error && error.message ? error.message : 'unknown_provider_error';

      await this.messageRepository.update(
        { id: message.id, status: MessageStatus.PROCESSING },
        {
          status: MessageStatus.FAILED,
          attempts: () => '"attempts" + 1',
          failureReason,
        },
      );

      this.logger.warn(`Message ${message.id} failed: ${failureReason}`);
      throw error instanceof Error ? error : new Error(failureReason);
    }
  }
}
