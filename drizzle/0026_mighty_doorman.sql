CREATE TABLE "app_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"tokenHash" varchar(64) NOT NULL,
	"appUserId" integer NOT NULL,
	"projectId" integer NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_users" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"email" varchar(200) NOT NULL,
	"name" varchar(120),
	"passwordHash" varchar(200) NOT NULL,
	"role" varchar(16) DEFAULT 'member' NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastSignedInAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "project_entity_records" ADD COLUMN "authorAppUserId" integer;--> statement-breakpoint
ALTER TABLE "app_sessions" ADD CONSTRAINT "app_sessions_appUserId_app_users_id_fk" FOREIGN KEY ("appUserId") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_sessions" ADD CONSTRAINT "app_sessions_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_sessions_token_unique" ON "app_sessions" USING btree ("tokenHash");--> statement-breakpoint
CREATE INDEX "app_sessions_user_idx" ON "app_sessions" USING btree ("appUserId");--> statement-breakpoint
CREATE UNIQUE INDEX "app_users_project_email_unique" ON "app_users" USING btree ("projectId","email");--> statement-breakpoint
ALTER TABLE "project_entity_records" ADD CONSTRAINT "project_entity_records_authorAppUserId_app_users_id_fk" FOREIGN KEY ("authorAppUserId") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_entity_records_author_idx" ON "project_entity_records" USING btree ("projectId","entityId","authorAppUserId");