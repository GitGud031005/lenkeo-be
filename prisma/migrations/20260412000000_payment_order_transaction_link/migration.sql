ALTER TABLE "payment_orders"
  ADD COLUMN "transaction_id" TEXT UNIQUE REFERENCES "transactions"("id") ON DELETE SET NULL;
