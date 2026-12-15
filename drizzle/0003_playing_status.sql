-- Split "started" into "playing" (in progress now) and "played" (picked up, not finished).
-- Every existing "started" entry becomes "played"; the content sync then sets "playing".
ALTER TYPE "public"."game_status" RENAME TO "game_status_old";--> statement-breakpoint
CREATE TYPE "public"."game_status" AS ENUM('finished', 'playing', 'played', 'bought', 'not started');--> statement-breakpoint
ALTER TABLE "library_entries" ALTER COLUMN "status" TYPE "public"."game_status" USING (CASE WHEN "status"::text = 'started' THEN 'played' ELSE "status"::text END)::"public"."game_status";--> statement-breakpoint
DROP TYPE "public"."game_status_old";
