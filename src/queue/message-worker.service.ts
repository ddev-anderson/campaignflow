import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import { getRedisConnectionOptions } from '../config/redis.config';
import { MessageProcessorService } from './message-processor.service';
import { MESSAGE_QUEUE_NAME, SendMessageJobData } from './queue.constants';

@Injectable()
export class MessageWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MessageWorkerService.name);
  private worker?: Worker<SendMessageJobData>;

  constructor(
    private readonly configService: ConfigService,
    private readonly messageProcessor: MessageProcessorService,
  ) {}

  onModuleInit(): void {
    const concurrency = Number(this.configService.get<number>('WORKER_CONCURRENCY', 5));

    this.worker = new Worker<SendMessageJobData>(
      MESSAGE_QUEUE_NAME,
      (job, token) => this.messageProcessor.process(job, token),
      {
        connection: getRedisConnectionOptions(this.configService),
        concurrency,
      },
    );

    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Job ${job?.id ?? 'unknown'} failed: ${error.message}`);
    });

    this.worker.on('error', (error) => {
      this.logger.error(`Worker error: ${error.message}`);
    });

    this.logger.log(
      `Message worker started (queue=${MESSAGE_QUEUE_NAME}, concurrency=${concurrency})`,
    );
  }

  getWorker(): Worker<SendMessageJobData> | undefined {
    return this.worker;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = undefined;
    }
  }
}
