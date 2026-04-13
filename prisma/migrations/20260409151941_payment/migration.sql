-- This migration had out-of-order references that have been moved to their correct locations:
-- payment_orders FK changes: handled by 20260411000000_payment_orders and 20260412000000_payment_order_transaction_link
-- bank_bin DROP DEFAULT: moved to 20260414000000_bank_account_bin (after column is created)
SELECT 1;
