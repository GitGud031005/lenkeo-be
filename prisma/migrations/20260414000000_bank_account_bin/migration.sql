-- AlterTable: add bank_bin column to bank_accounts
ALTER TABLE "bank_accounts" ADD COLUMN "bank_bin" TEXT NOT NULL DEFAULT '';
