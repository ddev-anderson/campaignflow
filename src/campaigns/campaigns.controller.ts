import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Campaign } from './campaign.entity';
import { CampaignStartService, StartCampaignResponse } from './campaign-start.service';
import { AddContactsResponse, CampaignsService } from './campaigns.service';
import { AddContactsDto } from './dto/add-contacts.dto';
import { CreateCampaignDto } from './dto/create-campaign.dto';

const CAMPAIGN_EXAMPLE = {
  id: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
  name: 'Campanha de entrega',
  messageTemplate: 'Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.',
  status: 'draft',
  totalContacts: 0,
  createdAt: '2026-12-22T12:00:00.000Z',
  updatedAt: '2026-12-22T12:00:00.000Z',
};

@ApiTags('campaigns')
@Controller('campaigns')
export class CampaignsController {
  constructor(
    private readonly campaignsService: CampaignsService,
    private readonly campaignStartService: CampaignStartService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Cria uma campanha em estado draft' })
  @ApiCreatedResponse({
    description: 'Campanha criada',
    schema: { example: CAMPAIGN_EXAMPLE },
  })
  @ApiBadRequestResponse({ description: 'Payload inválido' })
  create(@Body() dto: CreateCampaignDto): Promise<Campaign> {
    return this.campaignsService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lista todas as campanhas (mais recentes primeiro)' })
  @ApiOkResponse({
    description: 'Lista de campanhas',
    schema: { example: [CAMPAIGN_EXAMPLE] },
  })
  findAll(): Promise<Campaign[]> {
    return this.campaignsService.findAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Consulta uma campanha por ID' })
  @ApiParam({ name: 'id', description: 'ID da campanha (UUID)', format: 'uuid' })
  @ApiOkResponse({
    description: 'Campanha encontrada',
    schema: { example: CAMPAIGN_EXAMPLE },
  })
  @ApiNotFoundResponse({ description: 'Campanha não encontrada' })
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<Campaign> {
    return this.campaignsService.findOne(id);
  }

  @Post(':id/contacts')
  @ApiOperation({
    summary: 'Cadastra uma lista de contatos na campanha',
    description:
      'Cada contato é validado individualmente. Registros inválidos ou duplicados são persistidos com validationStatus "invalid" e validationError, sem interromper o lote. O cadastro só é permitido enquanto a campanha está em draft.',
  })
  @ApiParam({ name: 'id', description: 'ID da campanha (UUID)', format: 'uuid' })
  @ApiBody({ type: AddContactsDto })
  @ApiCreatedResponse({
    description: 'Lote processado (contatos válidos e inválidos registrados)',
    schema: {
      example: {
        campaignId: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
        total: 3,
        valid: 2,
        invalid: 1,
        contacts: [
          {
            id: '8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d',
            campaignId: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
            phone: '5511999999999',
            variables: { nome: 'João', pedido: '12345' },
            validationStatus: 'valid',
            validationError: null,
            createdAt: '2026-12-22T12:01:00.000Z',
          },
          {
            id: '7b6a5c4d-3e2f-4a1b-8c0d-9e8f7a6b5c4d',
            campaignId: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
            phone: 'invalid',
            variables: { nome: 'Ana', pedido: '22222' },
            validationStatus: 'invalid',
            validationError: 'invalid_phone_format',
            createdAt: '2026-12-22T12:01:00.000Z',
          },
        ],
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Payload inválido (ex.: lista vazia)' })
  @ApiNotFoundResponse({ description: 'Campanha não encontrada' })
  @ApiConflictResponse({ description: 'Campanha já foi iniciada' })
  addContacts(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddContactsDto,
  ): Promise<AddContactsResponse> {
    return this.campaignsService.addContacts(id, dto);
  }

  @Post(':id/start')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Inicia o processamento assíncrono da campanha',
    description:
      'Cria uma mensagem pending por contato válido, muda a campanha para processing e publica um job individual por mensagem na fila BullMQ. A resposta não aguarda o envio. Iniciar novamente retorna 409.',
  })
  @ApiParam({ name: 'id', description: 'ID da campanha (UUID)', format: 'uuid' })
  @ApiAcceptedResponse({
    description: 'Campanha iniciada; mensagens serão processadas em background',
    schema: {
      example: {
        campaignId: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
        status: 'processing',
        totalContacts: 3,
        validContacts: 2,
        messagesCreated: 2,
        jobsEnqueued: 2,
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Campanha sem contatos válidos' })
  @ApiNotFoundResponse({ description: 'Campanha não encontrada' })
  @ApiConflictResponse({ description: 'Campanha já foi iniciada' })
  start(@Param('id', ParseUUIDPipe) id: string): Promise<StartCampaignResponse> {
    return this.campaignStartService.start(id);
  }
}
