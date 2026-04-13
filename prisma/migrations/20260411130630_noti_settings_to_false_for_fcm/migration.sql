-- AlterTable
ALTER TABLE "user_notification_settings" ALTER COLUMN "payment_received" SET DEFAULT false,
ALTER COLUMN "payment_debt" SET DEFAULT false,
ALTER COLUMN "friend_request" SET DEFAULT false,
ALTER COLUMN "session_request" SET DEFAULT false,
ALTER COLUMN "session_invite" SET DEFAULT false,
ALTER COLUMN "session_accepted" SET DEFAULT false,
ALTER COLUMN "session_update" SET DEFAULT false,
ALTER COLUMN "session_completed" SET DEFAULT false,
ALTER COLUMN "session_kicked" SET DEFAULT false,
ALTER COLUMN "session_tomorrow" SET DEFAULT false,
ALTER COLUMN "session_soon" SET DEFAULT false;
