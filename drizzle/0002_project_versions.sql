CREATE TABLE "project_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"version" integer NOT NULL,
	"prompt" text NOT NULL,
	"suggestion" text NOT NULL,
	"appType" varchar(40) NOT NULL,
	"spec" jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_versions_project_version_unique" ON "project_versions" USING btree ("projectId","version");--> statement-breakpoint
CREATE INDEX "project_versions_project_idx" ON "project_versions" USING btree ("projectId");--> statement-breakpoint
CREATE INDEX "project_versions_owner_idx" ON "project_versions" USING btree ("ownerOpenId");