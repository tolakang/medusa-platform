import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261203104545 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "customer_block" drop constraint if exists "customer_block_customer_id_unique";`);
    this.addSql(`create table if not exists "customer_block" ("id" text not null, "customer_id" text not null, "email" text not null, "reason" text null, "blocked_until" timestamptz null, "blocked_by" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "customer_block_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_block_email" ON "customer_block" ("email") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_block_deleted_at" ON "customer_block" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_block_customer_id_unique" ON "customer_block" ("customer_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "customer_block" cascade;`);
  }

}
