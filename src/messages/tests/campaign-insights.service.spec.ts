import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Campaign } from '../../campaigns/campaign.entity';
import { CampaignStatus } from '../../campaigns/campaign.enums';
import { Contact } from '../../campaigns/contact.entity';
import { CampaignInsightsService } from '../campaign-insights.service';
import { ListMessagesQueryDto } from '../dto/list-messages-query.dto';
import { Message } from '../message.entity';
import { MessageStatus } from '../message.enums';

describe('CampaignInsightsService', () => {
  let campaignRepository: { findOne: jest.Mock };
  let contactRepository: { count: jest.Mock };
  let messageRepository: { createQueryBuilder: jest.Mock; findOne: jest.Mock };
  let queryBuilder: Record<string, jest.Mock>;
  let service: CampaignInsightsService;

  const campaign = {
    id: 'campaign-1',
    status: CampaignStatus.COMPLETED,
  } as Campaign;

  const message = {
    id: 'message-1',
    campaignId: 'campaign-1',
    contactId: 'contact-1',
    status: MessageStatus.SENT,
    attempts: 1,
    failureReason: null,
  } as Message;

  beforeEach(() => {
    campaignRepository = { findOne: jest.fn() };
    contactRepository = { count: jest.fn() };
    queryBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(),
      getManyAndCount: jest.fn(),
    };
    messageRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      findOne: jest.fn(),
    };

    service = new CampaignInsightsService(
      campaignRepository as unknown as Repository<Campaign>,
      contactRepository as unknown as Repository<Contact>,
      messageRepository as unknown as Repository<Message>,
    );
  });

  describe('getMetrics', () => {
    it('throws NotFoundException when the campaign does not exist', async () => {
      campaignRepository.findOne.mockResolvedValue(null);

      await expect(service.getMetrics('missing')).rejects.toThrow(NotFoundException);

      expect(contactRepository.count).not.toHaveBeenCalled();
      expect(messageRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('aggregates contact counts and message counts grouped by status from PostgreSQL', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      contactRepository.count.mockResolvedValueOnce(10).mockResolvedValueOnce(2);
      queryBuilder.getRawMany.mockResolvedValue([
        { status: MessageStatus.PENDING, count: 2 },
        { status: MessageStatus.PROCESSING, count: 1 },
        { status: MessageStatus.SENT, count: 3 },
        { status: MessageStatus.DELIVERED, count: 4 },
        { status: MessageStatus.READ, count: 5 },
        { status: MessageStatus.FAILED, count: 6 },
      ]);

      const result = await service.getMetrics('campaign-1');

      expect(campaignRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'campaign-1' },
      });
      expect(contactRepository.count).toHaveBeenNthCalledWith(1, {
        where: { campaignId: 'campaign-1' },
      });
      expect(contactRepository.count).toHaveBeenNthCalledWith(2, {
        where: { campaignId: 'campaign-1', validationStatus: 'invalid' },
      });
      expect(messageRepository.createQueryBuilder).toHaveBeenCalledWith('message');
      expect(queryBuilder.select).toHaveBeenCalledWith('message.status', 'status');
      expect(queryBuilder.addSelect).toHaveBeenCalledWith('COUNT(*)::int', 'count');
      expect(queryBuilder.where).toHaveBeenCalledWith('message.campaignId = :campaignId', {
        campaignId: 'campaign-1',
      });
      expect(queryBuilder.groupBy).toHaveBeenCalledWith('message.status');
      expect(result).toEqual({
        campaignId: 'campaign-1',
        campaignStatus: CampaignStatus.COMPLETED,
        totalContacts: 10,
        validContacts: 8,
        invalidContacts: 2,
        messages: {
          total: 21,
          pending: 2,
          processing: 1,
          sent: 3,
          delivered: 4,
          read: 5,
          failed: 6,
        },
      });
    });

    it('fills statuses absent from the group-by result with zero', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      contactRepository.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
      queryBuilder.getRawMany.mockResolvedValue([
        { status: MessageStatus.SENT, count: 2 },
        { status: MessageStatus.FAILED, count: '1' },
      ]);

      const result = await service.getMetrics('campaign-1');

      expect(result.totalContacts).toBe(3);
      expect(result.validContacts).toBe(3);
      expect(result.invalidContacts).toBe(0);
      expect(result.messages).toEqual({
        total: 3,
        pending: 0,
        processing: 0,
        sent: 2,
        delivered: 0,
        read: 0,
        failed: 1,
      });
    });

    it('returns zeros for all message counters when the campaign has no messages', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      contactRepository.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
      queryBuilder.getRawMany.mockResolvedValue([]);

      const result = await service.getMetrics('campaign-1');

      expect(result.messages).toEqual({
        total: 0,
        pending: 0,
        processing: 0,
        sent: 0,
        delivered: 0,
        read: 0,
        failed: 0,
      });
    });
  });

  describe('listMessages', () => {
    it('throws NotFoundException when the campaign does not exist', async () => {
      campaignRepository.findOne.mockResolvedValue(null);

      await expect(
        service.listMessages('missing', { page: 1, limit: 20 } as ListMessagesQueryDto),
      ).rejects.toThrow(NotFoundException);

      expect(messageRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('applies status filter, deterministic ordering and pagination', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      queryBuilder.getManyAndCount.mockResolvedValue([[message], 25]);
      const query: ListMessagesQueryDto = {
        status: MessageStatus.FAILED,
        page: 2,
        limit: 10,
      };

      const result = await service.listMessages('campaign-1', query);

      expect(queryBuilder.where).toHaveBeenCalledWith('message.campaignId = :campaignId', {
        campaignId: 'campaign-1',
      });
      expect(queryBuilder.andWhere).toHaveBeenCalledWith('message.status = :status', {
        status: MessageStatus.FAILED,
      });
      expect(queryBuilder.orderBy).toHaveBeenCalledWith('message.createdAt', 'ASC');
      expect(queryBuilder.addOrderBy).toHaveBeenCalledWith('message.id', 'ASC');
      expect(queryBuilder.skip).toHaveBeenCalledWith(10);
      expect(queryBuilder.take).toHaveBeenCalledWith(10);
      expect(result).toEqual({
        data: [message],
        meta: { page: 2, limit: 10, total: 25, totalPages: 3 },
      });
    });

    it('does not filter by status when the parameter is omitted and applies defaults', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      queryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      const result = await service.listMessages('campaign-1', {} as ListMessagesQueryDto);

      expect(queryBuilder.andWhere).not.toHaveBeenCalled();
      expect(queryBuilder.skip).toHaveBeenCalledWith(0);
      expect(queryBuilder.take).toHaveBeenCalledWith(20);
      expect(result.meta).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
    });

    it('returns an empty page when the requested page is beyond the last one', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      queryBuilder.getManyAndCount.mockResolvedValue([[], 25]);

      const result = await service.listMessages('campaign-1', {
        page: 5,
        limit: 10,
      } as ListMessagesQueryDto);

      expect(queryBuilder.skip).toHaveBeenCalledWith(40);
      expect(result).toEqual({
        data: [],
        meta: { page: 5, limit: 10, total: 25, totalPages: 3 },
      });
    });
  });

  describe('getMessage', () => {
    it('throws NotFoundException when the campaign does not exist', async () => {
      campaignRepository.findOne.mockResolvedValue(null);

      await expect(service.getMessage('missing', 'message-1')).rejects.toThrow(NotFoundException);

      expect(messageRepository.findOne).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the message does not belong to the campaign', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      messageRepository.findOne.mockResolvedValue(null);

      await expect(service.getMessage('campaign-1', 'message-x')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns the message scoped by campaignId', async () => {
      campaignRepository.findOne.mockResolvedValue(campaign);
      messageRepository.findOne.mockResolvedValue(message);

      await expect(service.getMessage('campaign-1', 'message-1')).resolves.toBe(message);
      expect(messageRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'message-1', campaignId: 'campaign-1' },
      });
    });
  });
});
