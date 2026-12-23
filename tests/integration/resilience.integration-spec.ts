import type { Server } from 'http';
import request from 'supertest';
import { Campaign } from '../../src/campaigns/campaign.entity';
import { CampaignStatus, ContactValidationStatus } from '../../src/campaigns/campaign.enums';
import { Contact } from '../../src/campaigns/contact.entity';
import { Message } from '../../src/messages/message.entity';
import { MessageStatus } from '../../src/messages/message.enums';
import { CircuitBreaker } from '../../src/provider/circuit-breaker';
import { FAKE_PROVIDER, ProviderSendInput } from '../../src/provider/provider.types';
import { QueueReconcilerService } from '../../src/queue/queue-reconciler.service';
import { sleep, waitFor } from '../utils/poll';
import { createTestApp, resetTestState, TestAppContext } from '../utils/test-app';
import { prepareTestDatabase } from '../utils/test-database';

type ProviderMode = 'success' | 'fail-once' | 'fail-always' | 'permanent';

const providerError = (status: number, message: string): Error => {
  const error = new Error(message) as Error & { status: number };
  error.status = status;
  return error;
};

describe('Resiliência com BullMQ real (integração)', () => {
  let context: TestAppContext;
  let server: Server;
  let circuitBreaker: CircuitBreaker;

  let mode: ProviderMode = 'success';
  let callCount = 0;
  const calls: ProviderSendInput[] = [];

  const provider = {
    sendMessage: jest.fn(async (input: ProviderSendInput) => {
      calls.push(input);
      callCount += 1;
      const currentCall = callCount;

      if (mode === 'fail-once' && currentCall === 1) {
        throw providerError(503, 'provider_unavailable');
      }
      if (mode === 'fail-always') {
        throw providerError(503, 'provider_unavailable');
      }
      if (mode === 'permanent') {
        throw providerError(400, 'invalid_number');
      }

      return { providerMessageId: `pm_mock_${currentCall}` };
    }),
  };

  async function createAndStart(name: string, phones: string[]): Promise<string> {
    const campaign = await request(server)
      .post('/campaigns')
      .send({ name, messageTemplate: 'Olá {{nome}}' })
      .expect(201);
    const campaignId = campaign.body.id as string;

    await request(server)
      .post(`/campaigns/${campaignId}/contacts`)
      .send({
        contacts: phones.map((phone, index) => ({
          phone,
          variables: { nome: `Contato ${index + 1}` },
        })),
      })
      .expect(201);

    await request(server).post(`/campaigns/${campaignId}/start`).expect(202);
    return campaignId;
  }

  beforeAll(async () => {
    await prepareTestDatabase();
    context = await createTestApp((builder) =>
      builder.overrideProvider(FAKE_PROVIDER).useValue(provider),
    );
    server = context.app.getHttpServer() as Server;
    circuitBreaker = context.app.get(CircuitBreaker);
  });

  afterAll(async () => {
    await context.app.close();
  });

  beforeEach(async () => {
    await resetTestState(context);
    circuitBreaker.onSuccess();
    provider.sendMessage.mockClear();
    calls.length = 0;
    callCount = 0;
    mode = 'success';
  });

  it('retries a transient failure with backoff and records the successful attempt', async () => {
    mode = 'fail-once';
    const campaignId = await createAndStart('Retry transitório', ['5511999990001']);
    const messageRepository = context.dataSource.getRepository(Message);

    const [message] = await waitFor(
      'message to be sent after a transient failure',
      async () => {
        const rows = await messageRepository.find({ where: { campaignId } });
        return rows.length === 1 && rows[0].status === MessageStatus.SENT ? rows : null;
      },
      15000,
    );

    expect(provider.sendMessage).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);
    expect(message.attempts).toBe(2);
    expect(message.failureReason).toBeNull();
    expect(message.providerMessageId).toBe('pm_mock_2');
    expect(message.sentAt).toBeInstanceOf(Date);

    const campaignRepository = context.dataSource.getRepository(Campaign);
    const campaign = await waitFor(
      'campaign to be marked as completed',
      async () => {
        const stored = await campaignRepository.findOneBy({ id: campaignId });
        return stored?.status === CampaignStatus.COMPLETED ? stored : null;
      },
      5000,
    );
    expect(campaign.status).toBe(CampaignStatus.COMPLETED);
  });

  it('does not retry a permanent provider failure and marks the message as failed', async () => {
    mode = 'permanent';
    const campaignId = await createAndStart('Erro permanente', ['551199990000']);
    const messageRepository = context.dataSource.getRepository(Message);

    const [message] = await waitFor(
      'message to be marked as failed',
      async () => {
        const rows = await messageRepository.find({ where: { campaignId } });
        return rows.length === 1 && rows[0].status === MessageStatus.FAILED ? rows : null;
      },
      15000,
    );

    // Espera maior que o backoff (50ms): se houvesse retry indevido, ele já teria ocorrido.
    await sleep(300);

    expect(provider.sendMessage).toHaveBeenCalledTimes(1);
    expect(message.attempts).toBe(1);
    expect(message.failureReason).toBe('invalid_number');
    expect(message.providerMessageId).toBeNull();
    expect(message.sentAt).toBeNull();

    const campaignRepository = context.dataSource.getRepository(Campaign);
    const campaign = await waitFor(
      'campaign to be marked as completed after permanent failure',
      async () => {
        const stored = await campaignRepository.findOneBy({ id: campaignId });
        return stored?.status === CampaignStatus.COMPLETED ? stored : null;
      },
      5000,
    );
    expect(campaign.status).toBe(CampaignStatus.COMPLETED);
  });

  it('opens the circuit, defers jobs without consuming attempts and recovers after the reset timeout', async () => {
    mode = 'fail-always';
    const campaignId = await createAndStart('Circuit breaker', [
      '5511888880001',
      '5511888880002',
      '5511888880003',
      '5511888880004',
    ]);
    const messageRepository = context.dataSource.getRepository(Message);
    const campaignRepository = context.dataSource.getRepository(Campaign);

    // Threshold = 2: após duas falhas transitórias o circuito abre.
    await waitFor(
      'provider failure threshold to be reached',
      async () => calls.length >= 2,
      10000,
      20,
    );

    // Tempo suficiente para os jobs em backoff (50ms) e os demais jobs serem adiados,
    // permanecendo bem abaixo do resetTimeout (2000ms).
    await sleep(350);

    expect(calls).toHaveLength(2);
    const pending = await messageRepository.find({ where: { campaignId } });
    expect(pending).toHaveLength(4);
    expect(pending.every((message) => message.status === MessageStatus.PENDING)).toBe(true);
    // Apenas as duas chamadas que falharam consumiram tentativas; os adiamentos não.
    expect(pending.reduce((sum, message) => sum + message.attempts, 0)).toBe(2);
    expect(pending.some((message) => message.attempts === 0)).toBe(true);

    mode = 'success';

    const sent = await waitFor(
      'all messages to be sent after the circuit recovers',
      async () => {
        const rows = await messageRepository.find({ where: { campaignId } });
        return rows.length === 4 && rows.every((message) => message.status === MessageStatus.SENT)
          ? rows
          : null;
      },
      20000,
    );

    // 2 chamadas que falharam + 4 envios bem-sucedidos.
    expect(calls).toHaveLength(6);
    // Cada tentativa registrada corresponde a uma chamada real ao provedor.
    expect(sent.reduce((sum, message) => sum + message.attempts, 0)).toBe(6);
    for (const message of sent) {
      expect(message.attempts).toBeGreaterThanOrEqual(1);
      expect(message.failureReason).toBeNull();
      expect(message.providerMessageId).toMatch(/^pm_mock_/);
      expect(message.sentAt).toBeInstanceOf(Date);
    }

    const campaign = await waitFor(
      'campaign to be marked as completed after recovery',
      async () => {
        const stored = await campaignRepository.findOneBy({ id: campaignId });
        return stored?.status === CampaignStatus.COMPLETED ? stored : null;
      },
      5000,
    );
    expect(campaign.status).toBe(CampaignStatus.COMPLETED);
  });

  it('re-enqueues persisted pending messages that were never published to Redis', async () => {
    // Simula o cenário em que o PostgreSQL recebeu o commit, mas o processo caiu
    // (ou o Redis falhou) antes de adicionar os jobs à fila.
    const campaignRepository = context.dataSource.getRepository(Campaign);
    const contactRepository = context.dataSource.getRepository(Contact);
    const messageRepository = context.dataSource.getRepository(Message);

    const campaign = await campaignRepository.save(
      campaignRepository.create({
        name: 'Mensagens órfãs',
        messageTemplate: 'Olá {{nome}}',
        status: CampaignStatus.PROCESSING,
        totalContacts: 2,
      }),
    );

    const messageIds: string[] = [];
    for (const [index, phone] of ['5511777770001', '5511777770002'].entries()) {
      const contact = await contactRepository.save(
        contactRepository.create({
          campaignId: campaign.id,
          phone,
          variables: { nome: `Órfã ${index + 1}` },
          validationStatus: ContactValidationStatus.VALID,
          validationError: null,
        }),
      );
      const message = await messageRepository.save(
        messageRepository.create({
          campaignId: campaign.id,
          contactId: contact.id,
          status: MessageStatus.PENDING,
          attempts: 0,
          queuedAt: null,
        }),
      );
      messageIds.push(message.id);
    }

    const reconciler = context.app.get(QueueReconcilerService);
    await expect(reconciler.reconcile()).resolves.toBe(2);

    const sent = await waitFor(
      'orphaned messages to be processed after reconciliation',
      async () => {
        const rows = await messageRepository.find({ where: { campaignId: campaign.id } });
        return rows.length === 2 && rows.every((message) => message.status === MessageStatus.SENT)
          ? rows
          : null;
      },
      10000,
    );

    expect(calls).toHaveLength(2);
    for (const message of sent) {
      expect(messageIds).toContain(message.id);
      expect(message.attempts).toBe(1);
      expect(message.queuedAt).toBeInstanceOf(Date);
      expect(message.providerMessageId).toMatch(/^pm_mock_/);
      expect(message.failureReason).toBeNull();
    }

    // Uma nova execução não encontra mais mensagens órfãs nem gera chamadas extras.
    await expect(reconciler.reconcile()).resolves.toBe(0);
    expect(calls).toHaveLength(2);

    const completed = await waitFor(
      'campaign to be marked as completed after reconciliation',
      async () => {
        const stored = await campaignRepository.findOneBy({ id: campaign.id });
        return stored?.status === CampaignStatus.COMPLETED ? stored : null;
      },
      5000,
    );
    expect(completed.status).toBe(CampaignStatus.COMPLETED);
  });
});
