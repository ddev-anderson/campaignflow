import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { JobsOptions, Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { getRedisConnectionOptions } from '../config/redis.config';
import { Message } from '../messages/message.entity';
import {
  buildMessageJobId,
  MESSAGE_QUEUE_NAME,
  SEND_MESSAGE_JOB_NAME,
  SendMessageJobData,
} from './queue.constants';

/**
 * Opções padrão dos jobs. Retry e backoff são delegados ao BullMQ (tentativas
 * nativas), sem mecanismo de retry paralelo na aplicação.
 */
export function buildDefaultJobOptions(configService: ConfigService): JobsOptions {
  const attempts = Math.max(1, Number(configService.get<number>('MESSAGE_MAX_ATTEMPTS', 4)));
  const backoffDelay = Math.max(1, Number(configService.get<number>('RETRY_BACKOFF_MS', 1000)));

  return {
    attempts,
    backoff: { type: 'exponential', delay: backoffDelay },
    removeOnComplete: true,
    removeOnFail: { count: 1000 },
  };
}

@Injectable()
export class MessageQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MessageQueueService.name);
  private queue?: Queue<SendMessageJobData>;

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(Message) private readonly messageRepository: Repository<Message>,
  ) {}

  onModuleInit(): void {
    this.queue = new Queue<SendMessageJobData>(MESSAGE_QUEUE_NAME, {
      connection: getRedisConnectionOptions(this.configService),
      defaultJobOptions: buildDefaultJobOptions(this.configService),
    });

    this.queue.on('error', (error: Error) => {
      this.logger.error(`Queue error: ${error.message}`);
    });
  }

  getQueue(): Queue<SendMessageJobData> {
    if (!this.queue) {
      throw new Error('Message queue has not been initialized');
    }
    return this.queue;
  }

  /**
   * Adiciona um job individual por mensagem e marca queuedAt somente depois
   * que o BullMQ confirmou a publicação. O jobId determinístico torna a
   * operação idempotente, permitindo que o reconciliador reexecute este
   * método com segurança após uma falha entre o commit e a fila.
   */
  async enqueueMessages(messageIds: string[]): Promise<number> {
    if (messageIds.length === 0) {
      return 0;
    }

    const queue = this.getQueue();
    const jobs = messageIds.map((messageId) => ({
      name: SEND_MESSAGE_JOB_NAME,
      data: { messageId },
      opts: { jobId: buildMessageJobId(messageId) },
    }));

    await queue.addBulk(jobs);

    await this.messageRepository
      .createQueryBuilder()
      .update(Message)
      .set({ queuedAt: new Date() })
      .where('id IN (:...messageIds)', { messageIds })
      .andWhere('queued_at IS NULL')
      .execute();

    return messageIds.length;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue) {
      await this.queue.close();
      this.queue = undefined;
    }
  }
}
