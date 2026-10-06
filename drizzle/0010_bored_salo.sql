CREATE TYPE "public"."feedback_category" AS ENUM('bug', 'idea', 'question', 'other');--> statement-breakpoint
CREATE TYPE "public"."feedback_status" AS ENUM('new', 'reviewed');--> statement-breakpoint
CREATE TABLE "beta_feedback" (
	"id" serial PRIMARY KEY NOT NULL,
	"userOpenId" varchar(64) NOT NULL,
	"projectId" integer,
	"category" "feedback_category" NOT NULL,
	"message" text NOT NULL,
	"pagePath" varchar(200),
	"status" "feedback_status" DEFAULT 'new' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "beta_feedback_message_length" CHECK (char_length("beta_feedback"."message") between 5 and 2000)
);
--> statement-breakpoint
ALTER TABLE "beta_feedback" ADD CONSTRAINT "beta_feedback_userOpenId_users_openId_fk" FOREIGN KEY ("userOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_feedback" ADD CONSTRAINT "beta_feedback_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "beta_feedback_created_idx" ON "beta_feedback" USING btree ("createdAt");--> statement-breakpoint
CREATE INDEX "beta_feedback_user_idx" ON "beta_feedback" USING btree ("userOpenId");