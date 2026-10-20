CREATE TABLE "asset_provenance" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer,
	"kind" varchar(32) NOT NULL,
	"label" varchar(160),
	"prompt" text NOT NULL,
	"model" varchar(120) NOT NULL,
	"seed" varchar(64),
	"aspect" varchar(16),
	"costUsd" double precision,
	"durationMs" integer,
	"assetRef" varchar(300),
	"reviewStatus" varchar(16) DEFAULT 'unreviewed' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_styles" (
	"projectId" integer PRIMARY KEY NOT NULL,
	"style" jsonb NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_purchases" ADD COLUMN IF NOT EXISTS "consumedAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "asset_provenance" ADD CONSTRAINT "asset_provenance_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_styles" ADD CONSTRAINT "project_styles_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_provenance_project_idx" ON "asset_provenance" USING btree ("projectId","createdAt");