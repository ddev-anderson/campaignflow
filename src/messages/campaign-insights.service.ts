import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { CampaignStatus, ContactValidationStatus } from '../campaigns/campaign.enums';
import { Contact } from '../campaigns/contact.entity';
import { ListMessagesQueryDto } from './dto/list-messages-query.dto';
import { Message } from './message.entity';
import { MessageStatus } from './message.enums';

export interface CampaignMetrics {
  campaignId: string;
  campaignStatus: CampaignStatus;
  totalContacts: number;
  validContacts: number;
  invalidContacts: number;
  messages: {
    total: number;
    pending: number;
    processing: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
  };
}

export interface PaginatedMessages {
  data: Message[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface StatusCountRow {
  status: MessageStatus;
  count: number;
}

@Injectable()
export class CampaignInsightsService {
  constructor(
    @InjectRepository(Campaign) private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(Contact) private readonly contactRepository: Repository<Contact>,
    @InjectRepository(Message) private readonly messageRepository: Repository<Message>,
  ) {}

  /**
   * Todos os indicadores são calculados diretamente a partir do PostgreSQL.
   * O estado da fila no Redis nunca é consultado aqui.
   */
  async getMetrics(campaignId: string): Promise<CampaignMetrics> {
    const campaign = await this.findCampaignOrFail(campaignId);

    const [totalContacts, invalidContacts, rawCounts] = await Promise.all([
      this.contactRepository.count({ where: { campaignId } }),
      this.contactRepository.count({
        where: { campaignId, validationStatus: ContactValidationStatus.INVALID },
      }),
      this.messageRepository
        .createQueryBuilder('message')
        .select('message.status', 'status')
        .addSelect('COUNT(*)::int', 'count')
        .where('message.campaignId = :campaignId', { campaignId })
        .groupBy('message.status')
        .getRawMany<StatusCountRow>(),
    ]);

    const counts: Record<MessageStatus, number> = {
      [MessageStatus.PENDING]: 0,
      [MessageStatus.PROCESSING]: 0,
      [MessageStatus.SENT]: 0,
      [MessageStatus.DELIVERED]: 0,
      [MessageStatus.READ]: 0,
      [MessageStatus.FAILED]: 0,
    };

    for (const row of rawCounts) {
      counts[row.status] = Number(row.count);
    }

    const totalMessages = Object.values(counts).reduce((sum, count) => sum + count, 0);

    return {
      campaignId: campaign.id,
      campaignStatus: campaign.status,
      totalContacts,
      validContacts: totalContacts - invalidContacts,
      invalidContacts,
      messages: {
        total: totalMessages,
        pending: counts[MessageStatus.PENDING],
        processing: counts[MessageStatus.PROCESSING],
        sent: counts[MessageStatus.SENT],
        delivered: counts[MessageStatus.DELIVERED],
        read: counts[MessageStatus.READ],
        failed: counts[MessageStatus.FAILED],
      },
    };
  }

  async listMessages(campaignId: string, query: ListMessagesQueryDto): Promise<PaginatedMessages> {
    await this.findCampaignOrFail(campaignId);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const queryBuilder = this.messageRepository
      .createQueryBuilder('message')
      .where('message.campaignId = :campaignId', { campaignId });

    if (query.status) {
      queryBuilder.andWhere('message.status = :status', { status: query.status });
    }

    const [data, total] = await queryBuilder
      .orderBy('message.createdAt', 'ASC')
      .addOrderBy('message.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getMessage(campaignId: string, messageId: string): Promise<Message> {
    await this.findCampaignOrFail(campaignId);

    const message = await this.messageRepository.findOne({
      where: { id: messageId, campaignId },
    });

    if (!message) {
      throw new NotFoundException(`Message ${messageId} not found in campaign ${campaignId}`);
    }

    return message;
  }

  private async findCampaignOrFail(campaignId: string): Promise<Campaign> {
    const campaign = await this.campaignRepository.findOne({ where: { id: campaignId } });

    if (!campaign) {
      throw new NotFoundException(`Campaign ${campaignId} not found`);
    }

    return campaign;
  }
}
