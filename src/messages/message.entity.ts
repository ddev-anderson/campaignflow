import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Campaign } from '../campaigns/campaign.entity';
import { Contact } from '../campaigns/contact.entity';
import { MessageStatus } from './message.enums';

@Entity({ name: 'messages' })
@Unique('UQ_messages_campaign_contact', ['campaignId', 'contactId'])
@Index('UQ_messages_provider_message_id', ['providerMessageId'], { unique: true })
@Index('IDX_messages_campaign_status_created', ['campaignId', 'status', 'createdAt'])
@Index('IDX_messages_pending_unenqueued', ['createdAt'], {
  where: `"status" = 'pending' AND "queued_at" IS NULL`,
})
export class Message {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'campaign_id', type: 'uuid' })
  campaignId!: string;

  @ManyToOne(() => Campaign, (campaign) => campaign.messages, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'campaign_id' })
  campaign!: Campaign;

  @Column({ name: 'contact_id', type: 'uuid' })
  contactId!: string;

  @ManyToOne(() => Contact, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'contact_id' })
  contact!: Contact;

  /**
   * Texto final renderizado (template + variáveis do contato) registrado no
   * início da campanha, preservando exatamente o conteúdo enviado ao provedor.
   */
  @Column({ type: 'text', nullable: true })
  body!: string | null;

  @Column({ name: 'provider_message_id', type: 'varchar', length: 255, nullable: true })
  providerMessageId!: string | null;

  @Column({
    type: 'enum',
    enum: MessageStatus,
    enumName: 'message_status_enum',
    default: MessageStatus.PENDING,
  })
  status!: MessageStatus;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason!: string | null;

  /**
   * Momento em que o job correspondente foi confirmado na fila do BullMQ.
   * Usado pelo reconciliador para detectar mensagens pendentes que ficaram
   * órfãs entre o commit no PostgreSQL e a publicação no Redis.
   */
  @Column({ name: 'queued_at', type: 'timestamptz', nullable: true })
  queuedAt!: Date | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
  deliveredAt!: Date | null;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
