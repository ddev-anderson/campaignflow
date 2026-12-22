import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { WebhookEventStatus } from '../webhook-event-status.enum';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ProviderWebhookDto {
  @ApiProperty({
    description: 'Identificador único do evento gerado pelo provedor (chave de idempotência)',
    example: 'evt_001',
    maxLength: 255,
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  event_id!: string;

  @ApiProperty({
    description: 'Identificador da mensagem retornado pelo provedor no envio',
    example: 'pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f',
    maxLength: 255,
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  provider_message_id!: string;

  @ApiProperty({
    description: 'Novo status reportado pelo provedor',
    enum: WebhookEventStatus,
    example: WebhookEventStatus.DELIVERED,
  })
  @IsEnum(WebhookEventStatus)
  status!: WebhookEventStatus;
}
