import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { WebhookEventStatus } from './webhook-event-status.enum';

@Entity({ name: 'webhook_events' })
@Index('UQ_webhook_events_event_id', ['eventId'], { unique: true })
@Index('IDX_webhook_events_provider_message_id', ['providerMessageId'])
export class WebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'event_id', type: 'varchar', length: 255 })
  eventId!: string;

  @Column({ name: 'provider_message_id', type: 'varchar', length: 255 })
  providerMessageId!: string;

  @Column({
    type: 'enum',
    enum: WebhookEventStatus,
    enumName: 'webhook_event_status_enum',
  })
  status!: WebhookEventStatus;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt!: Date;
}
