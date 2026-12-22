import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1797800000000 implements MigrationInterface {
  name = 'InitialSchema1797800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "campaign_status_enum" AS ENUM ('draft', 'processing', 'completed')`,
    );
    await queryRunner.query(
      `CREATE TYPE "contact_validation_status_enum" AS ENUM ('valid', 'invalid')`,
    );
    await queryRunner.query(
      `CREATE TYPE "message_status_enum" AS ENUM ('pending', 'processing', 'sent', 'delivered', 'read', 'failed')`,
    );
    await queryRunner.query(
      `CREATE TYPE "webhook_event_status_enum" AS ENUM ('delivered', 'read', 'failed')`,
    );

    await queryRunner.query(`
      CREATE TABLE "campaigns" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" varchar(255) NOT NULL,
        "message_template" text NOT NULL,
        "status" "campaign_status_enum" NOT NULL DEFAULT 'draft',
        "total_contacts" integer NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_campaigns" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_campaigns_status" ON "campaigns" ("status")`);

    await queryRunner.query(`
      CREATE TABLE "contacts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "campaign_id" uuid NOT NULL,
        "phone" varchar(32),
        "variables" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "validation_status" "contact_validation_status_enum" NOT NULL,
        "validation_error" text,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contacts" PRIMARY KEY ("id"),
        CONSTRAINT "FK_contacts_campaign" FOREIGN KEY ("campaign_id")
          REFERENCES "campaigns"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_contacts_campaign_id" ON "contacts" ("campaign_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_contacts_campaign_validation" ON "contacts" ("campaign_id", "validation_status")`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_contacts_campaign_valid_phone"
      ON "contacts" ("campaign_id", "phone")
      WHERE "validation_status" = 'valid' AND "phone" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE "messages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "campaign_id" uuid NOT NULL,
        "contact_id" uuid NOT NULL,
        "provider_message_id" varchar(255),
        "status" "message_status_enum" NOT NULL DEFAULT 'pending',
        "attempts" integer NOT NULL DEFAULT 0,
        "failure_reason" text,
        "queued_at" timestamptz,
        "sent_at" timestamptz,
        "delivered_at" timestamptz,
        "read_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_messages" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_messages_campaign_contact" UNIQUE ("campaign_id", "contact_id"),
        CONSTRAINT "FK_messages_campaign" FOREIGN KEY ("campaign_id")
          REFERENCES "campaigns"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_messages_contact" FOREIGN KEY ("contact_id")
          REFERENCES "contacts"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_messages_provider_message_id"
      ON "messages" ("provider_message_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_messages_campaign_status_created"
      ON "messages" ("campaign_id", "status", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_messages_pending_unenqueued"
      ON "messages" ("created_at")
      WHERE "status" = 'pending' AND "queued_at" IS NULL
    `);

    await queryRunner.query(`
      CREATE TABLE "webhook_events" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "event_id" varchar(255) NOT NULL,
        "provider_message_id" varchar(255) NOT NULL,
        "status" "webhook_event_status_enum" NOT NULL,
        "received_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_webhook_events" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_webhook_events_event_id" ON "webhook_events" ("event_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_webhook_events_provider_message_id"
      ON "webhook_events" ("provider_message_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "webhook_events"`);
    await queryRunner.query(`DROP TABLE "messages"`);
    await queryRunner.query(`DROP TABLE "contacts"`);
    await queryRunner.query(`DROP TABLE "campaigns"`);
    await queryRunner.query(`DROP TYPE "webhook_event_status_enum"`);
    await queryRunner.query(`DROP TYPE "message_status_enum"`);
    await queryRunner.query(`DROP TYPE "contact_validation_status_enum"`);
    await queryRunner.query(`DROP TYPE "campaign_status_enum"`);
  }
}
