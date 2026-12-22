import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Message } from '../messages/message.entity';
import { CampaignStatus } from './campaign.enums';
import { Contact } from './contact.entity';

@Entity({ name: 'campaigns' })
export class Campaign {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ name: 'message_template', type: 'text' })
  messageTemplate!: string;

  @Column({
    type: 'enum',
    enum: CampaignStatus,
    enumName: 'campaign_status_enum',
    default: CampaignStatus.DRAFT,
  })
  status!: CampaignStatus;

  @Column({ name: 'total_contacts', type: 'integer', default: 0 })
  totalContacts!: number;

  @OneToMany(() => Contact, (contact) => contact.campaign)
  contacts!: Contact[];

  @OneToMany(() => Message, (message) => message.campaign)
  messages!: Message[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
