import { Job, UnrecoverableError } from 'bullmq';
import { In, Repository } from 'typeorm';
import { Message } from '../messages/message.entity';
import { MessageStatus } from '../messages/message.enums';
import { ProviderService } from '../provider/provider.service';
import { MessageProcessorService } from './message-processor.service';
import { SendMessageJobData } from './queue.constants';

describe('MessageProcessorService (base flow)', () => {
  let messageRepository: { findOne: jest.Mock; update: jest.Mock };
  let providerService: { sendMessage: jest.Mock };
  let service: MessageProcessorService;

  const baseMessage = (overrides: Partial<Message> = {}): Message =>
    ({
      id: 'message-1',
      campaignId: 'campaign-1',
      contactId: 'contact-1',
      providerMessageId: null,
      status: MessageStatus.PENDING,
      attempts: 0,
      failureReason: null,
      queuedAt: null,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      campaign: {
        messageTemplate: 'Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.',
      },
      contact: {
        phone: '5511999999999',
        variables: { nome: 'João', pedido: '12345' },
      },
      ...overrides,
    }) as unknown as Message;

  const buildJob = (overrides: Partial<Job<SendMessageJobData>> = {}) =>
    ({
      id: 'message-message-1',
      data: { messageId: 'message-1' },
      opts: { attempts: 1 },
      attemptsMade: 0,
      ...overrides,
    }) as unknown as Job<SendMessageJobData>;

  beforeEach(() => {
    messageRepository = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    providerService = { sendMessage: jest.fn() };
    service = new MessageProcessorService(
      messageRepository as unknown as Repository<Message>,
      providerService as unknown as ProviderService,
    );
  });

  it('renders the template, calls the provider and marks the message as sent', async () => {
    const message = baseMessage();
    messageRepository.findOne.mockResolvedValue(message);
    providerService.sendMessage.mockResolvedValue({ providerMessageId: 'pm_123' });

    await service.process(buildJob());

    expect(messageRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'message-1' },
      relations: { campaign: true, contact: true },
    });
    expect(messageRepository.update).toHaveBeenNthCalledWith(
      1,
      { id: 'message-1', status: In([MessageStatus.PENDING, MessageStatus.PROCESSING]) },
      { status: MessageStatus.PROCESSING },
    );
    expect(providerService.sendMessage).toHaveBeenCalledWith({
      to: '5511999999999',
      body: 'Olá João, seu pedido 12345 saiu para entrega.',
    });

    const [criteria, changes] = messageRepository.update.mock.calls[1];
    expect(criteria).toEqual({ id: 'message-1', status: MessageStatus.PROCESSING });
    expect(changes).toMatchObject({
      status: MessageStatus.SENT,
      providerMessageId: 'pm_123',
      sentAt: expect.any(Date),
      failureReason: null,
    });
    expect((changes.attempts as () => string)()).toBe('"attempts" + 1');
  });

  it.each([MessageStatus.SENT, MessageStatus.DELIVERED, MessageStatus.READ, MessageStatus.FAILED])(
    'skips messages already in terminal status %s',
    async (status) => {
      messageRepository.findOne.mockResolvedValue(baseMessage({ status }));

      await service.process(buildJob());

      expect(providerService.sendMessage).not.toHaveBeenCalled();
      expect(messageRepository.update).not.toHaveBeenCalled();
    },
  );

  it('throws an UnrecoverableError when the message does not exist', async () => {
    messageRepository.findOne.mockResolvedValue(null);

    await expect(service.process(buildJob())).rejects.toThrow(UnrecoverableError);
    expect(providerService.sendMessage).not.toHaveBeenCalled();
  });

  it('throws an UnrecoverableError when campaign or contact data is missing', async () => {
    messageRepository.findOne.mockResolvedValue(
      baseMessage({ campaign: undefined as unknown as Message['campaign'] }),
    );

    await expect(service.process(buildJob())).rejects.toThrow(UnrecoverableError);
    expect(providerService.sendMessage).not.toHaveBeenCalled();
  });

  it('does not call the provider when the message can no longer be marked as processing', async () => {
    messageRepository.findOne.mockResolvedValue(baseMessage());
    messageRepository.update.mockResolvedValueOnce({ affected: 0 });

    await service.process(buildJob());

    expect(providerService.sendMessage).not.toHaveBeenCalled();
    expect(messageRepository.update).toHaveBeenCalledTimes(1);
  });

  it('records the failure reason and persists a failed status while the provider call throws', async () => {
    messageRepository.findOne.mockResolvedValue(baseMessage());
    providerService.sendMessage.mockRejectedValue(new Error('invalid_number'));

    await expect(service.process(buildJob())).rejects.toThrow('invalid_number');

    const [, changes] = messageRepository.update.mock.calls[1];
    expect(changes).toMatchObject({
      status: MessageStatus.FAILED,
      failureReason: 'invalid_number',
    });
    expect((changes.attempts as () => string)()).toBe('"attempts" + 1');
  });
});
