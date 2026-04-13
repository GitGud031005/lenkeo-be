-- AlterTable: add bank_bin column to bank_accounts
ALTER TABLE "bank_accounts" ADD COLUMN "bank_bin" TEXT NOT NULL DEFAULT '';

-- AlterTable: remove default now that existing rows are backfilled
ALTER TABLE "bank_accounts" ALTER COLUMN "bank_bin" DROP DEFAULT;
