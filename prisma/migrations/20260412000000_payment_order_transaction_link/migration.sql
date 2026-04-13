-- AlterTable
ALTER TABLE "payment_orders" ADD COLUMN "transaction_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "payment_orders_transaction_id_key" ON "payment_orders"("transaction_id");

-- AddForeignKey
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
