-- disburseToCreditor no longer populates debt_id on OUT PaymentOrders.
-- retryFailedPayouts now queries via Transaction.debt instead of PaymentOrder.debt.
-- No schema-level column change: debt_id remains on payment_orders for IN orders
-- (payDebtViaBank still sets it so handleDebtPaymentPaid can identify the debt).
SELECT 1;
