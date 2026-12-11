CREATE TYPE "public"."game_status" AS ENUM('finished', 'started', 'bought', 'not started');--> statement-breakpoint
CREATE TABLE "designers" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"overview_md" text,
	"source_file" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designers_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "game_developers" (
	"game_id" integer NOT NULL,
	"studio_id" integer NOT NULL,
	CONSTRAINT "game_developers_game_id_studio_id_pk" PRIMARY KEY("game_id","studio_id")
);
--> statement-breakpoint
CREATE TABLE "game_mechanics" (
	"game_id" integer NOT NULL,
	"mechanic_id" integer NOT NULL,
	"body_md" text,
	"author_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_mechanics_game_id_mechanic_id_pk" PRIMARY KEY("game_id","mechanic_id")
);
--> statement-breakpoint
CREATE TABLE "game_publishers" (
	"game_id" integer NOT NULL,
	"publisher_id" integer NOT NULL,
	CONSTRAINT "game_publishers_game_id_publisher_id_pk" PRIMARY KEY("game_id","publisher_id")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"igdb_id" integer,
	"cover_image_id" text,
	"engine" text,
	"release" text,
	"release_precision" text,
	"release_human" text,
	"director_id" integer,
	"genres" text[] DEFAULT '{}' NOT NULL,
	"modes" text[] DEFAULT '{}' NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"perspectives" text[] DEFAULT '{}' NOT NULL,
	"gameplay_md" text,
	"synopsis_md" text,
	"source_file" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "games_slug_unique" UNIQUE("slug"),
	CONSTRAINT "games_igdb_id_unique" UNIQUE("igdb_id")
);
--> statement-breakpoint
CREATE TABLE "library_entries" (
	"user_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	"status" "game_status",
	"platform" text,
	"review_md" text,
	"notes_md" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_entries_user_id_game_id_pk" PRIMARY KEY("user_id","game_id")
);
--> statement-breakpoint
CREATE TABLE "mechanic_relations" (
	"mechanic_id" integer NOT NULL,
	"related_id" integer NOT NULL,
	CONSTRAINT "mechanic_relations_mechanic_id_related_id_pk" PRIMARY KEY("mechanic_id","related_id")
);
--> statement-breakpoint
CREATE TABLE "mechanics" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"definition_md" text,
	"created_by" integer,
	"source_file" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mechanics_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "publisher_studios" (
	"publisher_id" integer NOT NULL,
	"studio_id" integer NOT NULL,
	CONSTRAINT "publisher_studios_publisher_id_studio_id_pk" PRIMARY KEY("publisher_id","studio_id")
);
--> statement-breakpoint
CREATE TABLE "publishers" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"overview_md" text,
	"source_file" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publishers_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "related_studios" (
	"studio_id" integer NOT NULL,
	"related_studio_id" integer NOT NULL,
	CONSTRAINT "related_studios_studio_id_related_studio_id_pk" PRIMARY KEY("studio_id","related_studio_id")
);
--> statement-breakpoint
CREATE TABLE "studios" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"director_id" integer,
	"overview_md" text,
	"source_file" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studios_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"display_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_handle_unique" UNIQUE("handle")
);
--> statement-breakpoint
ALTER TABLE "game_developers" ADD CONSTRAINT "game_developers_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_developers" ADD CONSTRAINT "game_developers_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_mechanics" ADD CONSTRAINT "game_mechanics_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_mechanics" ADD CONSTRAINT "game_mechanics_mechanic_id_mechanics_id_fk" FOREIGN KEY ("mechanic_id") REFERENCES "public"."mechanics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_mechanics" ADD CONSTRAINT "game_mechanics_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_publishers" ADD CONSTRAINT "game_publishers_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_publishers" ADD CONSTRAINT "game_publishers_publisher_id_publishers_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."publishers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_director_id_designers_id_fk" FOREIGN KEY ("director_id") REFERENCES "public"."designers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_entries" ADD CONSTRAINT "library_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_entries" ADD CONSTRAINT "library_entries_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mechanic_relations" ADD CONSTRAINT "mechanic_relations_mechanic_id_mechanics_id_fk" FOREIGN KEY ("mechanic_id") REFERENCES "public"."mechanics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mechanic_relations" ADD CONSTRAINT "mechanic_relations_related_id_mechanics_id_fk" FOREIGN KEY ("related_id") REFERENCES "public"."mechanics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mechanics" ADD CONSTRAINT "mechanics_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publisher_studios" ADD CONSTRAINT "publisher_studios_publisher_id_publishers_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."publishers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publisher_studios" ADD CONSTRAINT "publisher_studios_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_studios" ADD CONSTRAINT "related_studios_studio_id_studios_id_fk" FOREIGN KEY ("studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "related_studios" ADD CONSTRAINT "related_studios_related_studio_id_studios_id_fk" FOREIGN KEY ("related_studio_id") REFERENCES "public"."studios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studios" ADD CONSTRAINT "studios_director_id_designers_id_fk" FOREIGN KEY ("director_id") REFERENCES "public"."designers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_mechanics_mechanic_idx" ON "game_mechanics" USING btree ("mechanic_id");--> statement-breakpoint
CREATE INDEX "games_release_idx" ON "games" USING btree ("release");--> statement-breakpoint
CREATE INDEX "library_entries_status_idx" ON "library_entries" USING btree ("user_id","status");