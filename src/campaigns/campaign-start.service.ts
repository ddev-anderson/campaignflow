import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { renderTemplate } from '../common/template.util';
import { Message } from '../messages/message.entity';
import { MessageStatus } from '../messages/message.enums';
import { MessageQueueService } from '../queue/message-queue.service';
import { Campaign } from './campaign.entity';
import { CampaignStatus, ContactValidationStatus } from './campaign.enums';
import { Contact } from './contact.entity';

export interface StartCampaignResponse {
  campaignId: string;
  status: CampaignStatus;
  totalContacts: number;
  validContacts: number;
  messagesCreated: number;
  jobsEnqueued: number;
}

@Injectable()
export class CampaignStartService {
  private readonly logger = new Logger(CampaignStartService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly messageQueueService: MessageQueueService,
  ) {}

  /**
   * Inicia a campanha de forma atômica no PostgreSQL:
   * - adquire lock da campanha (impede início concorrente e cadastro simultâneo);
   * - cria uma mensagem pendente por contato válido;
   * - muda o status para processing.
   *
   * A publicação na fila ocorre após o commit. Se falhar, as mensagens
   * permanecem pending com queuedAt nulo e o reconciliador as enfileira depois.
   */
  async start(campaignId: string): Promise<StartCampaignResponse> {
    this.logger.log(`Starting campaign ${campaignId}`);

    const result = await this.dataSource.transaction(async (manager) => {
      const campaignRepository = manager.getRepository(Campaign);
      const contactRepository = manager.getRepository(Contact);
      const messageRepository = manager.getRepository(Message);

      const campaign = await campaignRepository.findOne({
        where: { id: campaignId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!campaign) {
        throw new NotFoundException(`Campaign ${campaignId} not found`);
      }

      if (campaign.status !== CampaignStatus.DRAFT) {
        throw new ConflictException('Campaign has already been started');
      }

      const contacts = await contactRepository.find({
        where: { campaignId },
        order: { createdAt: 'ASC', id: 'ASC' },
      });

      const validContacts = contacts.filter(
        (contact) => contact.validationStatus === ContactValidationStatus.VALID,
      );

      if (validContacts.length === 0) {
        throw new BadRequestException('Campaign has no valid contacts to send');
      }

      const messages = validContacts.map((contact) =>
        messageRepository.create({
          campaignId,
          contactId: contact.id,
          body: renderTemplate(campaign.messageTemplate, contact.variables ?? {}),
          status: MessageStatus.PENDING,
          attempts: 0,
        }),
      );

      const savedMessages = await messageRepository.save(messages, { chunk: 500 });

      campaign.status = CampaignStatus.PROCESSING;
      campaign.totalContacts = contacts.length;
      await campaignRepository.save(campaign);

      return {
        totalContacts: contacts.length,
        validContacts: validContacts.length,
        messageIds: savedMessages.map((message) => message.id),
      };
    });

    let jobsEnqueued = 0;
    try {
      jobsEnqueued = await this.messageQueueService.enqueueMessages(result.messageIds);
    } catch (error) {
      this.logger.warn(
        `Campaign ${campaignId} was started, but enqueueing jobs failed. ` +
          `The reconciler will enqueue them later. Cause: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
      );
    }

    this.logger.log(
      `Campaign ${campaignId} started: ${result.messageIds.length} messages created, ` +
        `${jobsEnqueued} jobs enqueued`,
    );

    return {
      campaignId,
      status: CampaignStatus.PROCESSING,
      totalContacts: result.totalContacts,
      validContacts: result.validContacts,
      messagesCreated: result.messageIds.length,
      jobsEnqueued,
    };
  }
}
