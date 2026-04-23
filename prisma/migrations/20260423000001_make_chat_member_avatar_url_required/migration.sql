-- Make ChatMember.avatarUrl non-nullable.
-- Backfill any existing NULLs with an empty string before adding the NOT NULL constraint.

UPDATE "chat_members" SET "avatar_url" = '' WHERE "avatar_url" IS NULL;

ALTER TABLE "chat_members" ALTER COLUMN "avatar_url" SET NOT NULL;
