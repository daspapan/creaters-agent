CREATE TYPE "public"."research_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "trend_research" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" "research_status" DEFAULT 'queued' NOT NULL,
	"niche" jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"model" text,
	"prompt_version" text,
	"requested_by" uuid,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "story" ADD COLUMN "research_id" uuid;--> statement-breakpoint
ALTER TABLE "trend_research" ADD CONSTRAINT "trend_research_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trend_research_created_idx" ON "trend_research" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "story" ADD CONSTRAINT "story_research_id_trend_research_id_fk" FOREIGN KEY ("research_id") REFERENCES "public"."trend_research"("id") ON DELETE no action ON UPDATE no action;