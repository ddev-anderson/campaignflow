import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { HealthResponse, HealthService } from './health.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Verifica a saúde da API e suas dependências (PostgreSQL e Redis)' })
  @ApiOkResponse({
    description: 'Aplicação e dependências operacionais',
    schema: {
      example: {
        status: 'ok',
        dependencies: { postgres: 'up', redis: 'up' },
      },
    },
  })
  @ApiServiceUnavailableResponse({ description: 'Alguma dependência indisponível' })
  async check(): Promise<HealthResponse> {
    const result = await this.healthService.check();

    if (result.status !== 'ok') {
      throw new ServiceUnavailableException(result);
    }

    return result;
  }
}
