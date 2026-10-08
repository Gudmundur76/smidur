ALTER TYPE "public"."project_build_kind" ADD VALUE 'manual';--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "progress" jsonb;