import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261207085831 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_seller_adjustment_seller_id_status" ON "seller_adjustment" ("seller_id", "status") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_seller_adjustment_commission_id" ON "seller_adjustment" ("commission_id") WHERE deleted_at IS NULL;`);

    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_seller_commission_status_created_at" ON "seller_commission" ("status", "created_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_seller_adjustment_seller_id_status";`);
    this.addSql(`drop index if exists "IDX_seller_adjustment_commission_id";`);

    this.addSql(`drop index if exists "IDX_seller_commission_status_created_at";`);
  }

}
