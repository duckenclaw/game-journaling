ALTER TABLE "games" ADD COLUMN "steam_ids" integer[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "steam_tags" text[] DEFAULT '{}' NOT NULL;