import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261207085303 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "seller" drop constraint if exists "seller_email_unique";`);
    // Unique only when no email is used twice already: a deploy must not fail
    // on old data (the create step refuses a repeated email itself).
    this.addSql(`do $$ begin if not exists (select 1 from "seller" where "deleted_at" is null group by "email" having count(*) > 1) then CREATE UNIQUE INDEX IF NOT EXISTS "IDX_seller_email_unique" ON "seller" ("email") WHERE deleted_at IS NULL; else raise notice 'seller has repeated emails: unique index not created'; end if; end $$;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_seller_email_unique";`);
  }

}
