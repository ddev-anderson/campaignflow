import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Campaign } from './campaigns/campaign.entity';
import { CampaignsModule } from './campaigns/campaigns.module';
import { Contact } from './campaigns/contact.entity';
import { validateEnv } from './config/env.validation';
import { HealthModule } from './health/health.module';
import { Message } from './messages/message.entity';
import { MessagesModule } from './messages/messages.module';
import { RedisModule } from './redis/redis.module';
import { WebhookEvent } from './webhooks/webhook-event.entity';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env'],
      validate: validateEnv,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.getOrThrow<string>('DATABASE_URL'),
        entities: [Campaign, Contact, Message, WebhookEvent],
        synchronize: false,
        migrationsRun: false,
        ssl: config.get<boolean>('DB_SSL', false) ? { rejectUnauthorized: false } : false,
        retryAttempts: 5,
        retryDelay: 2000,
      }),
    }),
    RedisModule,
    HealthModule,
    CampaignsModule,
    MessagesModule,
    WebhooksModule,
  ],
})
export class AppModule {}
