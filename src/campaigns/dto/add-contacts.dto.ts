import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsObject, ValidateNested } from 'class-validator';
import { ContactInputDto } from './contact-input.dto';

export class AddContactsDto {
  @ApiProperty({
    description:
      'Lista de contatos. Cada item é validado individualmente; contatos inválidos são registrados com o motivo e não geram mensagens.',
    type: [ContactInputDto],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ContactInputDto)
  contacts!: ContactInputDto[];
}
