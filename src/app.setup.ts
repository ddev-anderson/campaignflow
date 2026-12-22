import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/**
 * Configuração HTTP compartilhada entre o bootstrap (main.ts) e os testes de
 * integração, garantindo que ambos exercitem a mesma aplicação: ValidationPipe
 * global e documentação Swagger em /docs e /docs-json.
 */
export function configureApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('CampaignFlow API')
    .setDescription(
      'API REST para gerenciamento de campanhas e envio assíncrono de mensagens WhatsApp.',
    )
    .setVersion('1.0')
    .addTag('campaigns', 'Campanhas e contatos')
    .addTag('messages', 'Acompanhamento de mensagens e métricas')
    .addTag('webhooks', 'Atualizações do provedor')
    .addTag('health', 'Saúde da aplicação')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'docs-json' });
}
