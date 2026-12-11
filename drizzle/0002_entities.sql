CREATE TYPE "public"."entity_kind" AS ENUM('enemy', 'boss', 'obstacle');--> statement-breakpoint
CREATE TABLE "entities" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"game_id" integer NOT NULL,
	"kind" "entity_kind" NOT NULL,
	"title" text NOT NULL,
	"variant_of_id" integer,
	"description_md" text,
	"behaviour_md" text,
	"counterplay_md" text,
	"notes_md" text,
	"author_id" integer,
	"source_file" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entities_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "entity_mechanics" (
	"entity_id" integer NOT NULL,
	"mechanic_id" integer NOT NULL,
	CONSTRAINT "entity_mechanics_entity_id_mechanic_id_pk" PRIMARY KEY("entity_id","mechanic_id")
);
--> statement-breakpoint
ALTER TABLE "mechanics" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_variant_of_id_entities_id_fk" FOREIGN KEY ("variant_of_id") REFERENCES "public"."entities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_mechanics" ADD CONSTRAINT "entity_mechanics_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_mechanics" ADD CONSTRAINT "entity_mechanics_mechanic_id_mechanics_id_fk" FOREIGN KEY ("mechanic_id") REFERENCES "public"."mechanics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entities_game_idx" ON "entities" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "entity_mechanics_mechanic_idx" ON "entity_mechanics" USING btree ("mechanic_id");