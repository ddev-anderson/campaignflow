import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateCampaignDto {
  @ApiProperty({
    description: 'Nome da campanha',
    example: 'Campanha de entrega',
    maxLength: 255,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({
    description:
      'Template da mensagem. Variáveis dinâmicas usam o formato {{nome}} e serão substituídas pelas variáveis de cada contato.',
    example: 'Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.',
    maxLength: 4096,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  messageTemplate!: string;
}
