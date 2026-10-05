ALTER TABLE "projects" ADD COLUMN "publicSlug" varchar(80);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "publishedVersion" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "publishedAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_publicSlug_unique" UNIQUE("publicSlug");