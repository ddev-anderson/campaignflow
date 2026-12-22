import { Repository } from 'typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { CampaignStatus } from '../campaigns/campaign.enums';
import { MessageStatus } from '../messages/message.enums';
import { CampaignProgressService } from './campaign-progress.service';

describe('CampaignProgressService', () => {
  let queryBuilder: Record<string, jest.Mock>;
  let campaignRepository: { createQueryBuilder: jest.Mock };
  let service: CampaignProgressService;

  beforeEach(() => {
    queryBuilder = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn(),
    };
    campaignRepository = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder) };
    service = new CampaignProgressService(campaignRepository as unknown as Repository<Campaign>);
  });

  it('marks a processing campaign as completed only when no pending/processing messages remain', async () => {
    queryBuilder.execute.mockResolvedValue({ affected: 1 });

    await expect(service.completeIfFinished('campaign-1')).resolves.toBe(true);

    expect(campaignRepository.createQueryBuilder).toHaveBeenCalledWith();
    expect(queryBuilder.update).toHaveBeenCalledWith(Campaign);
    const setValues = queryBuilder.set.mock.calls[0][0];
    expect(setValues.status).toBe(CampaignStatus.COMPLETED);
    expect((setValues.updatedAt as () => string)()).toBe('now()');
    expect(queryBuilder.where).toHaveBeenCalledWith('id = :campaignId', {
      campaignId: 'campaign-1',
    });
    expect(queryBuilder.andWhere).toHaveBeenNthCalledWith(1, 'status = :processingStatus', {
      processingStatus: CampaignStatus.PROCESSING,
    });
    const [condition, parameters] = queryBuilder.andWhere.mock.calls[1];
    expect(condition).toContain('NOT EXISTS');
    expect(condition).toContain('"active_message"."status" IN (:...activeStatuses)');
    expect(parameters).toEqual({
      campaignId: 'campaign-1',
      activeStatuses: [MessageStatus.PENDING, MessageStatus.PROCESSING],
    });
  });

  it('returns false when the conditional update did not affect any campaign', async () => {
    queryBuilder.execute.mockResolvedValue({ affected: 0 });

    await expect(service.completeIfFinished('campaign-1')).resolves.toBe(false);
  });

  it('returns false when affected is undefined', async () => {
    queryBuilder.execute.mockResolvedValue({});

    await expect(service.completeIfFinished('campaign-1')).resolves.toBe(false);
  });
});
