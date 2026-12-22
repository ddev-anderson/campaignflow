import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { DataSource } from 'typeorm';

loadEnv();

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgresql://campaignflow:campaignflow@localhost:5432/campaignflow';

/**
 * DataSource usado exclusivamente pela CLI do TypeORM (migrations).
 * A aplicação NestJS configura o TypeORM via TypeOrmModule.
 */
export default new DataSource({
  type: 'postgres',
  url: databaseUrl,
  entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
  migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
  synchronize: false,
  migrationsRun: false,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
