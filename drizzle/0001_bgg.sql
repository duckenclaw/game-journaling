ALTER TABLE "games" ADD COLUMN "bgg_id" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "image_url" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "designers" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_bgg_id_unique" UNIQUE("bgg_id");