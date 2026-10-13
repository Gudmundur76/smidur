CREATE TABLE "api_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"userOpenId" varchar(64) NOT NULL,
	"name" varchar(80) NOT NULL,
	"tokenHash" varchar(64) NOT NULL,
	"prefix" varchar(16) NOT NULL,
	"scopes" varchar(120) DEFAULT 'read,export' NOT NULL,
	"lastUsedAt" timestamp with time zone,
	"expiresAt" timestamp with time zone,
	"revokedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_userOpenId_users_openId_fk" FOREIGN KEY ("userOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_tokens_hash_unique" ON "api_tokens" USING btree ("tokenHash");--> statement-breakpoint
CREATE INDEX "api_tokens_user_idx" ON "api_tokens" USING btree ("userOpenId");