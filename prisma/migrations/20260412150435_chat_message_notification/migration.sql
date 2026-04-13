-- AlterEnum
ALTER TYPE "noti_type" ADD VALUE 'CHAT_MESSAGE';

-- AlterTable
ALTER TABLE "user_notification_settings" ADD COLUMN     "chat_message" BOOLEAN NOT NULL DEFAULT false;
