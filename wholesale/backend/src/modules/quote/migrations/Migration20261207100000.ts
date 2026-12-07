import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// F-232 (audit WA10): indexes only, no table or column changes.
export class Migration20261207100000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_quote_customer_id" ON "quote" ("customer_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_quote_cart_id" ON "quote" ("cart_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_quote_customer_id";`);
    this.addSql(`drop index if exists "IDX_quote_cart_id";`);
  }
}
