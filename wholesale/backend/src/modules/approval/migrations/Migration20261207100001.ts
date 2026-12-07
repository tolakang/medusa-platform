import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// F-232 (audit WA10): indexes only, no table or column changes.
export class Migration20261207100001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_approval_cart_id" ON "approval" ("cart_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_approval_status_cart_id" ON "approval_status" ("cart_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_approval_cart_id";`);
    this.addSql(`drop index if exists "IDX_approval_status_cart_id";`);
  }
}
