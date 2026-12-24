import { MigrationInterface, QueryRunner } from 'typeorm';
import { renderTemplate } from '../../common/template.util';

interface ExistingMessageRow {
  id: string;
  message_template: string;
  variables: Record<string, unknown> | null;
}

export class AddMessageBody1797800000001 implements MigrationInterface {
  name = 'AddMessageBody1797800000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "messages" ADD COLUMN "body" text`);

    // Backfill das mensagens existentes com o texto renderizado a partir do
    // template da campanha e das variáveis do contato.
    const rows = (await queryRunner.query(`
      SELECT m."id", c."message_template", ct."variables"
      FROM "messages" m
      INNER JOIN "campaigns" c ON c."id" = m."campaign_id"
      INNER JOIN "contacts" ct ON ct."id" = m."contact_id"
    `)) as ExistingMessageRow[];

    const chunkSize = 500;
    for (let offset = 0; offset < rows.length; offset += chunkSize) {
      const chunk = rows.slice(offset, offset + chunkSize);
      const ids = chunk.map((row) => row.id);
      const bodies = chunk.map((row) => renderTemplate(row.message_template, row.variables ?? {}));

      await queryRunner.query(
        `UPDATE "messages" AS m
         SET "body" = v."body"
         FROM unnest($1::uuid[], $2::text[]) AS v("id", "body")
         WHERE m."id" = v."id"`,
        [ids, bodies],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "messages" DROP COLUMN "body"`);
  }
}
