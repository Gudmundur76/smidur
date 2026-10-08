CREATE TABLE "site_imports" (
	"id" serial PRIMARY KEY NOT NULL,
	"publicId" varchar(36) NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"url" text NOT NULL,
	"host" varchar(253) NOT NULL,
	"snapshot" jsonb NOT NULL,
	"pageCount" integer DEFAULT 0 NOT NULL,
	"imageCount" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_builds" ADD COLUMN "sourceImportId" integer;--> statement-breakpoint
ALTER TABLE "site_imports" ADD CONSTRAINT "site_imports_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "site_imports_public_id_unique" ON "site_imports" USING btree ("publicId");--> statement-breakpoint
CREATE INDEX "site_imports_owner_idx" ON "site_imports" USING btree ("ownerOpenId","createdAt");--> statement-breakpoint
ALTER TABLE "project_builds" ADD CONSTRAINT "project_builds_sourceImportId_site_imports_id_fk" FOREIGN KEY ("sourceImportId") REFERENCES "public"."site_imports"("id") ON DELETE set null ON UPDATE no action;