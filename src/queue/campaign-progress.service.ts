import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { CampaignStatus } from '../campaigns/campaign.enums';
import { MessageStatus } from '../messages/message.enums';

/**
 * Finaliza a campanha (processing -> completed) quando não restam mensagens
 * pendentes ou em processamento. A verificação e a atualização acontecem em um
 * único UPDATE condicional, portanto é segura com múltiplos workers concorrentes.
 */
@Injectable()
export class CampaignProgressService {
  constructor(
    @InjectRepository(Campaign) private readonly campaignRepository: Repository<Campaign>,
  ) {}

  async completeIfFinished(campaignId: string): Promise<boolean> {
    const result = await this.campaignRepository
      .createQueryBuilder()
      .update(Campaign)
      .set({ status: CampaignStatus.COMPLETED, updatedAt: () => 'now()' })
      .where('id = :campaignId', { campaignId })
      .andWhere('status = :processingStatus', { processingStatus: CampaignStatus.PROCESSING })
      .andWhere(
        `NOT EXISTS (
          SELECT 1 FROM "messages" "active_message"
          WHERE "active_message"."campaign_id" = :campaignId
            AND "active_message"."status" IN (:...activeStatuses)
        )`,
        { activeStatuses: [MessageStatus.PENDING, MessageStatus.PROCESSING] },
      )
      .execute();

    return (result.affected ?? 0) > 0;
  }
}
