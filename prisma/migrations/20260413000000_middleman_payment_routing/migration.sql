-- AlterEnum: payment_order_purpose (already exists if this is a fresh schema)
DO $$ BEGIN
  CREATE TYPE "payment_order_purpose" AS ENUM ('DEPOSIT', 'DEBT_PAYMENT', 'WITHDRAW');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "payment_order_direction" AS ENUM ('IN', 'OUT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddColumn: purpose, direction, payout_id, receiver_id, debt_id
ALTER TABLE "payment_orders"
  ADD COLUMN IF NOT EXISTS "purpose"    "payment_order_purpose"   NOT NULL DEFAULT 'DEPOSIT',
  ADD COLUMN IF NOT EXISTS "direction"  "payment_order_direction" NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS "payout_id"  TEXT,
  ADD COLUMN IF NOT EXISTS "receiver_id" UUID,
  ADD COLUMN IF NOT EXISTS "debt_id"    UUID;

-- AddForeignKey: receiver_id → users(id)
ALTER TABLE "payment_orders"
  ADD CONSTRAINT "payment_orders_receiver_id_fkey"
  FOREIGN KEY ("receiver_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey: debt_id → debts(id)
ALTER TABLE "payment_orders"
  ADD CONSTRAINT "payment_orders_debt_id_fkey"
  FOREIGN KEY ("debt_id") REFERENCES "debts"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
