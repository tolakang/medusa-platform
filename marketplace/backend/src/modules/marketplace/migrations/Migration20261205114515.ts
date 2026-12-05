import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261205114515 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "vendor_payout" add column if not exists "payout_account" text null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "vendor_payout" drop column if exists "payout_account";`);
  }

}
