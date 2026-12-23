import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { MessageQueueService } from '../../src/queue/message-queue.service';

export interface TestAppContext {
  app: INestApplication;
  dataSource: DataSource;
  queueService: MessageQueueService;
}

/**
 * Cria a aplicação completa (API + worker + reconciliador) com as mesmas
 * configurações globais do main.ts, apontando para o banco/Redis de teste.
 */
export async function createTestApp(
  configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
): Promise<TestAppContext> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  const moduleRef = await (configure ? configure(builder) : builder).compile();

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);

  await app.init();

  const context: TestAppContext = {
    app,
    dataSource: app.get(DataSource),
    queueService: app.get(MessageQueueService),
  };

  await resetTestState(context);
  return context;
}

/**
 * Limpa tabelas e fila entre cenários. Deve ser chamado apenas com o worker ocioso.
 */
export async function resetTestState(
  context: Pick<TestAppContext, 'dataSource' | 'queueService'>,
): Promise<void> {
  await context.queueService.getQueue().obliterate({ force: true });
  await context.dataSource.query(
    'TRUNCATE TABLE webhook_events, messages, contacts, campaigns RESTART IDENTITY CASCADE',
  );
}
