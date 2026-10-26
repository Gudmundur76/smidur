CREATE TABLE "platform_oauth_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"pendingId" varchar(40),
	"clientId" varchar(64) NOT NULL,
	"userOpenId" varchar(64),
	"scope" varchar(80) NOT NULL,
	"redirectUri" text NOT NULL,
	"state" text DEFAULT '' NOT NULL,
	"codeChallenge" varchar(128),
	"codeHash" varchar(64),
	"expiresAt" timestamp with time zone,
	"accessTokenId" integer,
	"refreshHash" varchar(64),
	"refreshExpiresAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_oauth_clients" ALTER COLUMN "projectId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_oauth_grants" ADD CONSTRAINT "platform_oauth_grants_clientId_mcp_oauth_clients_clientId_fk" FOREIGN KEY ("clientId") REFERENCES "public"."mcp_oauth_clients"("clientId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_oauth_grants" ADD CONSTRAINT "platform_oauth_grants_userOpenId_users_openId_fk" FOREIGN KEY ("userOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_oauth_grants_pending_unique" ON "platform_oauth_grants" USING btree ("pendingId");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_oauth_grants_code_unique" ON "platform_oauth_grants" USING btree ("codeHash");--> statement-breakpoint
CREATE INDEX "platform_oauth_grants_refresh_idx" ON "platform_oauth_grants" USING btree ("refreshHash");--> statement-breakpoint
CREATE INDEX "platform_oauth_grants_user_idx" ON "platform_oauth_grants" USING btree ("userOpenId");