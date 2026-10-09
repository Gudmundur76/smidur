CREATE TABLE "github_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"githubUserId" varchar(64) NOT NULL,
	"githubLogin" varchar(120) NOT NULL,
	"tokenCiphertext" text NOT NULL,
	"scopes" varchar(500) DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_oauth_states" (
	"id" serial PRIMARY KEY NOT NULL,
	"stateHash" varchar(64) NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"returnPath" varchar(300) DEFAULT '/' NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_oauth_states_stateHash_unique" UNIQUE("stateHash")
);
--> statement-breakpoint
CREATE TABLE "github_project_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"githubRepoId" varchar(64) NOT NULL,
	"repoFullName" varchar(200) NOT NULL,
	"branch" varchar(200) NOT NULL,
	"lastRemoteSha" varchar(64),
	"lastAmplifyVersion" integer,
	"syncMode" varchar(16) DEFAULT 'manual' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_sync_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"direction" varchar(8) NOT NULL,
	"status" varchar(16) NOT NULL,
	"branch" varchar(200) NOT NULL,
	"commitSha" varchar(64),
	"idempotencyKey" varchar(64) NOT NULL,
	"message" varchar(160) NOT NULL,
	"error" varchar(500),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_oauth_states" ADD CONSTRAINT "github_oauth_states_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_project_links" ADD CONSTRAINT "github_project_links_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_project_links" ADD CONSTRAINT "github_project_links_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_sync_events" ADD CONSTRAINT "github_sync_events_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_sync_events" ADD CONSTRAINT "github_sync_events_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "github_connections_owner_unique" ON "github_connections" USING btree ("ownerOpenId");--> statement-breakpoint
CREATE INDEX "github_connections_github_user_idx" ON "github_connections" USING btree ("githubUserId");--> statement-breakpoint
CREATE INDEX "github_oauth_states_owner_expiry_idx" ON "github_oauth_states" USING btree ("ownerOpenId","expiresAt");--> statement-breakpoint
CREATE UNIQUE INDEX "github_project_links_project_unique" ON "github_project_links" USING btree ("projectId");--> statement-breakpoint
CREATE INDEX "github_project_links_owner_project_idx" ON "github_project_links" USING btree ("ownerOpenId","projectId");--> statement-breakpoint
CREATE INDEX "github_project_links_repo_idx" ON "github_project_links" USING btree ("repoFullName");--> statement-breakpoint
CREATE UNIQUE INDEX "github_sync_events_owner_key_unique" ON "github_sync_events" USING btree ("ownerOpenId","idempotencyKey");--> statement-breakpoint
CREATE INDEX "github_sync_events_project_created_idx" ON "github_sync_events" USING btree ("projectId","createdAt");