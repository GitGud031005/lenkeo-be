-- DropForeignKey
ALTER TABLE "payment_orders" DROP CONSTRAINT "payment_orders_transaction_id_fkey";

-- AlterTable
ALTER TABLE "bank_accounts" ALTER COLUMN "bank_bin" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
