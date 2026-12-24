CREATE TYPE "public"."proposal_state" AS ENUM('open', 'merged', 'closed');--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" serial PRIMARY KEY NOT NULL,
	"author_id" integer,
	"address" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"is_new" boolean NOT NULL,
	"branch" text NOT NULL,
	"pull" integer NOT NULL,
	"state" "proposal_state" DEFAULT 'open' NOT NULL,
	"note" text,
	"reviewer_id" integer,
	"head_sha" text NOT NULL,
	"main_sha" text NOT NULL,
	"base_blob" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_pull_unique" UNIQUE("pull")
);
--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposals_state_idx" ON "proposals" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "proposals_open_idx" ON "proposals" USING btree ("author_id","address") WHERE state = 'open';