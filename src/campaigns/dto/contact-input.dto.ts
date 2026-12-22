import { ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';

/**
 * Item do lote de contatos. A validação de negócio (telefone, duplicidade e
 * variáveis) é feita contato a contato no service, para que registros inválidos
 * sejam persistidos para auditoria sem interromper o lote.
 */
export class ContactInputDto {
  @ApiPropertyOptional({
    description:
      'Telefone com 10 a 15 dígitos, sem separadores ("+" opcional). Valores ausentes ou inválidos geram um contato com validationStatus "invalid".',
    example: '5511999999999',
    nullable: true,
  })
  @Allow()
  phone?: unknown;

  @ApiPropertyOptional({
    description: 'Variáveis dinâmicas utilizadas no template da campanha.',
    example: { nome: 'João', pedido: '12345' },
    type: 'object',
    additionalProperties: true,
    nullable: true,
  })
  @Allow()
  variables?: unknown;
}
