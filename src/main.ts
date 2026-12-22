import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.enableShutdownHooks();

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
  SwaggerModule.setup('docs', app, document);

  const port = app.get(ConfigService).getOrThrow<number>('PORT');
  await app.listen(port, '0.0.0.0');

  Logger.log(`CampaignFlow API running on http://localhost:${port} (Swagger: /docs)`, 'Bootstrap');
}

void bootstrap();
