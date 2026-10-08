CREATE TABLE "social_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"provider" varchar(16) DEFAULT 'postiz' NOT NULL,
	"organizationId" varchar(128) NOT NULL,
	"organizationName" varchar(200) DEFAULT '' NOT NULL,
	"accountName" varchar(200),
	"tokenCiphertext" text NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_media" (
	"id" serial PRIMARY KEY NOT NULL,
	"connectionId" integer NOT NULL,
	"contentHash" varchar(64) NOT NULL,
	"mediaId" varchar(200) NOT NULL,
	"path" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_oauth_states" (
	"id" serial PRIMARY KEY NOT NULL,
	"stateHash" varchar(64) NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"returnPath" varchar(300) DEFAULT '/' NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"usedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_shares" (
	"id" serial PRIMARY KEY NOT NULL,
	"publicId" varchar(36) NOT NULL,
	"idempotencyKey" varchar(36) NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"projectId" integer NOT NULL,
	"connectionId" integer,
	"source" jsonb NOT NULL,
	"mode" varchar(12) NOT NULL,
	"scheduledAt" timestamp with time zone,
	"content" text NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'sending' NOT NULL,
	"error" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_connections" ADD CONSTRAINT "social_connections_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_media" ADD CONSTRAINT "social_media_connectionId_social_connections_id_fk" FOREIGN KEY ("connectionId") REFERENCES "public"."social_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_oauth_states" ADD CONSTRAINT "social_oauth_states_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_shares" ADD CONSTRAINT "social_shares_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_shares" ADD CONSTRAINT "social_shares_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_shares" ADD CONSTRAINT "social_shares_connectionId_social_connections_id_fk" FOREIGN KEY ("connectionId") REFERENCES "public"."social_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_connections_owner_provider_unique" ON "social_connections" USING btree ("ownerOpenId","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "social_media_connection_hash_unique" ON "social_media" USING btree ("connectionId","contentHash");--> statement-breakpoint
CREATE UNIQUE INDEX "social_oauth_states_hash_unique" ON "social_oauth_states" USING btree ("stateHash");--> statement-breakpoint
CREATE INDEX "social_oauth_states_owner_idx" ON "social_oauth_states" USING btree ("ownerOpenId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "social_shares_public_id_unique" ON "social_shares" USING btree ("publicId");--> statement-breakpoint
CREATE UNIQUE INDEX "social_shares_owner_key_unique" ON "social_shares" USING btree ("ownerOpenId","idempotencyKey");--> statement-breakpoint
CREATE INDEX "social_shares_project_idx" ON "social_shares" USING btree ("projectId","createdAt");