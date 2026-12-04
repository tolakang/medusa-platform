import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261204160311 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_customer_id" ON "booking" ("customer_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_series_id" ON "booking" ("series_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_package_id" ON "booking" ("package_id") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_booking_customer_id";`);
    this.addSql(`drop index if exists "IDX_booking_series_id";`);
    this.addSql(`drop index if exists "IDX_booking_package_id";`);
  }

}
