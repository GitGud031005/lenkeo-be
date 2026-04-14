/*
  Warnings:

  - Made the column `avatar_url` on table `users` required. This step will fail if there are existing NULL values in that column.
  - Made the column `dob` on table `users` required. This step will fail if there are existing NULL values in that column.
  - Made the column `phone_no` on table `users` required. This step will fail if there are existing NULL values in that column.
  - Made the column `city` on table `users` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "user_stats" ALTER COLUMN "loyalty_score" SET DEFAULT 100;

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "avatar_url" SET NOT NULL,
ALTER COLUMN "avatar_url" DROP DEFAULT,
ALTER COLUMN "dob" SET NOT NULL,
ALTER COLUMN "phone_no" SET NOT NULL,
ALTER COLUMN "city" SET NOT NULL;
