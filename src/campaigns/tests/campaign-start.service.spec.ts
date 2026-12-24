import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Message } from '../../messages/message.entity';
import { MessageStatus } from '../../messages/message.enums';
import { MessageQueueService } from '../../queue/message-queue.service';
import { Campaign } from '../campaign.entity';
import { CampaignStatus, ContactValidationStatus } from '../campaign.enums';
import { CampaignStartService } from '../campaign-start.service';
import { Contact } from '../contact.entity';

describe('CampaignStartService', () => {
  let txCampaignRepository: { findOne: jest.Mock; save: jest.Mock };
  let txContactRepository: { find: jest.Mock };
  let txMessageRepository: { create: jest.Mock; save: jest.Mock };
  let manager: { getRepository: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let messageQueueService: { enqueueMessages: jest.Mock };
  let service: CampaignStartService;

  const draftCampaign = (overrides: Partial<Campaign> = {}): Campaign =>
    ({
      id: 'campaign-1',
      name: 'Campanha',
      messageTemplate: 'Olá {{nome}}',
      status: CampaignStatus.DRAFT,
      totalContacts: 0,
      ...overrides,
    }) as Campaign;

  beforeEach(() => {
    txCampaignRepository = {
      findOne: jest.fn(),
      save: jest.fn(async (campaign) => campaign),
    };
    txContactRepository = { find: jest.fn() };
    txMessageRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (messages: Partial<Message>[]) =>
        messages.map((message, index) => ({ ...message, id: `message-${index + 1}` })),
      ),
    };
    manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Campaign) return txCampaignRepository;
        if (entity === Contact) return txContactRepository;
        if (entity === Message) return txMessageRepository;
        throw new Error('Unexpected repository');
      }),
    };
    dataSource = {
      transaction: jest.fn(async (callback: (m: typeof manager) => unknown) => callback(manager)),
    };
    messageQueueService = {
      enqueueMessages: jest.fn().mockResolvedValue(2),
    };
    service = new CampaignStartService(
      dataSource as unknown as DataSource,
      messageQueueService as unknown as MessageQueueService,
    );
  });

  it('locks the campaign and throws NotFoundException when it does not exist', async () => {
    txCampaignRepository.findOne.mockResolvedValue(null);

    await expect(service.start('missing')).rejects.toThrow(NotFoundException);

    expect(txCampaignRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'missing' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(txMessageRepository.save).not.toHaveBeenCalled();
    expect(messageQueueService.enqueueMessages).not.toHaveBeenCalled();
  });

  it.each([CampaignStatus.PROCESSING, CampaignStatus.COMPLETED])(
    'throws ConflictException when the campaign is already %s',
    async (status) => {
      txCampaignRepository.findOne.mockResolvedValue(draftCampaign({ status }));

      await expect(service.start('campaign-1')).rejects.toThrow(ConflictException);

      expect(txContactRepository.find).not.toHaveBeenCalled();
      expect(txMessageRepository.save).not.toHaveBeenCalled();
      expect(messageQueueService.enqueueMessages).not.toHaveBeenCalled();
    },
  );

  it('rejects starting a campaign without valid contacts and keeps it as draft', async () => {
    txCampaignRepository.findOne.mockResolvedValue(draftCampaign());
    txContactRepository.find.mockResolvedValue([
      { id: 'c1', validationStatus: ContactValidationStatus.INVALID },
      { id: 'c2', validationStatus: ContactValidationStatus.INVALID },
    ]);

    await expect(service.start('campaign-1')).rejects.toThrow(BadRequestException);

    expect(txMessageRepository.save).not.toHaveBeenCalled();
    expect(txCampaignRepository.save).not.toHaveBeenCalled();
    expect(messageQueueService.enqueueMessages).not.toHaveBeenCalled();
  });

  it('creates one pending message per valid contact, marks the campaign as processing and enqueues jobs', async () => {
    const campaign = draftCampaign();
    txCampaignRepository.findOne.mockResolvedValue(campaign);
    txContactRepository.find.mockResolvedValue([
      {
        id: 'contact-1',
        validationStatus: ContactValidationStatus.VALID,
        variables: { nome: 'Ana' },
      },
      {
        id: 'contact-2',
        validationStatus: ContactValidationStatus.INVALID,
        variables: { nome: 'Bruno' },
      },
      {
        id: 'contact-3',
        validationStatus: ContactValidationStatus.VALID,
        variables: { nome: 'Carla' },
      },
    ]);

    const result = await service.start('campaign-1');

    expect(txContactRepository.find).toHaveBeenCalledWith({
      where: { campaignId: 'campaign-1' },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    expect(txMessageRepository.create).toHaveBeenCalledTimes(2);
    expect(txMessageRepository.create).toHaveBeenNthCalledWith(1, {
      campaignId: 'campaign-1',
      contactId: 'contact-1',
      body: 'Olá Ana',
      status: MessageStatus.PENDING,
      attempts: 0,
    });
    expect(txMessageRepository.create).toHaveBeenNthCalledWith(2, {
      campaignId: 'campaign-1',
      contactId: 'contact-3',
      body: 'Olá Carla',
      status: MessageStatus.PENDING,
      attempts: 0,
    });
    expect(txMessageRepository.save).toHaveBeenCalledWith(
      [
        expect.objectContaining({ contactId: 'contact-1' }),
        expect.objectContaining({ contactId: 'contact-3' }),
      ],
      { chunk: 500 },
    );
    expect(txCampaignRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'campaign-1',
        status: CampaignStatus.PROCESSING,
        totalContacts: 3,
      }),
    );
    expect(messageQueueService.enqueueMessages).toHaveBeenCalledWith(['message-1', 'message-2']);

    expect(result).toEqual({
      campaignId: 'campaign-1',
      status: CampaignStatus.PROCESSING,
      totalContacts: 3,
      validContacts: 2,
      messagesCreated: 2,
      jobsEnqueued: 2,
    });
  });

  it('keeps the campaign started and reports zero enqueued jobs when Redis enqueueing fails', async () => {
    txCampaignRepository.findOne.mockResolvedValue(draftCampaign());
    txContactRepository.find.mockResolvedValue([
      { id: 'contact-1', validationStatus: ContactValidationStatus.VALID },
      { id: 'contact-2', validationStatus: ContactValidationStatus.VALID },
    ]);
    messageQueueService.enqueueMessages.mockRejectedValue(new Error('redis unavailable'));

    const result = await service.start('campaign-1');

    expect(result).toEqual({
      campaignId: 'campaign-1',
      status: CampaignStatus.PROCESSING,
      totalContacts: 2,
      validContacts: 2,
      messagesCreated: 2,
      jobsEnqueued: 0,
    });
    expect(txCampaignRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: CampaignStatus.PROCESSING }),
    );
    expect(txMessageRepository.save).toHaveBeenCalled();
  });
});
