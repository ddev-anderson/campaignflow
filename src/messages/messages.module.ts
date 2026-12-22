import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { Contact } from '../campaigns/contact.entity';
import { CampaignInsightsController } from './campaign-insights.controller';
import { CampaignInsightsService } from './campaign-insights.service';
import { Message } from './message.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Campaign, Contact, Message])],
  controllers: [CampaignInsightsController],
  providers: [CampaignInsightsService],
})
export class MessagesModule {}
