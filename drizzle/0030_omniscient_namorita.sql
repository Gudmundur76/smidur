CREATE TABLE "tenant_domains" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenantId" integer NOT NULL,
	"host" varchar(253) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_domains_host_unique" UNIQUE("host")
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" varchar(40) NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"plan" varchar(16) DEFAULT 'studio' NOT NULL,
	"settings" jsonb NOT NULL,
	"messages" jsonb,
	"messagesLocale" varchar(35),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "credit_purchases" ADD COLUMN "tenantId" integer;--> statement-breakpoint
ALTER TABLE "credit_purchases" ADD COLUMN "currency" varchar(3) DEFAULT 'isk' NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_purchases" ADD COLUMN "amountMinor" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tenantId" integer;--> statement-breakpoint
ALTER TABLE "tenant_domains" ADD CONSTRAINT "tenant_domains_tenantId_tenants_id_fk" FOREIGN KEY ("tenantId") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tenant_domains_tenant_idx" ON "tenant_domains" USING btree ("tenantId");--> statement-breakpoint
CREATE INDEX "tenants_owner_idx" ON "tenants" USING btree ("ownerOpenId");