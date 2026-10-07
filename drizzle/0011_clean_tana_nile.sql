CREATE TYPE "public"."project_build_kind" AS ENUM('create', 'edit', 'fix');--> statement-breakpoint
CREATE TYPE "public"."project_build_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TABLE "project_builds" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"requestedBy" varchar(64) NOT NULL,
	"kind" "project_build_kind" NOT NULL,
	"status" "project_build_status" DEFAULT 'running' NOT NULL,
	"stage" varchar(40) DEFAULT 'queued' NOT NULL,
	"request" text NOT NULL,
	"baseVersion" integer,
	"resultVersion" integer,
	"creditsCharged" integer DEFAULT 0 NOT NULL,
	"model" varchar(64),
	"summary" text,
	"error" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"finishedAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "project_versions" ADD COLUMN "kind" varchar(16) DEFAULT 'spec' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_versions" ADD COLUMN "files" jsonb;--> statement-breakpoint
ALTER TABLE "project_versions" ADD COLUMN "bundle" text;--> statement-breakpoint
ALTER TABLE "project_versions" ADD COLUMN "css" text;--> statement-breakpoint
ALTER TABLE "project_builds" ADD CONSTRAINT "project_builds_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_builds" ADD CONSTRAINT "project_builds_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_builds" ADD CONSTRAINT "project_builds_requestedBy_users_openId_fk" FOREIGN KEY ("requestedBy") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_builds_project_idx" ON "project_builds" USING btree ("projectId","createdAt");--> statement-breakpoint
CREATE INDEX "project_builds_owner_idx" ON "project_builds" USING btree ("ownerOpenId");--> statement-breakpoint
CREATE UNIQUE INDEX "project_builds_one_running" ON "project_builds" USING btree ("projectId") WHERE "project_builds"."status" = 'running';