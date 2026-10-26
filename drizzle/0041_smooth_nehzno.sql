CREATE TABLE "mcp_oauth_clients" (
	"clientId" varchar(64) PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"name" varchar(120) NOT NULL,
	"redirectUris" jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"clientId" varchar(64) NOT NULL,
	"appUserId" integer NOT NULL,
	"scope" varchar(80) NOT NULL,
	"redirectUri" text NOT NULL,
	"codeHash" varchar(64),
	"codeChallenge" varchar(128),
	"codeExpiresAt" timestamp with time zone,
	"accessHash" varchar(64),
	"accessExpiresAt" timestamp with time zone,
	"refreshHash" varchar(64),
	"refreshExpiresAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_oauth_clients" ADD CONSTRAINT "mcp_oauth_clients_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_grants" ADD CONSTRAINT "mcp_oauth_grants_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_grants" ADD CONSTRAINT "mcp_oauth_grants_clientId_mcp_oauth_clients_clientId_fk" FOREIGN KEY ("clientId") REFERENCES "public"."mcp_oauth_clients"("clientId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_grants" ADD CONSTRAINT "mcp_oauth_grants_appUserId_app_users_id_fk" FOREIGN KEY ("appUserId") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_oauth_clients_project_idx" ON "mcp_oauth_clients" USING btree ("projectId");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_grants_code_unique" ON "mcp_oauth_grants" USING btree ("codeHash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_grants_access_idx" ON "mcp_oauth_grants" USING btree ("accessHash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_grants_refresh_idx" ON "mcp_oauth_grants" USING btree ("refreshHash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_grants_user_idx" ON "mcp_oauth_grants" USING btree ("appUserId");