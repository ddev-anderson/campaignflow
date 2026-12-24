import { DataSource } from 'typeorm';
import { AddMessageBody1797800000001 } from '../../src/database/migrations/1797800000001-AddMessageBody';
import { InitialSchema1797800000000 } from '../../src/database/migrations/1797800000000-InitialSchema';

export function getTestDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL must be configured for integration tests');
  }
  return url;
}

async function ensureTestDatabaseExists(databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';

  const adminDataSource = new DataSource({
    type: 'postgres',
    url: adminUrl.toString(),
    ssl: false,
  });

  await adminDataSource.initialize();
  try {
    const existing = await adminDataSource.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      databaseName,
    ]);

    if (existing.length === 0) {
      const quotedName = databaseName.replace(/"/g, '""');
      await adminDataSource.query(`CREATE DATABASE "${quotedName}"`);
    }
  } finally {
    await adminDataSource.destroy();
  }
}

/**
 * Garante que o banco de teste existe e está com as migrations aplicadas.
 * Idempotente: pode ser chamado no beforeAll de cada suíte.
 */
export async function prepareTestDatabase(): Promise<void> {
  const databaseUrl = getTestDatabaseUrl();
  await ensureTestDatabaseExists(databaseUrl);

  const dataSource = new DataSource({
    type: 'postgres',
    url: databaseUrl,
    migrations: [InitialSchema1797800000000, AddMessageBody1797800000001],
    synchronize: false,
    migrationsRun: false,
  });

  await dataSource.initialize();
  try {
    await dataSource.runMigrations();
  } finally {
    await dataSource.destroy();
  }
}
