import { ConfigService } from '@nestjs/config';
import { IsNull, Repository } from 'typeorm';
import { Message } from '../../messages/message.entity';
import { MessageStatus } from '../../messages/message.enums';
import { MessageQueueService } from '../message-queue.service';
import { QueueReconcilerService } from '../queue-reconciler.service';

describe('QueueReconcilerService', () => {
  let messageRepository: { find: jest.Mock };
  let messageQueueService: { enqueueMessages: jest.Mock };
  let configService: { get: jest.Mock };
  let service: QueueReconcilerService;

  beforeEach(() => {
    messageRepository = { find: jest.fn().mockResolvedValue([]) };
    messageQueueService = { enqueueMessages: jest.fn() };
    configService = { get: jest.fn().mockReturnValue(5000) };

    service = new QueueReconcilerService(
      messageRepository as unknown as Repository<Message>,
      messageQueueService as unknown as MessageQueueService,
      configService as unknown as ConfigService,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('queries pending messages without a confirmed queue publication', async () => {
    messageRepository.find.mockResolvedValue([]);

    await expect(service.reconcile()).resolves.toBe(0);

    expect(messageRepository.find).toHaveBeenCalledWith({
      where: { status: MessageStatus.PENDING, queuedAt: IsNull() },
      select: { id: true },
      order: { createdAt: 'ASC' },
      take: 500,
    });
    expect(messageQueueService.enqueueMessages).not.toHaveBeenCalled();
  });

  it('enqueues every batch until no orphaned messages remain', async () => {
    messageRepository.find
      .mockResolvedValueOnce([{ id: 'm1' }, { id: 'm2' }])
      .mockResolvedValueOnce([{ id: 'm3' }])
      .mockResolvedValueOnce([]);
    messageQueueService.enqueueMessages.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    await expect(service.reconcile()).resolves.toBe(3);

    expect(messageQueueService.enqueueMessages).toHaveBeenNthCalledWith(1, ['m1', 'm2']);
    expect(messageQueueService.enqueueMessages).toHaveBeenNthCalledWith(2, ['m3']);
    expect(messageRepository.find).toHaveBeenCalledTimes(3);
  });

  it('logs and swallows queue errors so the next tick can retry', async () => {
    messageRepository.find.mockResolvedValue([{ id: 'm1' }]);
    messageQueueService.enqueueMessages.mockRejectedValue(new Error('redis unavailable'));

    await expect(service.reconcile()).resolves.toBe(0);

    messageQueueService.enqueueMessages.mockResolvedValue(1);
    messageRepository.find.mockReset();
    messageRepository.find.mockResolvedValueOnce([{ id: 'm1' }]).mockResolvedValueOnce([]);

    await expect(service.reconcile()).resolves.toBe(1);
  });

  it('does not run two reconciliations concurrently', async () => {
    let releaseFind!: (messages: unknown[]) => void;
    messageRepository.find.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFind = resolve;
        }),
    );

    const firstRun = service.reconcile();
    const secondRun = await service.reconcile();

    expect(secondRun).toBe(0);
    releaseFind([]);
    await expect(firstRun).resolves.toBe(0);
    expect(messageRepository.find).toHaveBeenCalledTimes(1);
  });

  it('starts a periodic timer on module init and clears it on destroy', async () => {
    jest.useFakeTimers();
    try {
      service.onModuleInit();
      await jest.advanceTimersByTimeAsync(0);
      expect(configService.get).toHaveBeenCalledWith('QUEUE_RECONCILE_INTERVAL_MS', 5000);
      expect(messageRepository.find).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(5000);
      expect(messageRepository.find).toHaveBeenCalledTimes(2);

      await jest.advanceTimersByTimeAsync(5000);
      expect(messageRepository.find).toHaveBeenCalledTimes(3);

      service.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(10000);
      expect(messageRepository.find).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });
});
