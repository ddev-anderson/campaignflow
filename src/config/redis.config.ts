import { ConfigService } from '@nestjs/config';

export interface RedisConnectionOptions {
  host: string;
  port: number;
  db: number;
  password?: string;
}

export function getRedisConnectionOptions(config: ConfigService): RedisConnectionOptions {
  const password = config.get<string>('REDIS_PASSWORD');

  return {
    host: config.get<string>('REDIS_HOST', 'localhost'),
    port: Number(config.get<number>('REDIS_PORT', 6379)),
    db: Number(config.get<number>('REDIS_DB', 0)),
    ...(password ? { password } : {}),
  };
}
