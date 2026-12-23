import { randomUUID } from 'crypto';
import type { Server } from 'http';
import request from 'supertest';
import { Campaign } from '../../src/campaigns/campaign.entity';
import { CampaignStatus, ContactValidationStatus } from '../../src/campaigns/campaign.enums';
import { Contact } from '../../src/campaigns/contact.entity';
import { Message } from '../../src/messages/message.entity';
import { MessageStatus } from '../../src/messages/message.enums';
import { WebhookEvent } from '../../src/webhooks/webhook-event.entity';
import { WebhookEventStatus } from '../../src/webhooks/webhook-event-status.enum';
import { createTestApp, resetTestState, TestAppContext } from '../utils/test-app';
import { prepareTestDatabase } from '../utils/test-database';

interface SeededMessage {
  campaignId: string;
  messageId: string;
  providerMessageId: string;
}

describe('Webhooks do provedor (integração)', () => {
  let context: TestAppContext;
  let server: Server;

  const postWebhook = (payload: Record<string, unknown>) =>
    request(server).post('/webhooks/provider').send(payload);

  async function seedSentMessage(): Promise<SeededMessage> {
    const campaignRepository = context.dataSource.getRepository(Campaign);
    const contactRepository = context.dataSource.getRepository(Contact);
    const messageRepository = context.dataSource.getRepository(Message);

    const campaign = await campaignRepository.save(
      campaignRepository.create({
        name: 'Campanha seed',
        messageTemplate: 'Olá {{nome}}',
        status: CampaignStatus.PROCESSING,
        totalContacts: 1,
      }),
    );

    const phone = `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const contact = await contactRepository.save(
      contactRepository.create({
        campaignId: campaign.id,
        phone,
        variables: { nome: 'Seed' },
        validationStatus: ContactValidationStatus.VALID,
        validationError: null,
      }),
    );

    const providerMessageId = `pm_${randomUUID()}`;
    const message = await messageRepository.save(
      messageRepository.create({
        campaignId: campaign.id,
        contactId: contact.id,
        providerMessageId,
        status: MessageStatus.SENT,
        attempts: 1,
        sentAt: new Date(),
      }),
    );

    return {
      campaignId: campaign.id,
      messageId: message.id,
      providerMessageId,
    };
  }

  beforeAll(async () => {
    await prepareTestDatabase();
    context = await createTestApp();
    server = context.app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await resetTestState(context);
  });

  it('updates to read when read arrives first, ignores duplicate events and never regresses on late delivered', async () => {
    const seed = await seedSentMessage();
    const messageRepository = context.dataSource.getRepository(Message);
    const eventRepository = context.dataSource.getRepository(WebhookEvent);

    const read = await postWebhook({
      event_id: 'evt_1',
      provider_message_id: seed.providerMessageId,
      status: 'read',
    }).expect(200);
    expect(read.body).toEqual({
      eventId: 'evt_1',
      duplicate: false,
      applied: true,
      messageId: seed.messageId,
      status: 'read',
    });

    let stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.READ);
    expect(stored.readAt).toBeInstanceOf(Date);
    expect(stored.deliveredAt).toBeNull();

    const lateDelivered = await postWebhook({
      event_id: 'evt_2',
      provider_message_id: seed.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(lateDelivered.body).toEqual({
      eventId: 'evt_2',
      duplicate: false,
      applied: false,
      messageId: seed.messageId,
      status: 'read',
    });

    stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.READ);
    expect(stored.deliveredAt).toBeNull();

    const duplicate = await postWebhook({
      event_id: 'evt_1',
      provider_message_id: seed.providerMessageId,
      status: 'read',
    }).expect(200);
    expect(duplicate.body).toEqual({
      eventId: 'evt_1',
      duplicate: true,
      applied: false,
    });

    const events = await eventRepository.find();
    expect(events).toHaveLength(2);
    expect(
      Object.fromEntries(
        events.map((event) => [
          event.eventId,
          { status: event.status, pm: event.providerMessageId },
        ]),
      ),
    ).toEqual({
      evt_1: { status: WebhookEventStatus.READ, pm: seed.providerMessageId },
      evt_2: { status: WebhookEventStatus.DELIVERED, pm: seed.providerMessageId },
    });
  });

  it('treats failed as terminal over delivered and ignores later read events', async () => {
    const seed = await seedSentMessage();
    const messageRepository = context.dataSource.getRepository(Message);
    const eventRepository = context.dataSource.getRepository(WebhookEvent);

    const delivered = await postWebhook({
      event_id: 'evt_delivered',
      provider_message_id: seed.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(delivered.body).toMatchObject({ applied: true, status: 'delivered' });

    // Payload obrigatório não possui motivo de falha; nenhum motivo é inventado.
    const failed = await postWebhook({
      event_id: 'evt_failed',
      provider_message_id: seed.providerMessageId,
      status: 'failed',
    }).expect(200);
    expect(failed.body).toMatchObject({ applied: true, status: 'failed' });

    let stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.FAILED);
    expect(stored.failureReason).toBe('provider_reported_failed');
    expect(stored.deliveredAt).toBeInstanceOf(Date);
    expect(stored.readAt).toBeNull();

    const readAfterFailed = await postWebhook({
      event_id: 'evt_read_late',
      provider_message_id: seed.providerMessageId,
      status: 'read',
    }).expect(200);
    expect(readAfterFailed.body).toEqual({
      eventId: 'evt_read_late',
      duplicate: false,
      applied: false,
      messageId: seed.messageId,
      status: 'failed',
    });

    stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.FAILED);
    expect(stored.readAt).toBeNull();

    const events = await eventRepository.find();
    expect(events).toHaveLength(3);
  });

  it('rejects invalid payloads and does not record events for unknown messages', async () => {
    const seed = await seedSentMessage();
    const messageRepository = context.dataSource.getRepository(Message);
    const eventRepository = context.dataSource.getRepository(WebhookEvent);

    await postWebhook({
      event_id: 'evt_bad_status',
      provider_message_id: seed.providerMessageId,
      status: 'processing',
    }).expect(400);
    await postWebhook({
      provider_message_id: seed.providerMessageId,
      status: 'delivered',
    }).expect(400);
    await postWebhook({
      event_id: 'evt_missing_pm',
      status: 'delivered',
    }).expect(400);
    await postWebhook({
      event_id: 'evt_extra_field',
      provider_message_id: seed.providerMessageId,
      status: 'delivered',
      reason: 'outside_contract',
    }).expect(400);

    const unknown = await postWebhook({
      event_id: 'evt_unknown_message',
      provider_message_id: 'pm_does_not_exist',
      status: 'delivered',
    }).expect(404);
    expect(unknown.body.statusCode).toBe(404);

    expect(await eventRepository.count()).toBe(0);
    const stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.SENT);
  });

  it('handles concurrent deliveries of the same eventId idempotently', async () => {
    const seed = await seedSentMessage();
    const messageRepository = context.dataSource.getRepository(Message);
    const eventRepository = context.dataSource.getRepository(WebhookEvent);

    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        postWebhook({
          event_id: 'evt_concurrent',
          provider_message_id: seed.providerMessageId,
          status: 'delivered',
        }),
      ),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(8).fill(200));
    const processed = responses.filter((response) => response.body.duplicate === false);
    const duplicates = responses.filter((response) => response.body.duplicate === true);

    expect(processed).toHaveLength(1);
    expect(processed[0].body).toMatchObject({ applied: true, status: 'delivered' });
    expect(duplicates).toHaveLength(7);
    expect(duplicates.every((response) => response.body.applied === false)).toBe(true);

    expect(await eventRepository.countBy({ eventId: 'evt_concurrent' })).toBe(1);
    const stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.DELIVERED);
    expect(stored.deliveredAt).toBeInstanceOf(Date);
  });

  it('serializes concurrent events with different ids for the same message without regressing read', async () => {
    const seed = await seedSentMessage();
    const messageRepository = context.dataSource.getRepository(Message);
    const eventRepository = context.dataSource.getRepository(WebhookEvent);

    const responses = await Promise.all([
      postWebhook({
        event_id: 'evt_mix_delivered_1',
        provider_message_id: seed.providerMessageId,
        status: 'delivered',
      }),
      postWebhook({
        event_id: 'evt_mix_read',
        provider_message_id: seed.providerMessageId,
        status: 'read',
      }),
      postWebhook({
        event_id: 'evt_mix_delivered_2',
        provider_message_id: seed.providerMessageId,
        status: 'delivered',
      }),
    ]);

    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(responses.some((response) => response.body.status === 'read')).toBe(true);

    const stored = await messageRepository.findOneByOrFail({ id: seed.messageId });
    expect(stored.status).toBe(MessageStatus.READ);
    expect(stored.readAt).toBeInstanceOf(Date);

    const events = await eventRepository.find();
    expect(events.map((event) => event.eventId).sort()).toEqual([
      'evt_mix_delivered_1',
      'evt_mix_delivered_2',
      'evt_mix_read',
    ]);
  });
});
