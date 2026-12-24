import type { Server } from 'http';
import request from 'supertest';
import { CampaignStatus, ContactValidationStatus } from '../../src/campaigns/campaign.enums';
import { Contact } from '../../src/campaigns/contact.entity';
import { WebhookEvent } from '../../src/webhooks/webhook-event.entity';
import { sleep, waitFor } from '../utils/poll';
import { createTestApp, resetTestState, TestAppContext } from '../utils/test-app';
import { prepareTestDatabase } from '../utils/test-database';

interface MessageDto {
  id: string;
  campaignId: string;
  contactId: string;
  body: string | null;
  providerMessageId: string | null;
  status: string;
  attempts: number;
  failureReason: string | null;
  queuedAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ContactInput {
  phone?: unknown;
  variables?: unknown;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TEMPLATE = 'Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.';

const FLOW_CONTACTS: ContactInput[] = [
  { phone: '5511999990001', variables: { nome: 'Ana', pedido: '1001' } },
  { phone: '5511999990002', variables: { nome: 'Bruno', pedido: '1002' } },
  { phone: '5511999990003', variables: { nome: 'Carla', pedido: '1003' } },
  // Terminado em 0000: o fakeProvider responde 400 invalid_number (erro permanente).
  { phone: '551199990000', variables: { nome: 'Dora', pedido: '1004' } },
  // Inválidos: não geram mensagens.
  { phone: 'invalid', variables: { nome: 'Eva', pedido: '1005' } },
  { phone: '5511999990004', variables: { nome: 'Fábio' } },
];

describe('CampaignFlow API (integração)', () => {
  let context: TestAppContext;
  let server: Server;

  const createCampaign = (overrides: Record<string, unknown> = {}) =>
    request(server)
      .post('/campaigns')
      .send({ name: 'Campanha de entrega', messageTemplate: TEMPLATE, ...overrides });

  const addContacts = (campaignId: string, contacts: ContactInput[]) =>
    request(server).post(`/campaigns/${campaignId}/contacts`).send({ contacts });

  const sendWebhook = (payload: Record<string, unknown>) =>
    request(server).post('/webhooks/provider').send(payload);

  const getMessages = (campaignId: string, query = '') =>
    request(server).get(`/campaigns/${campaignId}/messages${query}`);

  async function mapMessagesByPhone(
    campaignId: string,
    messages: MessageDto[],
  ): Promise<Map<string, MessageDto>> {
    const contacts = await context.dataSource
      .getRepository(Contact)
      .find({ where: { campaignId } });
    const phoneByContactId = new Map(contacts.map((contact) => [contact.id, contact.phone]));

    const result = new Map<string, MessageDto>();
    for (const message of messages) {
      const phone = phoneByContactId.get(message.contactId);
      if (!phone) {
        throw new Error(`No phone found for contact ${message.contactId}`);
      }
      result.set(phone, message);
    }
    return result;
  }

  async function startFlowCampaign(): Promise<{
    campaignId: string;
    messages: MessageDto[];
    byPhone: Map<string, MessageDto>;
  }> {
    const campaignResponse = await createCampaign({ name: 'Fluxo completo' }).expect(201);
    const campaignId = campaignResponse.body.id as string;

    const contactsResponse = await addContacts(campaignId, FLOW_CONTACTS).expect(201);
    expect(contactsResponse.body).toMatchObject({
      campaignId,
      total: 6,
      valid: 4,
      invalid: 2,
    });

    const startResponse = await request(server).post(`/campaigns/${campaignId}/start`).expect(202);
    expect(startResponse.body).toEqual({
      campaignId,
      status: CampaignStatus.PROCESSING,
      totalContacts: 6,
      validContacts: 4,
      messagesCreated: 4,
      jobsEnqueued: 4,
    });

    const messages = await waitFor<MessageDto[]>(
      'all flow messages to reach sent/failed and campaign to complete',
      async () => {
        const response = await getMessages(campaignId).expect(200);
        if (response.body.meta.total !== 4) {
          return null;
        }
        const statuses = (response.body.data as MessageDto[]).map((message) => message.status);
        if (!statuses.every((status) => status === 'sent' || status === 'failed')) {
          return null;
        }
        const campaign = await request(server).get(`/campaigns/${campaignId}`).expect(200);
        return campaign.body.status === CampaignStatus.COMPLETED
          ? (response.body.data as MessageDto[])
          : null;
      },
      20000,
    );

    const byPhone = await mapMessagesByPhone(campaignId, messages);
    return { campaignId, messages, byPhone };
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

  it('exposes health status and Swagger documentation for all required routes', async () => {
    const health = await request(server).get('/health').expect(200);
    expect(health.body).toEqual({
      status: 'ok',
      dependencies: { postgres: 'up', redis: 'up' },
    });

    const documentResponse = await request(server).get('/docs-json').expect(200);
    expect(documentResponse.body.info.title).toBe('CampaignFlow API');
    expect(documentResponse.body.openapi).toMatch(/^3\./);
    expect(Object.keys(documentResponse.body.paths)).toEqual(
      expect.arrayContaining([
        '/health',
        '/campaigns',
        '/campaigns/{id}',
        '/campaigns/{id}/contacts',
        '/campaigns/{id}/start',
        '/campaigns/{id}/metrics',
        '/campaigns/{id}/messages',
        '/campaigns/{id}/messages/{messageId}',
        '/webhooks/provider',
      ]),
    );

    const docs = await request(server).get('/docs').expect(200);
    expect(docs.headers['content-type']).toMatch(/text\/html/);
  });

  it('validates campaign payloads and supports create, list and get by id', async () => {
    await createCampaign({ name: '   ', messageTemplate: '' }).expect(400);
    await createCampaign({ unexpectedField: true }).expect(400);

    const first = await createCampaign({
      name: '  Campanha A  ',
      messageTemplate: '  Olá {{nome}}  ',
    }).expect(201);

    expect(first.body).toMatchObject({
      name: 'Campanha A',
      messageTemplate: 'Olá {{nome}}',
      status: CampaignStatus.DRAFT,
      totalContacts: 0,
    });
    expect(first.body.id).toMatch(UUID_PATTERN);

    await sleep(15);
    const second = await createCampaign({ name: 'Campanha B', messageTemplate: 'Oi' }).expect(201);

    const list = await request(server).get('/campaigns').expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.map((campaign: { id: string }) => campaign.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);

    const detail = await request(server).get(`/campaigns/${first.body.id}`).expect(200);
    expect(detail.body.id).toBe(first.body.id);

    await request(server).get('/campaigns/not-a-uuid').expect(400);
    await request(server).get('/campaigns/00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('persists valid and invalid contacts in the same batch without aborting it', async () => {
    const campaign = await createCampaign({ name: 'Contatos' }).expect(201);
    const campaignId = campaign.body.id as string;

    const response = await addContacts(campaignId, [
      { phone: '5511999999999', variables: { nome: 'João', pedido: '12345' } },
      { phone: '+5511999999999', variables: { nome: 'João duplicado', pedido: '1' } },
      { phone: '123', variables: { nome: 'Inválido', pedido: '2' } },
      { phone: '5511777777777', variables: { nome: 'Sem pedido' } },
      { variables: { nome: 'Sem telefone', pedido: '3' } },
      { phone: '5511888888888', variables: { nome: 'Maria', pedido: 67890 } },
    ]).expect(201);

    expect(response.body).toMatchObject({
      campaignId,
      total: 6,
      valid: 2,
      invalid: 4,
    });
    expect(
      (response.body.contacts as Array<{ validationStatus: string; validationError: string }>).map(
        (contact) => [contact.validationStatus, contact.validationError],
      ),
    ).toEqual([
      ['valid', null],
      ['invalid', 'duplicate_phone'],
      ['invalid', 'invalid_phone_format'],
      ['invalid', 'missing_variables: pedido'],
      ['invalid', 'missing_phone'],
      ['valid', null],
    ]);

    const stored = await context.dataSource.getRepository(Contact).find({ where: { campaignId } });
    expect(stored).toHaveLength(6);
    expect(
      stored.filter((contact) => contact.validationStatus === ContactValidationStatus.INVALID),
    ).toHaveLength(4);
    const validContact = stored.find((contact) => contact.phone === '5511999999999');
    expect(validContact?.validationStatus).toBe(ContactValidationStatus.VALID);
    const missingPhone = stored.find((contact) => contact.phone === null);
    expect(missingPhone).toMatchObject({
      validationStatus: ContactValidationStatus.INVALID,
      validationError: 'missing_phone',
    });

    const campaignAfter = await request(server).get(`/campaigns/${campaignId}`).expect(200);
    expect(campaignAfter.body.totalContacts).toBe(6);

    // Duplicidade contra contato válido já persistido em requisição anterior.
    const secondBatch = await addContacts(campaignId, [
      { phone: '5511999999999', variables: { nome: 'Outro', pedido: '4' } },
    ]).expect(201);
    expect(secondBatch.body).toMatchObject({ total: 1, valid: 0, invalid: 1 });
    expect(secondBatch.body.contacts[0].validationError).toBe('duplicate_phone');

    const campaignAfterSecond = await request(server).get(`/campaigns/${campaignId}`).expect(200);
    expect(campaignAfterSecond.body.totalContacts).toBe(7);

    // Erros estruturais do lote são rejeitados pelo DTO (400), diferente de um contato inválido.
    await request(server).post(`/campaigns/${campaignId}/contacts`).send({}).expect(400);
    await addContacts(campaignId, []).expect(400);
    await request(server)
      .post(`/campaigns/${campaignId}/contacts`)
      .send({ contacts: ['not-an-object'] })
      .expect(400);

    await request(server).post('/campaigns/not-a-uuid/contacts').send({ contacts: [] }).expect(400);
    await addContacts('00000000-0000-4000-8000-000000000000', [
      { phone: '5511999999999', variables: { nome: 'João', pedido: '1' } },
    ]).expect(404);
  });

  it('processes a campaign asynchronously and reports metrics from PostgreSQL', async () => {
    const { campaignId, byPhone } = await startFlowCampaign();

    // Segundo início e novos contatos após o início são bloqueados.
    await request(server).post(`/campaigns/${campaignId}/start`).expect(409);
    await addContacts(campaignId, [
      { phone: '5511999990005', variables: { nome: 'Extra', pedido: '1' } },
    ]).expect(409);

    const expectedBodies = new Map([
      ['5511999990001', 'Olá Ana, seu pedido 1001 saiu para entrega.'],
      ['5511999990002', 'Olá Bruno, seu pedido 1002 saiu para entrega.'],
      ['5511999990003', 'Olá Carla, seu pedido 1003 saiu para entrega.'],
      ['551199990000', 'Olá Dora, seu pedido 1004 saiu para entrega.'],
    ]);
    const sentPhones = ['5511999990001', '5511999990002', '5511999990003'];
    for (const phone of sentPhones) {
      const message = byPhone.get(phone)!;
      expect(message.status).toBe('sent');
      expect(message.body).toBe(expectedBodies.get(phone));
      expect(message.providerMessageId).toMatch(/^pm_/);
      expect(message.attempts).toBe(1);
      expect(message.failureReason).toBeNull();
      expect(message.sentAt).toBeTruthy();
      expect(message.queuedAt).toBeTruthy();
      expect(message.deliveredAt).toBeNull();
      expect(message.readAt).toBeNull();
    }

    const permanentFailure = byPhone.get('551199990000')!;
    expect(permanentFailure).toMatchObject({
      status: 'failed',
      body: 'Olá Dora, seu pedido 1004 saiu para entrega.',
      attempts: 1,
      failureReason: 'invalid_number',
      providerMessageId: null,
      sentAt: null,
    });

    const metrics = await request(server).get(`/campaigns/${campaignId}/metrics`).expect(200);
    expect(metrics.body).toEqual({
      campaignId,
      campaignStatus: CampaignStatus.COMPLETED,
      totalContacts: 6,
      validContacts: 4,
      invalidContacts: 2,
      messages: {
        total: 4,
        pending: 0,
        processing: 0,
        sent: 3,
        delivered: 0,
        read: 0,
        failed: 1,
      },
    });
  });

  it('applies webhooks idempotently, prevents status regression and serves updated metrics and queries', async () => {
    const { campaignId, byPhone } = await startFlowCampaign();
    const msgA = byPhone.get('5511999990001')!;
    const msgB = byPhone.get('5511999990002')!;
    const msgC = byPhone.get('5511999990003')!;
    const msgD = byPhone.get('551199990000')!;

    // Mensagem A: delivered -> duplicate -> read -> delivered atrasado.
    const aDelivered = await sendWebhook({
      event_id: 'evt_a_delivered',
      provider_message_id: msgA.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(aDelivered.body).toEqual({
      eventId: 'evt_a_delivered',
      duplicate: false,
      applied: true,
      messageId: msgA.id,
      status: 'delivered',
    });

    const aDuplicate = await sendWebhook({
      event_id: 'evt_a_delivered',
      provider_message_id: msgA.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(aDuplicate.body).toEqual({
      eventId: 'evt_a_delivered',
      duplicate: true,
      applied: false,
    });

    const aRead = await sendWebhook({
      event_id: 'evt_a_read',
      provider_message_id: msgA.providerMessageId,
      status: 'read',
    }).expect(200);
    expect(aRead.body).toMatchObject({ applied: true, messageId: msgA.id, status: 'read' });

    const aLateDelivered = await sendWebhook({
      event_id: 'evt_a_delivered_late',
      provider_message_id: msgA.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(aLateDelivered.body).toEqual({
      eventId: 'evt_a_delivered_late',
      duplicate: false,
      applied: false,
      messageId: msgA.id,
      status: 'read',
    });

    // Mensagem B: read chega antes de delivered; failed posterior é ignorado.
    const bRead = await sendWebhook({
      event_id: 'evt_b_read',
      provider_message_id: msgB.providerMessageId,
      status: 'read',
    }).expect(200);
    expect(bRead.body).toMatchObject({ applied: true, status: 'read' });

    const bDelivered = await sendWebhook({
      event_id: 'evt_b_delivered',
      provider_message_id: msgB.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(bDelivered.body).toMatchObject({ applied: false, status: 'read' });

    const bFailed = await sendWebhook({
      event_id: 'evt_b_failed_after_read',
      provider_message_id: msgB.providerMessageId,
      status: 'failed',
    }).expect(200);
    expect(bFailed.body).toMatchObject({ applied: false, status: 'read' });

    // Mensagem C: delivered -> failed (terminal) -> read ignorado.
    const cDelivered = await sendWebhook({
      event_id: 'evt_c_delivered',
      provider_message_id: msgC.providerMessageId,
      status: 'delivered',
    }).expect(200);
    expect(cDelivered.body).toMatchObject({ applied: true, status: 'delivered' });

    const cFailed = await sendWebhook({
      event_id: 'evt_c_failed',
      provider_message_id: msgC.providerMessageId,
      status: 'failed',
    }).expect(200);
    expect(cFailed.body).toMatchObject({ applied: true, status: 'failed' });

    const cRead = await sendWebhook({
      event_id: 'evt_c_read_after_failed',
      provider_message_id: msgC.providerMessageId,
      status: 'read',
    }).expect(200);
    expect(cRead.body).toMatchObject({ applied: false, status: 'failed' });

    // Payload inválido e mensagem desconhecida.
    await sendWebhook({
      event_id: 'evt_bad_status',
      provider_message_id: msgA.providerMessageId,
      status: 'unknown',
    }).expect(400);
    await sendWebhook({
      provider_message_id: msgA.providerMessageId,
      status: 'read',
    }).expect(400);
    await sendWebhook({
      event_id: 'evt_extra_field',
      provider_message_id: msgA.providerMessageId,
      status: 'delivered',
      reason: 'not_in_contract',
    }).expect(400);
    await sendWebhook({
      event_id: 'evt_unknown_message',
      provider_message_id: 'pm_does_not_exist',
      status: 'delivered',
    }).expect(404);

    // 9 eventos aceitos: 3 de A, 3 de B e 3 de C. Duplicados/inválidos/desconhecidos não entram.
    const eventRepository = context.dataSource.getRepository(WebhookEvent);
    expect(await eventRepository.count()).toBe(9);
    expect(await eventRepository.countBy({ eventId: 'evt_bad_status' })).toBe(0);
    expect(await eventRepository.countBy({ eventId: 'evt_extra_field' })).toBe(0);
    expect(await eventRepository.countBy({ eventId: 'evt_unknown_message' })).toBe(0);

    const metrics = await request(server).get(`/campaigns/${campaignId}/metrics`).expect(200);
    expect(metrics.body).toEqual({
      campaignId,
      campaignStatus: CampaignStatus.COMPLETED,
      totalContacts: 6,
      validContacts: 4,
      invalidContacts: 2,
      messages: {
        total: 4,
        pending: 0,
        processing: 0,
        sent: 0,
        delivered: 0,
        read: 2,
        failed: 2,
      },
    });

    const messageUrl = (messageId: string) => `/campaigns/${campaignId}/messages/${messageId}`;

    const detailA = await request(server).get(messageUrl(msgA.id)).expect(200);
    expect(detailA.body).toMatchObject({
      id: msgA.id,
      body: 'Olá Ana, seu pedido 1001 saiu para entrega.',
      status: 'read',
      attempts: 1,
      failureReason: null,
      providerMessageId: msgA.providerMessageId,
    });
    expect(detailA.body.deliveredAt).toBeTruthy();
    expect(detailA.body.readAt).toBeTruthy();

    const detailB = await request(server).get(messageUrl(msgB.id)).expect(200);
    expect(detailB.body).toMatchObject({
      id: msgB.id,
      status: 'read',
      attempts: 1,
      failureReason: null,
      deliveredAt: null,
    });
    expect(detailB.body.readAt).toBeTruthy();

    const detailC = await request(server).get(messageUrl(msgC.id)).expect(200);
    expect(detailC.body).toMatchObject({
      id: msgC.id,
      status: 'failed',
      attempts: 1,
      failureReason: 'provider_reported_failed',
      readAt: null,
    });
    expect(detailC.body.deliveredAt).toBeTruthy();

    const detailD = await request(server).get(messageUrl(msgD.id)).expect(200);
    expect(detailD.body).toMatchObject({
      id: msgD.id,
      body: 'Olá Dora, seu pedido 1004 saiu para entrega.',
      status: 'failed',
      attempts: 1,
      failureReason: 'invalid_number',
      providerMessageId: null,
    });

    // Paginação determinística.
    const page1 = await getMessages(campaignId, '?page=1&limit=2').expect(200);
    const page2 = await getMessages(campaignId, '?page=2&limit=2').expect(200);
    expect(page1.body.meta).toEqual({ page: 1, limit: 2, total: 4, totalPages: 2 });
    expect(page2.body.meta).toEqual({ page: 2, limit: 2, total: 4, totalPages: 2 });
    const pagedIds = [
      ...page1.body.data.map((message: MessageDto) => message.id),
      ...page2.body.data.map((message: MessageDto) => message.id),
    ];
    expect(new Set(pagedIds).size).toBe(4);

    const beyond = await getMessages(campaignId, '?page=5&limit=2').expect(200);
    expect(beyond.body.data).toEqual([]);
    expect(beyond.body.meta.totalPages).toBe(2);

    // Filtro por status e consulta de motivos de falha/tentativas.
    const failed = await getMessages(campaignId, '?status=failed').expect(200);
    expect(failed.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(failed.body.data.map((message: MessageDto) => message.status)).toEqual([
      'failed',
      'failed',
    ]);
    expect(failed.body.data.map((message: MessageDto) => message.failureReason).sort()).toEqual([
      'invalid_number',
      'provider_reported_failed',
    ]);
    expect(failed.body.data.map((message: MessageDto) => message.attempts)).toEqual([1, 1]);

    const read = await getMessages(campaignId, '?status=read').expect(200);
    expect(read.body.meta.total).toBe(2);
    expect(read.body.data.every((message: MessageDto) => message.status === 'read')).toBe(true);

    const sent = await getMessages(campaignId, '?status=sent').expect(200);
    expect(sent.body.data).toEqual([]);
    expect(sent.body.meta.total).toBe(0);

    // Parâmetros inválidos e recursos inexistentes.
    await getMessages(campaignId, '?limit=101').expect(400);
    await getMessages(campaignId, '?page=0').expect(400);
    await getMessages(campaignId, '?status=unknown').expect(400);
    await getMessages('00000000-0000-4000-8000-000000000000').expect(404);
    await request(server)
      .get(`/campaigns/${campaignId}/messages/00000000-0000-4000-8000-000000000000`)
      .expect(404);
    await request(server).get(`/campaigns/${campaignId}/messages/not-a-uuid`).expect(400);
  });
});
