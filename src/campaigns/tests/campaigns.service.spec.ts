import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { Campaign } from '../campaign.entity';
import { CampaignStatus, ContactValidationStatus } from '../campaign.enums';
import { CampaignsService } from '../campaigns.service';
import { Contact } from '../contact.entity';
import { AddContactsDto } from '../dto/add-contacts.dto';

describe('CampaignsService', () => {
  let campaignRepository: {
    create: jest.Mock;
    save: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
  };
  let contactRepository: { create: jest.Mock; find: jest.Mock; save: jest.Mock; count: jest.Mock };
  let txCampaignRepository: { findOne: jest.Mock; save: jest.Mock };
  let txContactRepository: {
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    count: jest.Mock;
  };
  let manager: { getRepository: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let service: CampaignsService;

  const baseCampaign = (): Campaign =>
    ({
      id: 'campaign-1',
      name: 'Campanha de entrega',
      messageTemplate: 'Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.',
      status: CampaignStatus.DRAFT,
      totalContacts: 0,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    }) as Campaign;

  beforeEach(() => {
    campaignRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({
        ...value,
        id: 'campaign-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
      find: jest.fn(),
      findOne: jest.fn(),
    };

    contactRepository = {
      create: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
      count: jest.fn(),
    };

    txCampaignRepository = {
      findOne: jest.fn(),
      save: jest.fn(async (campaign) => campaign),
    };

    txContactRepository = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((value) => value),
      save: jest.fn(async (contacts: Partial<Contact>[]) =>
        contacts.map((contact, index) => ({
          ...contact,
          id: `contact-${index + 1}`,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        })),
      ),
      count: jest.fn(),
    };

    manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === Campaign ? txCampaignRepository : txContactRepository,
      ),
    };

    dataSource = {
      transaction: jest.fn(async (callback: (m: typeof manager) => unknown) => callback(manager)),
    };

    service = new CampaignsService(
      campaignRepository as unknown as Repository<Campaign>,
      contactRepository as unknown as Repository<Contact>,
      dataSource as unknown as DataSource,
    );
  });

  describe('create', () => {
    it('creates a campaign in draft status with zero contacts', async () => {
      const result = await service.create({
        name: 'Campanha de entrega',
        messageTemplate: 'Olá {{nome}}',
      });

      expect(campaignRepository.create).toHaveBeenCalledWith({
        name: 'Campanha de entrega',
        messageTemplate: 'Olá {{nome}}',
        status: CampaignStatus.DRAFT,
        totalContacts: 0,
      });
      expect(campaignRepository.save).toHaveBeenCalled();
      expect(result).toMatchObject({
        id: 'campaign-1',
        name: 'Campanha de entrega',
        status: CampaignStatus.DRAFT,
        totalContacts: 0,
      });
    });
  });

  describe('findAll', () => {
    it('lists campaigns ordered by creation date descending', async () => {
      const campaigns = [baseCampaign()];
      campaignRepository.find.mockResolvedValue(campaigns);

      await expect(service.findAll()).resolves.toBe(campaigns);
      expect(campaignRepository.find).toHaveBeenCalledWith({ order: { createdAt: 'DESC' } });
    });
  });

  describe('findOne', () => {
    it('returns the campaign when it exists', async () => {
      const campaign = baseCampaign();
      campaignRepository.findOne.mockResolvedValue(campaign);

      await expect(service.findOne('campaign-1')).resolves.toBe(campaign);
      expect(campaignRepository.findOne).toHaveBeenCalledWith({ where: { id: 'campaign-1' } });
    });

    it('throws NotFoundException when the campaign does not exist', async () => {
      campaignRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('addContacts', () => {
    it('persists valid and invalid contacts and reports a summary without interrupting the batch', async () => {
      txCampaignRepository.findOne.mockResolvedValue(baseCampaign());
      txContactRepository.count.mockResolvedValue(6);

      const dto: AddContactsDto = {
        contacts: [
          { phone: '5511999999999', variables: { nome: 'João', pedido: '12345' } },
          { phone: '+5511999999999', variables: { nome: 'João 2', pedido: '22222' } },
          { phone: '5511888888888', variables: { nome: 'Maria' } },
          { phone: '123', variables: { nome: 'Ana', pedido: '33333' } },
          { phone: '   ', variables: { nome: 'Sem telefone', pedido: '44444' } },
          { variables: { nome: 'Sem telefone 2', pedido: '55555' } },
        ],
      };

      const result = await service.addContacts('campaign-1', dto);

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(txCampaignRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'campaign-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(txContactRepository.save).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ phone: '5511999999999' }),
          expect.objectContaining({ phone: '5511999999999', validationError: 'duplicate_phone' }),
        ]),
        { chunk: 500 },
      );

      expect(result.total).toBe(6);
      expect(result.valid).toBe(1);
      expect(result.invalid).toBe(5);
      expect(result.campaignId).toBe('campaign-1');

      const saved = txContactRepository.save.mock.calls[0][0] as Array<Partial<Contact>>;
      expect(saved).toHaveLength(6);
      expect(saved.map((contact) => contact.validationStatus)).toEqual([
        ContactValidationStatus.VALID,
        ContactValidationStatus.INVALID,
        ContactValidationStatus.INVALID,
        ContactValidationStatus.INVALID,
        ContactValidationStatus.INVALID,
        ContactValidationStatus.INVALID,
      ]);
      expect(saved.map((contact) => contact.validationError)).toEqual([
        null,
        'duplicate_phone',
        'missing_variables: pedido',
        'invalid_phone_format',
        'missing_phone',
        'missing_phone',
      ]);
      expect(saved[0].variables).toEqual({ nome: 'João', pedido: '12345' });
      expect(txContactRepository.count).toHaveBeenCalledWith({
        where: { campaignId: 'campaign-1' },
      });
      expect(txCampaignRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'campaign-1', totalContacts: 6 }),
      );
    });

    it('marks contacts with phones already registered as valid in the campaign as duplicates', async () => {
      txCampaignRepository.findOne.mockResolvedValue(baseCampaign());
      txContactRepository.find.mockResolvedValue([{ id: 'existing', phone: '5511999999999' }]);
      txContactRepository.count.mockResolvedValue(2);

      const result = await service.addContacts('campaign-1', {
        contacts: [{ phone: '+5511999999999', variables: { nome: 'João', pedido: '1' } }],
      });

      expect(txContactRepository.find).toHaveBeenCalledWith({
        where: { campaignId: 'campaign-1', validationStatus: ContactValidationStatus.VALID },
        select: { id: true, phone: true },
      });
      expect(result.valid).toBe(0);
      expect(result.invalid).toBe(1);
      expect(result.contacts[0].validationError).toBe('duplicate_phone');
    });

    it('does not block a valid contact when an earlier invalid record used the same phone', async () => {
      txCampaignRepository.findOne.mockResolvedValue(baseCampaign());
      txContactRepository.count.mockResolvedValue(2);

      const result = await service.addContacts('campaign-1', {
        contacts: [
          { phone: '5511999999999', variables: { nome: 'João' } },
          { phone: '5511999999999', variables: { nome: 'João', pedido: '12345' } },
        ],
      });

      expect(result.valid).toBe(1);
      expect(result.invalid).toBe(1);
      expect(result.contacts[0].validationError).toBe('missing_variables: pedido');
      expect(result.contacts[1].validationStatus).toBe(ContactValidationStatus.VALID);
      expect(result.contacts[1].validationError).toBeNull();
    });

    it('accepts contacts without variables when the template has no placeholders', async () => {
      txCampaignRepository.findOne.mockResolvedValue({
        ...baseCampaign(),
        messageTemplate: 'Mensagem fixa.',
      });
      txContactRepository.count.mockResolvedValue(1);

      const result = await service.addContacts('campaign-1', {
        contacts: [{ phone: '5511999999999' }],
      });

      expect(result.valid).toBe(1);
      expect(result.contacts[0].variables).toEqual({});
    });

    it('updates totalContacts from the persisted count, including previously invalid contacts', async () => {
      txCampaignRepository.findOne.mockResolvedValue(baseCampaign());
      txContactRepository.count.mockResolvedValue(10);

      await service.addContacts('campaign-1', {
        contacts: [{ phone: '5511999999999', variables: { nome: 'João', pedido: '1' } }],
      });

      expect(txCampaignRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ totalContacts: 10 }),
      );
    });

    it('throws NotFoundException without writing when the campaign does not exist', async () => {
      txCampaignRepository.findOne.mockResolvedValue(null);

      await expect(
        service.addContacts('missing', {
          contacts: [{ phone: '5511999999999', variables: { nome: 'João', pedido: '1' } }],
        }),
      ).rejects.toThrow(NotFoundException);

      expect(txContactRepository.save).not.toHaveBeenCalled();
      expect(txCampaignRepository.save).not.toHaveBeenCalled();
    });

    it.each([CampaignStatus.PROCESSING, CampaignStatus.COMPLETED])(
      'throws ConflictException when the campaign is %s',
      async (status) => {
        txCampaignRepository.findOne.mockResolvedValue({ ...baseCampaign(), status });

        await expect(
          service.addContacts('campaign-1', {
            contacts: [{ phone: '5511999999999', variables: { nome: 'João', pedido: '1' } }],
          }),
        ).rejects.toThrow(ConflictException);

        expect(txContactRepository.save).not.toHaveBeenCalled();
        expect(txCampaignRepository.save).not.toHaveBeenCalled();
      },
    );
  });
});
