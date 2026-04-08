-- AlterTable: make device_info NOT NULL with default 'unknown'
ALTER TABLE "refresh_tokens" ALTER COLUMN "device_info" SET DEFAULT 'unknown';
ALTER TABLE "refresh_tokens" ALTER COLUMN "device_info" SET NOT NULL;

-- CreateIndex: unique constraint on (user_id, device_info)
CREATE UNIQUE INDEX "uq_refresh_tokens_user_device" ON "refresh_tokens"("user_id", "device_info");
