import { NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Message } from '../../messages/message.entity';
import { MessageStatus } from '../../messages/message.enums';
import { ProviderWebhookDto } from '../dto/provider-webhook.dto';
import { PROVIDER_REPORTED_FAILED_REASON } from '../message-status.transitions';
import { WebhookEvent } from '../webhook-event.entity';
import { WebhookEventStatus } from '../webhook-event-status.enum';
import { WebhooksService } from '../webhooks.service';

describe('WebhooksService', () => {
  let webhookRepository: { findOne: jest.Mock; insert: jest.Mock };
  let messageRepository: { findOne: jest.Mock; update: jest.Mock };
  let manager: { getRepository: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let service: WebhooksService;

  const dto = (overrides: Partial<ProviderWebhookDto> = {}): ProviderWebhookDto => ({
    event_id: 'evt_001',
    provider_message_id: 'pm_1',
    status: WebhookEventStatus.DELIVERED,
    ...overrides,
  });

  const storedMessage = (status: MessageStatus): Partial<Message> => ({
    id: 'message-1',
    providerMessageId: 'pm_1',
    status,
  });

  beforeEach(() => {
    webhookRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: 'event-1' }] }),
    };
    messageRepository = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === WebhookEvent ? webhookRepository : messageRepository,
      ),
    };
    dataSource = {
      transaction: jest.fn(async (callback: (m: typeof manager) => unknown) => callback(manager)),
    };
    service = new WebhooksService(dataSource as unknown as DataSource);
  });

  it('applies delivered to a sent message and records the event atomically', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.SENT));

    const result = await service.handle(dto());

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(webhookRepository.findOne).toHaveBeenCalledWith({
      where: { eventId: 'evt_001' },
    });
    expect(messageRepository.findOne).toHaveBeenCalledWith({
      where: { providerMessageId: 'pm_1' },
      lock: { mode: 'pessimistic_write' },
    });

    const insertedEvent = webhookRepository.insert.mock.calls[0][0];
    expect(insertedEvent).toEqual({
      eventId: 'evt_001',
      providerMessageId: 'pm_1',
      status: WebhookEventStatus.DELIVERED,
      receivedAt: expect.any(Date),
    });

    expect(messageRepository.update).toHaveBeenCalledWith(
      { id: 'message-1' },
      { status: MessageStatus.DELIVERED, deliveredAt: expect.any(Date) },
    );
    // Evento e mensagem usam o mesmo instante da transação.
    expect(messageRepository.update.mock.calls[0][1].deliveredAt).toBe(insertedEvent.receivedAt);

    expect(result).toEqual({
      eventId: 'evt_001',
      duplicate: false,
      applied: true,
      messageId: 'message-1',
      status: MessageStatus.DELIVERED,
    });
  });

  it('moves sent directly to read when read arrives before delivered', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.SENT));

    const result = await service.handle(dto({ status: WebhookEventStatus.READ }));

    expect(messageRepository.update).toHaveBeenCalledWith(
      { id: 'message-1' },
      { status: MessageStatus.READ, readAt: expect.any(Date) },
    );
    expect(webhookRepository.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: WebhookEventStatus.READ }),
    );
    expect(result).toMatchObject({ applied: true, status: MessageStatus.READ });
  });

  it('moves delivered to read', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.DELIVERED));

    const result = await service.handle(dto({ status: WebhookEventStatus.READ }));

    expect(messageRepository.update).toHaveBeenCalledWith(
      { id: 'message-1' },
      { status: MessageStatus.READ, readAt: expect.any(Date) },
    );
    expect(result).toMatchObject({ applied: true, status: MessageStatus.READ });
  });

  it('records a late delivered event without regressing read', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.READ));

    const result = await service.handle(
      dto({ event_id: 'evt_late', status: WebhookEventStatus.DELIVERED }),
    );

    expect(webhookRepository.insert).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'evt_late', status: WebhookEventStatus.DELIVERED }),
    );
    expect(messageRepository.update).not.toHaveBeenCalled();
    expect(result).toEqual({
      eventId: 'evt_late',
      duplicate: false,
      applied: false,
      messageId: 'message-1',
      status: MessageStatus.READ,
    });
  });

  it('keeps an already delivered message unchanged on a new delivered event', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.DELIVERED));

    const result = await service.handle(dto({ event_id: 'evt_again' }));

    expect(messageRepository.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ applied: false, status: MessageStatus.DELIVERED });
  });

  it('treats failed as terminal and overrides sent/delivered without inventing a provider reason', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.DELIVERED));

    const result = await service.handle(dto({ status: WebhookEventStatus.FAILED }));

    expect(messageRepository.update).toHaveBeenCalledWith(
      { id: 'message-1' },
      { status: MessageStatus.FAILED, failureReason: PROVIDER_REPORTED_FAILED_REASON },
    );
    expect(result).toEqual({
      eventId: 'evt_001',
      duplicate: false,
      applied: true,
      messageId: 'message-1',
      status: MessageStatus.FAILED,
    });
  });

  it('ignores read when the message is already failed', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.FAILED));

    const result = await service.handle(dto({ status: WebhookEventStatus.READ }));

    expect(messageRepository.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ applied: false, status: MessageStatus.FAILED });
  });

  it('ignores failed when the message was already read', async () => {
    messageRepository.findOne.mockResolvedValue(storedMessage(MessageStatus.READ));

    const result = await service.handle(dto({ status: WebhookEventStatus.FAILED }));

    expect(messageRepository.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ applied: false, status: MessageStatus.READ });
  });

  it('ignores duplicate eventId without touching the message', async () => {
    webhookRepository.findOne.mockResolvedValue({ id: 'event-1', eventId: 'evt_001' });

    const result = await service.handle(dto());

    expect(messageRepository.findOne).not.toHaveBeenCalled();
    expect(webhookRepository.insert).not.toHaveBeenCalled();
    expect(messageRepository.update).not.toHaveBeenCalled();
    expect(result).toEqual({ eventId: 'evt_001', duplicate: true, applied: false });
  });

  it('throws NotFoundException and does not record the event when the message is unknown', async () => {
    messageRepository.findOne.mockResolvedValue(null);

    await expect(service.handle(dto())).rejects.toThrow(NotFoundException);

    expect(webhookRepository.insert).not.toHaveBeenCalled();
    expect(messageRepository.update).not.toHaveBeenCalled();
  });

  it.each([
    ['code', { code: '23505' }],
    ['driverError.code', { driverError: { code: '23505' } }],
  ])('treats a concurrent unique violation (%s) as a duplicate event', async (_label, shape) => {
    dataSource.transaction.mockRejectedValue(Object.assign(new Error('duplicate key'), shape));

    await expect(service.handle(dto())).resolves.toEqual({
      eventId: 'evt_001',
      duplicate: true,
      applied: false,
    });
  });

  it('rethrows unexpected database errors', async () => {
    dataSource.transaction.mockRejectedValue(new Error('database unavailable'));

    await expect(service.handle(dto())).rejects.toThrow('database unavailable');
  });
});
