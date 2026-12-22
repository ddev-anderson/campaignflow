import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Campaign } from './campaign.entity';
import { ContactValidationStatus } from './campaign.enums';

@Entity({ name: 'contacts' })
@Index('IDX_contacts_campaign_id', ['campaignId'])
@Index('IDX_contacts_campaign_validation', ['campaignId', 'validationStatus'])
@Index('UQ_contacts_campaign_valid_phone', ['campaignId', 'phone'], {
  unique: true,
  where: `"validation_status" = 'valid' AND "phone" IS NOT NULL`,
})
export class Contact {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'campaign_id', type: 'uuid' })
  campaignId!: string;

  @ManyToOne(() => Campaign, (campaign) => campaign.contacts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'campaign_id' })
  campaign!: Campaign;

  @Column({ type: 'varchar', length: 32, nullable: true })
  phone!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  variables!: Record<string, unknown>;

  @Column({
    name: 'validation_status',
    type: 'enum',
    enum: ContactValidationStatus,
    enumName: 'contact_validation_status_enum',
  })
  validationStatus!: ContactValidationStatus;

  @Column({ name: 'validation_error', type: 'text', nullable: true })
  validationError!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
