import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  CampaignInsightsService,
  CampaignMetrics,
  PaginatedMessages,
} from './campaign-insights.service';
import { ListMessagesQueryDto } from './dto/list-messages-query.dto';
import { Message } from './message.entity';
import { MessageStatus } from './message.enums';

const MESSAGE_EXAMPLE = {
  id: '4c5d6e7f-8a9b-4c1d-9e2f-3a4b5c6d7e8f',
  campaignId: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
  contactId: '8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d',
  body: 'Olá João, seu pedido 12345 saiu para entrega.',
  providerMessageId: 'pm_8f2c1d3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f',
  status: 'read',
  attempts: 1,
  failureReason: null,
  queuedAt: '2026-12-22T12:01:00.000Z',
  sentAt: '2026-12-22T12:01:01.000Z',
  deliveredAt: '2026-12-22T12:01:05.000Z',
  readAt: '2026-12-22T12:01:10.000Z',
  createdAt: '2026-12-22T12:01:00.000Z',
  updatedAt: '2026-12-22T12:01:10.000Z',
};

const METRICS_EXAMPLE = {
  campaignId: '3f1c2a9e-8b7d-4c6f-9a1e-2d3c4b5a6f70',
  campaignStatus: 'completed',
  totalContacts: 5,
  validContacts: 4,
  invalidContacts: 1,
  messages: {
    total: 4,
    pending: 0,
    processing: 0,
    sent: 1,
    delivered: 0,
    read: 2,
    failed: 1,
  },
};

@ApiTags('messages')
@Controller('campaigns')
export class CampaignInsightsController {
  constructor(private readonly campaignInsightsService: CampaignInsightsService) {}

  @Get(':id/metrics')
  @ApiOperation({
    summary: 'Consulta as métricas de acompanhamento da campanha',
    description:
      'Indicadores calculados a partir dos dados persistidos no PostgreSQL: contatos totais/inválidos e mensagens por status.',
  })
  @ApiParam({ name: 'id', description: 'ID da campanha (UUID)', format: 'uuid' })
  @ApiOkResponse({
    description: 'Métricas da campanha',
    schema: { example: METRICS_EXAMPLE },
  })
  @ApiNotFoundResponse({ description: 'Campanha não encontrada' })
  getMetrics(@Param('id', ParseUUIDPipe) id: string): Promise<CampaignMetrics> {
    return this.campaignInsightsService.getMetrics(id);
  }

  @Get(':id/messages')
  @ApiOperation({
    summary: 'Lista as mensagens da campanha com paginação e filtro por status',
  })
  @ApiParam({ name: 'id', description: 'ID da campanha (UUID)', format: 'uuid' })
  @ApiQuery({ name: 'status', required: false, enum: MessageStatus })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', default: 1, minimum: 1 },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 },
  })
  @ApiOkResponse({
    description: 'Página de mensagens (ordenadas por criação)',
    schema: {
      example: {
        data: [MESSAGE_EXAMPLE],
        meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Parâmetros de consulta inválidos' })
  @ApiNotFoundResponse({ description: 'Campanha não encontrada' })
  listMessages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesQueryDto,
  ): Promise<PaginatedMessages> {
    return this.campaignInsightsService.listMessages(id, query);
  }

  @Get(':id/messages/:messageId')
  @ApiOperation({
    summary: 'Consulta uma mensagem específica da campanha',
    description:
      'Retorna o texto final enviado (body), status, quantidade de tentativas, motivo da última falha, identificador no provedor e timestamps.',
  })
  @ApiParam({ name: 'id', description: 'ID da campanha (UUID)', format: 'uuid' })
  @ApiParam({ name: 'messageId', description: 'ID da mensagem (UUID)', format: 'uuid' })
  @ApiOkResponse({
    description: 'Mensagem encontrada',
    schema: { example: MESSAGE_EXAMPLE },
  })
  @ApiNotFoundResponse({ description: 'Campanha ou mensagem não encontrada' })
  getMessage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ): Promise<Message> {
    return this.campaignInsightsService.getMessage(id, messageId);
  }
}
