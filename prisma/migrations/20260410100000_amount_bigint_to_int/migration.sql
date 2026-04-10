-- Change all monetary amount fields from BIGINT to INTEGER.
-- orderCode stays BIGINT (millisecond timestamp exceeds INTEGER range).

ALTER TABLE "sessions"       ALTER COLUMN "deposit"       TYPE INTEGER USING "deposit"::INTEGER;
ALTER TABLE "session_fees"   ALTER COLUMN "amount"        TYPE INTEGER USING "amount"::INTEGER;
ALTER TABLE "debts"          ALTER COLUMN "amount"        TYPE INTEGER USING "amount"::INTEGER;
ALTER TABLE "transactions"   ALTER COLUMN "amount"        TYPE INTEGER USING "amount"::INTEGER;
ALTER TABLE "transactions"   ALTER COLUMN "balance_after" TYPE INTEGER USING "balance_after"::INTEGER;
ALTER TABLE "user_stats"     ALTER COLUMN "balance"       TYPE INTEGER USING "balance"::INTEGER;
ALTER TABLE "payment_orders" ALTER COLUMN "amount"        TYPE INTEGER USING "amount"::INTEGER;
