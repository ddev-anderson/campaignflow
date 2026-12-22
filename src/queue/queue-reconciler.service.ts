import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Message } from '../messages/message.entity';
import { MessageStatus } from '../messages/message.enums';
import { MessageQueueService } from './message-queue.service';

const RECONCILE_BATCH_SIZE = 500;

/**
 * Rede de segurança para a lacuna transacional entre PostgreSQL e Redis.
 *
 * O início da campanha persiste as mensagens e, após o commit, tenta publicar
 * os jobs. Se o processo cair ou o Redis falhar nesse intervalo, as mensagens
 * ficam com status pending e queuedAt nulo. Este reconciliador as encontra e
 * reenfileira com o mesmo jobId determinístico, sem duplicar jobs.
 */
@Injectable()
export class QueueReconcilerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueReconcilerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    @InjectRepository(Message) private readonly messageRepository: Repository<Message>,
    private readonly messageQueueService: MessageQueueService,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit(): void {
    const intervalMs = Number(this.configService.get<number>('QUEUE_RECONCILE_INTERVAL_MS', 5000));

    this.timer = setInterval(() => {
      void this.reconcile();
    }, intervalMs);
    this.timer.unref?.();

    void this.reconcile();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async reconcile(): Promise<number> {
    if (this.running) {
      return 0;
    }

    this.running = true;
    let totalEnqueued = 0;

    try {
      // Processa em lotes até não restarem mensagens pendentes sem job confirmado.
      for (;;) {
        const pendingMessages = await this.messageRepository.find({
          where: { status: MessageStatus.PENDING, queuedAt: IsNull() },
          select: { id: true },
          order: { createdAt: 'ASC' },
          take: RECONCILE_BATCH_SIZE,
        });

        if (pendingMessages.length === 0) {
          break;
        }

        const enqueued = await this.messageQueueService.enqueueMessages(
          pendingMessages.map((message) => message.id),
        );
        totalEnqueued += enqueued;

        if (enqueued === 0) {
          break;
        }
      }
    } catch (error) {
      this.logger.error(
        `Queue reconciliation failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }

    return totalEnqueued;
  }
}
