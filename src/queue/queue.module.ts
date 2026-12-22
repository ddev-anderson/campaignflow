import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Message } from '../messages/message.entity';
import { ProviderModule } from '../provider/provider.module';
import { MessageProcessorService } from './message-processor.service';
import { MessageQueueService } from './message-queue.service';
import { MessageWorkerService } from './message-worker.service';
import { QueueReconcilerService } from './queue-reconciler.service';

@Module({
  imports: [TypeOrmModule.forFeature([Message]), ProviderModule],
  providers: [
    MessageQueueService,
    MessageProcessorService,
    MessageWorkerService,
    QueueReconcilerService,
  ],
  exports: [MessageQueueService],
})
export class QueueModule {}
