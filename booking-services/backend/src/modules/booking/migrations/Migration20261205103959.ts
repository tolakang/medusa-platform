import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261205103959 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_commission_pending_created_at" ON "booking_commission" ("created_at") WHERE status = 'pending' AND deleted_at IS NULL;`);

    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_pending_hold_expires_at" ON "booking" ("hold_expires_at") WHERE status = 'pending' AND deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_reminder_due" ON "booking" ("starts_at") WHERE status = 'confirmed' AND reminder_sent_at IS NULL AND deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_booking_ends_at" ON "booking" ("ends_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_booking_commission_pending_created_at";`);

    this.addSql(`drop index if exists "IDX_booking_pending_hold_expires_at";`);
    this.addSql(`drop index if exists "IDX_booking_reminder_due";`);
    this.addSql(`drop index if exists "IDX_booking_ends_at";`);
  }

}
