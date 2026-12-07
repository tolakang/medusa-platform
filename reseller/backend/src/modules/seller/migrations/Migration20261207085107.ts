import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261207085107 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "seller_payout" drop constraint if exists "seller_payout_seller_id_reference_currency_code_unique";`);
    this.addSql(`alter table if exists "seller_commission" add column if not exists "approved_by" text null;`);

    this.addSql(`alter table if exists "seller_payout" add column if not exists "created_by" text null;`);
    // Unique only when no seller already has a reference twice: a deploy must
    // not fail on old data (the route refuses a repeated reference itself).
    this.addSql(`do $$ begin if not exists (select 1 from "seller_payout" where "reference" is not null and "deleted_at" is null group by "seller_id", "reference", "currency_code" having count(*) > 1) then CREATE UNIQUE INDEX IF NOT EXISTS "IDX_seller_payout_seller_id_reference_currency_code_unique" ON "seller_payout" ("seller_id", "reference", "currency_code") WHERE reference IS NOT NULL AND deleted_at IS NULL; else raise notice 'seller_payout has repeated references: unique index not created'; end if; end $$;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "seller_commission" drop column if exists "approved_by";`);

    this.addSql(`drop index if exists "IDX_seller_payout_seller_id_reference_currency_code_unique";`);
    this.addSql(`alter table if exists "seller_payout" drop column if exists "created_by";`);
  }

}
