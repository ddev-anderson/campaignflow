import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Message } from '../messages/message.entity';
import { QueueModule } from '../queue/queue.module';
import { Campaign } from './campaign.entity';
import { CampaignStartService } from './campaign-start.service';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { Contact } from './contact.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Campaign, Contact, Message]), QueueModule],
  controllers: [CampaignsController],
  providers: [CampaignsService, CampaignStartService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
