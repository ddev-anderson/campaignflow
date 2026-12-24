import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { In, Repository } from 'typeorm';
import { renderTemplate } from '../common/template.util';
import { Message } from '../messages/message.entity';
import { MessageStatus } from '../messages/message.enums';
import { CircuitOpenError, ProviderPermanentError } from '../provider/provider.errors';
import { ProviderService } from '../provider/provider.service';
import { ProviderSendResult } from '../provider/provider.types';
import { CampaignProgressService } from './campaign-progress.service';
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
    private readonly campaignProgressService: CampaignProgressService,
  ) {}

  async process(job: Job<SendMessageJobData>, token?: string): Promise<void> {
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

    const body =
      message.body ??
      renderTemplate(message.campaign.messageTemplate, message.contact.variables ?? {});

    const processingUpdate = await this.messageRepository.update(
      { id: message.id, status: In([MessageStatus.PENDING, MessageStatus.PROCESSING]) },
      { status: MessageStatus.PROCESSING },
    );

    if (processingUpdate.affected === 0) {
      return;
    }

    let result: ProviderSendResult;

    try {
      result = await this.providerService.sendMessage({
        to: message.contact.phone ?? '',
        body,
      });
    } catch (error) {
      return this.handleProviderFailure(job, token, message.id, message.campaignId, error);
    }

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
    await this.tryCompleteCampaign(message.campaignId);
  }

  private async tryCompleteCampaign(campaignId: string): Promise<void> {
    try {
      await this.campaignProgressService.completeIfFinished(campaignId);
    } catch (error) {
      // Não deixa uma falha secundária de acompanhamento provocar reenvio da mensagem.
      this.logger.warn(
        `Could not update campaign ${campaignId} completion status: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async handleProviderFailure(
    job: Job<SendMessageJobData>,
    token: string | undefined,
    messageId: string,
    campaignId: string,
    error: unknown,
  ): Promise<never> {
    // Circuito aberto: nenhuma chamada foi feita ao provedor, então a tentativa
    // não é consumida. O job é movido para delayed manualmente no BullMQ.
    if (error instanceof CircuitOpenError) {
      await this.messageRepository.update(
        { id: messageId, status: MessageStatus.PROCESSING },
        { status: MessageStatus.PENDING },
      );

      if (!token) {
        throw error;
      }

      const delayMs = Math.max(1, Math.ceil(error.retryAfterMs));
      await job.moveToDelayed(Date.now() + delayMs, token);
      throw new DelayedError();
    }

    const failureReason =
      error instanceof Error && error.message.trim() !== ''
        ? error.message
        : 'unknown_provider_error';

    // Erro permanente: registra a falha e impede novas tentativas no BullMQ.
    if (error instanceof ProviderPermanentError || error instanceof UnrecoverableError) {
      await this.messageRepository.update(
        { id: messageId, status: MessageStatus.PROCESSING },
        {
          status: MessageStatus.FAILED,
          attempts: () => '"attempts" + 1',
          failureReason,
        },
      );

      this.logger.warn(`Message ${messageId} permanently failed: ${failureReason}`);
      await this.tryCompleteCampaign(campaignId);
      throw new UnrecoverableError(failureReason);
    }

    // Erro transitório (ou inesperado): o BullMQ controla tentativas e backoff.
    const maxAttempts = Math.max(1, Number(job.opts.attempts ?? 1));
    const currentAttempt = job.attemptsMade + 1;
    const isLastAttempt = currentAttempt >= maxAttempts;

    await this.messageRepository.update(
      { id: messageId, status: MessageStatus.PROCESSING },
      {
        status: isLastAttempt ? MessageStatus.FAILED : MessageStatus.PENDING,
        attempts: () => '"attempts" + 1',
        failureReason,
      },
    );

    this.logger.warn(
      `Message ${messageId} attempt ${currentAttempt}/${maxAttempts} failed: ${failureReason}` +
        (isLastAttempt ? ' (no retries left)' : ''),
    );

    if (isLastAttempt) {
      await this.tryCompleteCampaign(campaignId);
    }

    throw error instanceof Error ? error : new Error(failureReason);
  }
}
