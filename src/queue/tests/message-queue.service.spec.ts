import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { Message } from '../../messages/message.entity';
import { buildDefaultJobOptions, MessageQueueService } from '../message-queue.service';
import { MESSAGE_QUEUE_NAME, SEND_MESSAGE_JOB_NAME } from '../queue.constants';

describe('MessageQueueService', () => {
  let mockQueue: { addBulk: jest.Mock; close: jest.Mock };
  let queryBuilder: {
    update: jest.Mock;
    set: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    execute: jest.Mock;
  };
  let messageRepository: { createQueryBuilder: jest.Mock };
  let service: MessageQueueService;

  beforeEach(() => {
    mockQueue = {
      addBulk: jest.fn().mockResolvedValue([]),
      close: jest.fn().mockResolvedValue(undefined),
    };
    queryBuilder = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 2 }),
    };
    messageRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };

    service = new MessageQueueService(
      {} as ConfigService,
      messageRepository as unknown as Repository<Message>,
    );
  });

  it('throws when the queue is used before initialization', () => {
    expect(() => service.getQueue()).toThrow('Message queue has not been initialized');
  });

  it('returns zero and touches nothing when there are no message ids', async () => {
    (service as any).queue = mockQueue;

    await expect(service.enqueueMessages([])).resolves.toBe(0);

    expect(mockQueue.addBulk).not.toHaveBeenCalled();
    expect(messageRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('enqueues one job per message with a deterministic jobId and marks queuedAt', async () => {
    (service as any).queue = mockQueue;

    const result = await service.enqueueMessages(['msg-1', 'msg-2']);

    expect(result).toBe(2);
    expect(mockQueue.addBulk).toHaveBeenCalledWith([
      {
        name: SEND_MESSAGE_JOB_NAME,
        data: { messageId: 'msg-1' },
        opts: { jobId: 'message-msg-1' },
      },
      {
        name: SEND_MESSAGE_JOB_NAME,
        data: { messageId: 'msg-2' },
        opts: { jobId: 'message-msg-2' },
      },
    ]);
    expect(messageRepository.createQueryBuilder).toHaveBeenCalledTimes(1);
    expect(queryBuilder.update).toHaveBeenCalledWith(Message);
    expect(queryBuilder.set).toHaveBeenCalledWith({ queuedAt: expect.any(Date) });
    expect(queryBuilder.where).toHaveBeenCalledWith('id IN (:...messageIds)', {
      messageIds: ['msg-1', 'msg-2'],
    });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('queued_at IS NULL');
    expect(queryBuilder.execute).toHaveBeenCalled();
  });

  it('propagates queue errors without marking queuedAt', async () => {
    (service as any).queue = mockQueue;
    mockQueue.addBulk.mockRejectedValue(new Error('redis down'));

    await expect(service.enqueueMessages(['msg-1'])).rejects.toThrow('redis down');

    expect(messageRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('closes the queue on module destroy', async () => {
    (service as any).queue = mockQueue;

    await service.onModuleDestroy();

    expect(mockQueue.close).toHaveBeenCalled();
    expect(() => service.getQueue()).toThrow('Message queue has not been initialized');
  });

  it('does nothing on module destroy when the queue was never initialized', async () => {
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });

  it('uses the expected queue name constant', () => {
    expect(MESSAGE_QUEUE_NAME).toBe('messages');
  });
});

describe('buildDefaultJobOptions', () => {
  const configWith = (values: Record<string, unknown>) =>
    ({
      get: jest.fn((key: string, fallback: unknown) => (key in values ? values[key] : fallback)),
    }) as unknown as ConfigService;

  it('configures native BullMQ attempts and exponential backoff from the environment', () => {
    const options = buildDefaultJobOptions(
      configWith({ MESSAGE_MAX_ATTEMPTS: 5, RETRY_BACKOFF_MS: 750 }),
    );

    expect(options).toEqual({
      attempts: 5,
      backoff: { type: 'exponential', delay: 750 },
      removeOnComplete: true,
      removeOnFail: { count: 1000 },
    });
  });

  it('uses safe defaults when values are missing or invalid', () => {
    expect(buildDefaultJobOptions(configWith({}))).toMatchObject({
      attempts: 4,
      backoff: { type: 'exponential', delay: 1000 },
    });

    expect(
      buildDefaultJobOptions(configWith({ MESSAGE_MAX_ATTEMPTS: 0, RETRY_BACKOFF_MS: -10 })),
    ).toMatchObject({
      attempts: 1,
      backoff: { type: 'exponential', delay: 1 },
    });
  });
});
