ALTER TABLE "project_builds" ALTER COLUMN "model" SET DATA TYPE varchar(128);--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "llmCalls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "promptTokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "completionTokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "costMicroUsd" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "unpricedCalls" integer DEFAULT 0 NOT NULL;