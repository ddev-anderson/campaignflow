import { MessageStatus } from '../../messages/message.enums';
import {
  PROVIDER_REPORTED_FAILED_REASON,
  resolveWebhookStatusUpdate,
} from '../message-status.transitions';
import { WebhookEventStatus } from '../webhook-event-status.enum';

describe('resolveWebhookStatusUpdate', () => {
  const receivedAt = new Date('2026-01-01T12:00:00.000Z');

  it.each([
    // Estado atual: pending
    [MessageStatus.PENDING, WebhookEventStatus.DELIVERED, null],
    [MessageStatus.PENDING, WebhookEventStatus.READ, null],
    [MessageStatus.PENDING, WebhookEventStatus.FAILED, null],
    // Estado atual: processing
    [MessageStatus.PROCESSING, WebhookEventStatus.DELIVERED, null],
    [MessageStatus.PROCESSING, WebhookEventStatus.READ, null],
    [MessageStatus.PROCESSING, WebhookEventStatus.FAILED, null],
    // Estado atual: sent
    [
      MessageStatus.SENT,
      WebhookEventStatus.DELIVERED,
      { status: MessageStatus.DELIVERED, deliveredAt: receivedAt },
    ],
    [
      MessageStatus.SENT,
      WebhookEventStatus.READ,
      { status: MessageStatus.READ, readAt: receivedAt },
    ],
    [
      MessageStatus.SENT,
      WebhookEventStatus.FAILED,
      { status: MessageStatus.FAILED, failureReason: PROVIDER_REPORTED_FAILED_REASON },
    ],
    // Estado atual: delivered
    [MessageStatus.DELIVERED, WebhookEventStatus.DELIVERED, null],
    [
      MessageStatus.DELIVERED,
      WebhookEventStatus.READ,
      { status: MessageStatus.READ, readAt: receivedAt },
    ],
    [
      MessageStatus.DELIVERED,
      WebhookEventStatus.FAILED,
      { status: MessageStatus.FAILED, failureReason: PROVIDER_REPORTED_FAILED_REASON },
    ],
    // Estado atual: read (terminal)
    [MessageStatus.READ, WebhookEventStatus.DELIVERED, null],
    [MessageStatus.READ, WebhookEventStatus.READ, null],
    [MessageStatus.READ, WebhookEventStatus.FAILED, null],
    // Estado atual: failed (terminal)
    [MessageStatus.FAILED, WebhookEventStatus.DELIVERED, null],
    [MessageStatus.FAILED, WebhookEventStatus.READ, null],
    [MessageStatus.FAILED, WebhookEventStatus.FAILED, null],
  ])('current=%s incoming=%s -> %j', (current, incoming, expected) => {
    expect(resolveWebhookStatusUpdate(current, incoming, receivedAt)).toEqual(expected);
  });

  it('does not set deliveredAt when read arrives before delivered', () => {
    const update = resolveWebhookStatusUpdate(
      MessageStatus.SENT,
      WebhookEventStatus.READ,
      receivedAt,
    );

    expect(update).toEqual({ status: MessageStatus.READ, readAt: receivedAt });
    expect(update).not.toHaveProperty('deliveredAt');
  });

  it('keeps read when delivered arrives afterwards', () => {
    expect(
      resolveWebhookStatusUpdate(MessageStatus.READ, WebhookEventStatus.DELIVERED, receivedAt),
    ).toBeNull();
  });

  it('keeps failed when delivered or read arrives afterwards', () => {
    expect(
      resolveWebhookStatusUpdate(MessageStatus.FAILED, WebhookEventStatus.DELIVERED, receivedAt),
    ).toBeNull();
    expect(
      resolveWebhookStatusUpdate(MessageStatus.FAILED, WebhookEventStatus.READ, receivedAt),
    ).toBeNull();
  });
});
