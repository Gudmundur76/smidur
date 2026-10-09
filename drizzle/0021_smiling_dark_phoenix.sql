CREATE TABLE "deploy_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"provider" varchar(16) DEFAULT 'netlify' NOT NULL,
	"accountName" varchar(200) DEFAULT '' NOT NULL,
	"tokenCiphertext" text NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_deployments" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"provider" varchar(16) DEFAULT 'netlify' NOT NULL,
	"siteId" varchar(128) NOT NULL,
	"siteName" varchar(120) NOT NULL,
	"deployUrl" varchar(400) DEFAULT '' NOT NULL,
	"state" varchar(16) DEFAULT 'queued' NOT NULL,
	"customDomain" varchar(200),
	"sslOk" boolean DEFAULT false NOT NULL,
	"lastVersion" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deploy_connections" ADD CONSTRAINT "deploy_connections_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_deployments" ADD CONSTRAINT "site_deployments_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_deployments" ADD CONSTRAINT "site_deployments_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deploy_connections_owner_provider_unique" ON "deploy_connections" USING btree ("ownerOpenId","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "site_deployments_project_unique" ON "site_deployments" USING btree ("projectId","provider");--> statement-breakpoint
CREATE INDEX "site_deployments_owner_idx" ON "site_deployments" USING btree ("ownerOpenId","updatedAt");