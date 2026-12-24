import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { In, Repository } from 'typeorm';
import { Message } from '../../messages/message.entity';
import { MessageStatus } from '../../messages/message.enums';
import {
  CircuitOpenError,
  ProviderPermanentError,
  ProviderTransientError,
} from '../../provider/provider.errors';
import { ProviderService } from '../../provider/provider.service';
import { CampaignProgressService } from '../campaign-progress.service';
import { MessageProcessorService } from '../message-processor.service';
import { SendMessageJobData } from '../queue.constants';

describe('MessageProcessorService', () => {
  let messageRepository: { findOne: jest.Mock; update: jest.Mock };
  let providerService: { sendMessage: jest.Mock };
  let campaignProgressService: { completeIfFinished: jest.Mock };
  let service: MessageProcessorService;

  const baseMessage = (overrides: Partial<Message> = {}): Message =>
    ({
      id: 'message-1',
      campaignId: 'campaign-1',
      contactId: 'contact-1',
      body: null,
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

  const buildJob = (options: { attempts?: number; attemptsMade?: number } = {}) => ({
    id: 'message-message-1',
    data: { messageId: 'message-1' },
    opts: { attempts: options.attempts ?? 1 },
    attemptsMade: options.attemptsMade ?? 0,
    moveToDelayed: jest.fn().mockResolvedValue(undefined),
  });

  const asJob = (job: ReturnType<typeof buildJob>): Job<SendMessageJobData> =>
    job as unknown as Job<SendMessageJobData>;

  beforeEach(() => {
    messageRepository = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    providerService = { sendMessage: jest.fn() };
    campaignProgressService = { completeIfFinished: jest.fn().mockResolvedValue(false) };
    service = new MessageProcessorService(
      messageRepository as unknown as Repository<Message>,
      providerService as unknown as ProviderService,
      campaignProgressService as unknown as CampaignProgressService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the template, calls the provider and marks the message as sent with attempts incremented', async () => {
    messageRepository.findOne.mockResolvedValue(baseMessage());
    providerService.sendMessage.mockResolvedValue({ providerMessageId: 'pm_123' });

    await service.process(asJob(buildJob({ attempts: 3 })), 'lock-token');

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
    expect(campaignProgressService.completeIfFinished).toHaveBeenCalledWith('campaign-1');
    expect(campaignProgressService.completeIfFinished.mock.invocationCallOrder[0]).toBeGreaterThan(
      messageRepository.update.mock.invocationCallOrder[1],
    );
  });

  it('sends the persisted message body without rendering the template again', async () => {
    messageRepository.findOne.mockResolvedValue(
      baseMessage({
        body: 'Olá João, seu pedido 12345 saiu para entrega.',
        campaign: { messageTemplate: 'Template alterado {{nome}}' } as Message['campaign'],
        contact: {
          phone: '5511999999999',
          variables: { nome: 'Outro' },
        } as unknown as Message['contact'],
      }),
    );
    providerService.sendMessage.mockResolvedValue({ providerMessageId: 'pm_fixed' });

    await service.process(asJob(buildJob()));

    expect(providerService.sendMessage).toHaveBeenCalledWith({
      to: '5511999999999',
      body: 'Olá João, seu pedido 12345 saiu para entrega.',
    });
  });

  it('does not fail the send when the campaign completion check fails', async () => {
    messageRepository.findOne.mockResolvedValue(baseMessage());
    providerService.sendMessage.mockResolvedValue({ providerMessageId: 'pm_123' });
    campaignProgressService.completeIfFinished.mockRejectedValue(new Error('db hiccup'));

    await expect(service.process(asJob(buildJob()))).resolves.toBeUndefined();
    expect(providerService.sendMessage).toHaveBeenCalledTimes(1);
    expect(messageRepository.update).toHaveBeenNthCalledWith(
      2,
      { id: 'message-1', status: MessageStatus.PROCESSING },
      expect.objectContaining({ status: MessageStatus.SENT }),
    );
  });

  it.each([MessageStatus.SENT, MessageStatus.DELIVERED, MessageStatus.READ, MessageStatus.FAILED])(
    'skips messages already in terminal status %s',
    async (status) => {
      messageRepository.findOne.mockResolvedValue(baseMessage({ status }));

      await service.process(asJob(buildJob()));

      expect(providerService.sendMessage).not.toHaveBeenCalled();
      expect(messageRepository.update).not.toHaveBeenCalled();
      expect(campaignProgressService.completeIfFinished).not.toHaveBeenCalled();
    },
  );

  it('processes messages that are still marked as processing (e.g. stalled job recovery)', async () => {
    messageRepository.findOne.mockResolvedValue(baseMessage({ status: MessageStatus.PROCESSING }));
    providerService.sendMessage.mockResolvedValue({ providerMessageId: 'pm_recovered' });

    await service.process(asJob(buildJob()));

    expect(providerService.sendMessage).toHaveBeenCalled();
    expect(messageRepository.update).toHaveBeenNthCalledWith(
      2,
      { id: 'message-1', status: MessageStatus.PROCESSING },
      expect.objectContaining({ status: MessageStatus.SENT }),
    );
  });

  it('throws an UnrecoverableError when the message does not exist', async () => {
    messageRepository.findOne.mockResolvedValue(null);

    await expect(service.process(asJob(buildJob()))).rejects.toThrow(UnrecoverableError);
    expect(providerService.sendMessage).not.toHaveBeenCalled();
  });

  it('throws an UnrecoverableError when campaign or contact data is missing', async () => {
    messageRepository.findOne.mockResolvedValue(
      baseMessage({ campaign: undefined as unknown as Message['campaign'] }),
    );

    await expect(service.process(asJob(buildJob()))).rejects.toThrow(UnrecoverableError);
    expect(providerService.sendMessage).not.toHaveBeenCalled();
  });

  it('does not call the provider when the message can no longer be marked as processing', async () => {
    messageRepository.findOne.mockResolvedValue(baseMessage());
    messageRepository.update.mockResolvedValueOnce({ affected: 0 });

    await service.process(asJob(buildJob()));

    expect(providerService.sendMessage).not.toHaveBeenCalled();
    expect(messageRepository.update).toHaveBeenCalledTimes(1);
  });

  describe('transient failures (native BullMQ retry)', () => {
    it('returns the message to pending and rethrows the error when attempts remain', async () => {
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue(
        new ProviderTransientError('provider_unavailable', 503),
      );
      const job = buildJob({ attempts: 3, attemptsMade: 0 });

      const error = await service.process(asJob(job), 'lock-token').catch((caught) => caught);

      // O erro não é UnrecoverableError: o BullMQ irá repetir o job.
      expect(error).toBeInstanceOf(ProviderTransientError);
      expect(error).not.toBeInstanceOf(UnrecoverableError);

      const [, changes] = messageRepository.update.mock.calls[1];
      expect(changes).toMatchObject({
        status: MessageStatus.PENDING,
        failureReason: 'provider_unavailable',
      });
      expect((changes.attempts as () => string)()).toBe('"attempts" + 1');
      expect(job.moveToDelayed).not.toHaveBeenCalled();
      expect(campaignProgressService.completeIfFinished).not.toHaveBeenCalled();
    });

    it('marks the message as failed on the last allowed attempt', async () => {
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue(
        new ProviderTransientError('provider_unavailable', 503),
      );
      const job = buildJob({ attempts: 3, attemptsMade: 2 });

      await expect(service.process(asJob(job), 'lock-token')).rejects.toThrow(
        ProviderTransientError,
      );

      const [, changes] = messageRepository.update.mock.calls[1];
      expect(changes).toMatchObject({
        status: MessageStatus.FAILED,
        failureReason: 'provider_unavailable',
      });
      expect((changes.attempts as () => string)()).toBe('"attempts" + 1');
      expect(campaignProgressService.completeIfFinished).toHaveBeenCalledWith('campaign-1');
    });

    it('treats unexpected errors as retryable failures', async () => {
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue(new Error('boom'));
      const job = buildJob({ attempts: 2, attemptsMade: 0 });

      await expect(service.process(asJob(job))).rejects.toThrow('boom');

      const [, changes] = messageRepository.update.mock.calls[1];
      expect(changes).toMatchObject({
        status: MessageStatus.PENDING,
        failureReason: 'boom',
      });
    });

    it('normalizes non-Error rejections', async () => {
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue('weird');
      const job = buildJob({ attempts: 2, attemptsMade: 1 });

      await expect(service.process(asJob(job))).rejects.toThrow('unknown_provider_error');

      const [, changes] = messageRepository.update.mock.calls[1];
      expect(changes).toMatchObject({
        status: MessageStatus.FAILED,
        failureReason: 'unknown_provider_error',
      });
    });
  });

  describe('permanent failures', () => {
    it('marks the message as failed and throws UnrecoverableError without retrying', async () => {
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue(
        new ProviderPermanentError('invalid_number', 400),
      );
      const job = buildJob({ attempts: 4, attemptsMade: 0 });

      await expect(service.process(asJob(job), 'lock-token')).rejects.toBeInstanceOf(
        UnrecoverableError,
      );

      const [, changes] = messageRepository.update.mock.calls[1];
      expect(changes).toMatchObject({
        status: MessageStatus.FAILED,
        failureReason: 'invalid_number',
      });
      expect((changes.attempts as () => string)()).toBe('"attempts" + 1');
      expect(job.moveToDelayed).not.toHaveBeenCalled();
      expect(campaignProgressService.completeIfFinished).toHaveBeenCalledWith('campaign-1');
    });
  });

  describe('open circuit breaker', () => {
    it('defers the job without consuming an attempt when the circuit is open', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue(new CircuitOpenError(2500));
      const job = buildJob({ attempts: 4, attemptsMade: 1 });

      await expect(service.process(asJob(job), 'lock-token')).rejects.toBeInstanceOf(DelayedError);

      expect(messageRepository.update).toHaveBeenNthCalledWith(
        2,
        { id: 'message-1', status: MessageStatus.PROCESSING },
        { status: MessageStatus.PENDING },
      );
      expect(job.moveToDelayed).toHaveBeenCalledWith(1_002_500, 'lock-token');
      expect(campaignProgressService.completeIfFinished).not.toHaveBeenCalled();
    });

    it('rolls the message back to pending and rethrows when no lock token is available', async () => {
      messageRepository.findOne.mockResolvedValue(baseMessage());
      providerService.sendMessage.mockRejectedValue(new CircuitOpenError(2500));
      const job = buildJob({ attempts: 4, attemptsMade: 0 });

      await expect(service.process(asJob(job))).rejects.toBeInstanceOf(CircuitOpenError);

      expect(messageRepository.update).toHaveBeenNthCalledWith(
        2,
        { id: 'message-1', status: MessageStatus.PROCESSING },
        { status: MessageStatus.PENDING },
      );
      expect(job.moveToDelayed).not.toHaveBeenCalled();
    });
  });
});
