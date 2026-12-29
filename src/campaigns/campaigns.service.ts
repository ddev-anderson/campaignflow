import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { extractTemplateVariables } from '../common/template.util';
import { Campaign } from './campaign.entity';
import { CampaignStatus, ContactValidationStatus } from './campaign.enums';
import { Contact } from './contact.entity';
import { validateContactInput } from './contact-validator';
import { AddContactsDto } from './dto/add-contacts.dto';
import { CreateCampaignDto } from './dto/create-campaign.dto';

export interface AddContactsResponse {
  campaignId: string;
  total: number;
  valid: number;
  invalid: number;
  contacts: Contact[];
}

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    @InjectRepository(Campaign) private readonly campaignRepository: Repository<Campaign>,
    @InjectRepository(Contact) private readonly contactRepository: Repository<Contact>,
    private readonly dataSource: DataSource,
  ) {}

  async create(dto: CreateCampaignDto): Promise<Campaign> {
    this.logger.log(`Creating campaign "${dto.name}"`);

    const campaign = this.campaignRepository.create({
      name: dto.name,
      messageTemplate: dto.messageTemplate,
      status: CampaignStatus.DRAFT,
      totalContacts: 0,
    });

    const saved = await this.campaignRepository.save(campaign);
    this.logger.log(`Campaign ${saved.id} created`);

    return saved;
  }

  findAll(): Promise<Campaign[]> {
    return this.campaignRepository.find({ order: { createdAt: 'DESC' } });
  }

  async findOne(id: string): Promise<Campaign> {
    const campaign = await this.campaignRepository.findOne({ where: { id } });

    if (!campaign) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    return campaign;
  }

  /**
   * Cadastra o lote de contatos em uma única transação.
   * O lock pessimista na campanha serializa cadastros concorrentes e impede
   * que contatos sejam adicionados enquanto a campanha é iniciada.
   */
  async addContacts(campaignId: string, dto: AddContactsDto): Promise<AddContactsResponse> {
    this.logger.log(`Adding ${dto.contacts.length} contacts to campaign ${campaignId}`);

    const result = await this.dataSource.transaction(async (manager) => {
      const campaignRepository = manager.getRepository(Campaign);
      const contactRepository = manager.getRepository(Contact);

      const campaign = await campaignRepository.findOne({
        where: { id: campaignId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!campaign) {
        throw new NotFoundException(`Campaign ${campaignId} not found`);
      }

      if (campaign.status !== CampaignStatus.DRAFT) {
        throw new ConflictException('Contacts cannot be added after the campaign has been started');
      }

      const existingValidContacts = await contactRepository.find({
        where: { campaignId, validationStatus: ContactValidationStatus.VALID },
        select: { id: true, phone: true },
      });

      const validPhones = new Set<string>();
      for (const contact of existingValidContacts) {
        if (contact.phone) {
          validPhones.add(contact.phone);
        }
      }

      const requiredVariables = extractTemplateVariables(campaign.messageTemplate);
      const contactsToSave: Contact[] = [];

      for (const input of dto.contacts) {
        const validation = validateContactInput(input, requiredVariables, validPhones);

        if (validation.validationStatus === ContactValidationStatus.VALID && validation.phone) {
          validPhones.add(validation.phone);
        }

        contactsToSave.push(
          contactRepository.create({
            campaignId,
            phone: validation.phone,
            variables: validation.variables,
            validationStatus: validation.validationStatus,
            validationError: validation.validationError,
          }),
        );
      }

      const savedContacts = await contactRepository.save(contactsToSave, { chunk: 500 });

      campaign.totalContacts = await contactRepository.count({ where: { campaignId } });
      await campaignRepository.save(campaign);

      const valid = savedContacts.filter(
        (contact) => contact.validationStatus === ContactValidationStatus.VALID,
      ).length;

      return {
        campaignId,
        total: savedContacts.length,
        valid,
        invalid: savedContacts.length - valid,
        contacts: savedContacts,
      };
    });

    this.logger.log(
      `Campaign ${campaignId}: ${result.total} contacts added ` +
        `(${result.valid} valid, ${result.invalid} invalid)`,
    );

    return result;
  }
}
