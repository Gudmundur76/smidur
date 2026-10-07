CREATE TYPE "public"."marketing_image_job_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "marketing_campaigns" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"createdBy" varchar(64) NOT NULL,
	"name" varchar(80) NOT NULL,
	"layout" varchar(16) DEFAULT 'overlay' NOT NULL,
	"formats" jsonb NOT NULL,
	"brief" jsonb NOT NULL,
	"brand" jsonb NOT NULL,
	"copy" jsonb,
	"visuals" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marketing_image_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"campaignId" integer NOT NULL,
	"projectId" integer NOT NULL,
	"requestedBy" varchar(64) NOT NULL,
	"family" varchar(12) NOT NULL,
	"quality" varchar(12) NOT NULL,
	"status" "marketing_image_job_status" DEFAULT 'running' NOT NULL,
	"prompt" text NOT NULL,
	"creditsCharged" integer DEFAULT 0 NOT NULL,
	"model" varchar(128),
	"costMicroUsd" integer DEFAULT 0 NOT NULL,
	"error" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"finishedAt" timestamp with time zone,
	CONSTRAINT "marketing_image_jobs_credits_nonnegative" CHECK ("marketing_image_jobs"."creditsCharged" >= 0)
);
--> statement-breakpoint
ALTER TABLE "marketing_campaigns" ADD CONSTRAINT "marketing_campaigns_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_campaigns" ADD CONSTRAINT "marketing_campaigns_createdBy_users_openId_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_image_jobs" ADD CONSTRAINT "marketing_image_jobs_campaignId_marketing_campaigns_id_fk" FOREIGN KEY ("campaignId") REFERENCES "public"."marketing_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_image_jobs" ADD CONSTRAINT "marketing_image_jobs_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_image_jobs" ADD CONSTRAINT "marketing_image_jobs_requestedBy_users_openId_fk" FOREIGN KEY ("requestedBy") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_campaigns_project_idx" ON "marketing_campaigns" USING btree ("projectId","updatedAt");--> statement-breakpoint
CREATE INDEX "marketing_image_jobs_campaign_idx" ON "marketing_image_jobs" USING btree ("campaignId","createdAt");--> statement-breakpoint
CREATE INDEX "marketing_image_jobs_requester_idx" ON "marketing_image_jobs" USING btree ("requestedBy","status");--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_image_jobs_one_running" ON "marketing_image_jobs" USING btree ("campaignId","family") WHERE "marketing_image_jobs"."status" = 'running';