import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ProviderWebhookDto } from './dto/provider-webhook.dto';
import { ProviderWebhookResult, WebhooksService } from './webhooks.service';

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Post('provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Recebe atualizações de status do provedor',
    description:
      'Idempotente por event_id. Eventos duplicados são ignorados com 200. Eventos fora de ordem não regridem o status: sent -> delivered -> read; read e failed são terminais. O evento e a atualização da mensagem são gravados na mesma transação.',
  })
  @ApiBody({ type: ProviderWebhookDto })
  @ApiOkResponse({
    description: 'Evento processado, aplicado sem alteração de status ou ignorado por duplicidade',
    schema: {
      example: {
        eventId: 'evt_001',
        duplicate: false,
        applied: true,
        messageId: '4c5d6e7f-8a9b-4c1d-9e2f-3a4b5c6d7e8f',
        status: 'delivered',
      },
    },
  })
  @ApiBadRequestResponse({
    description: 'Payload inválido (event_id, provider_message_id ou status ausente/inválido)',
  })
  @ApiNotFoundResponse({
    description:
      'Mensagem não encontrada para o provider_message_id informado (evento não é registrado)',
  })
  receiveProviderWebhook(@Body() dto: ProviderWebhookDto): Promise<ProviderWebhookResult> {
    return this.webhooksService.handle(dto);
  }
}
