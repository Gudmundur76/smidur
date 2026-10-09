CREATE TYPE "public"."ai_usage_event_category" AS ENUM('suggestion', 'design_plan', 'architect', 'codegen', 'visual', 'marketing_copy');--> statement-breakpoint
CREATE TABLE "ai_usage_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"projectId" integer,
	"projectBuildId" integer,
	"category" "ai_usage_event_category" NOT NULL,
	"provider" varchar(16) NOT NULL,
	"model" varchar(128) NOT NULL,
	"promptTokens" integer DEFAULT 0 NOT NULL,
	"completionTokens" integer DEFAULT 0 NOT NULL,
	"costMicroUsd" integer,
	"estimated" boolean DEFAULT false NOT NULL,
	"durationMs" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_projectBuildId_project_builds_id_fk" FOREIGN KEY ("projectBuildId") REFERENCES "public"."project_builds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_events_created_idx" ON "ai_usage_events" USING btree ("createdAt");--> statement-breakpoint
CREATE INDEX "ai_usage_events_build_idx" ON "ai_usage_events" USING btree ("projectBuildId","createdAt");--> statement-breakpoint
CREATE INDEX "ai_usage_events_project_idx" ON "ai_usage_events" USING btree ("projectId","createdAt");--> statement-breakpoint
CREATE INDEX "ai_usage_events_owner_idx" ON "ai_usage_events" USING btree ("ownerOpenId","createdAt");