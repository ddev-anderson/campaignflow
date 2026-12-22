import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { Message } from '../messages/message.entity';
import { ProviderModule } from '../provider/provider.module';
import { CampaignProgressService } from './campaign-progress.service';
import { MessageProcessorService } from './message-processor.service';
import { MessageQueueService } from './message-queue.service';
import { MessageWorkerService } from './message-worker.service';
import { QueueReconcilerService } from './queue-reconciler.service';

@Module({
  imports: [TypeOrmModule.forFeature([Campaign, Message]), ProviderModule],
  providers: [
    MessageQueueService,
    CampaignProgressService,
    MessageProcessorService,
    MessageWorkerService,
    QueueReconcilerService,
  ],
  exports: [MessageQueueService],
})
export class QueueModule {}
