import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261205113821 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vendor_commission_payout_id" ON "vendor_commission" ("payout_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_vendor_commission_status_created_at" ON "vendor_commission" ("status", "created_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_vendor_commission_payout_id";`);
    this.addSql(`drop index if exists "IDX_vendor_commission_status_created_at";`);
  }

}
