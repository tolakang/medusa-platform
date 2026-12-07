import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// F-232 (audit WA10): indexes only, no table or column changes.
export class Migration20261207100002 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_invoice_company_id" ON "invoice" ("company_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_invoice_company_id";`);
  }
}
