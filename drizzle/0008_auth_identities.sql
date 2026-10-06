CREATE TYPE "public"."auth_provider" AS ENUM('manus', 'neon');--> statement-breakpoint
CREATE TABLE "auth_identities" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" integer NOT NULL,
	"provider" "auth_provider" NOT NULL,
	"providerSubject" varchar(255) NOT NULL,
	"email" varchar(320),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastSeenAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_identities" ADD CONSTRAINT "auth_identities_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "auth_identities_provider_subject_unique" ON "auth_identities" USING btree ("provider","providerSubject");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_identities_user_provider_unique" ON "auth_identities" USING btree ("userId","provider");--> statement-breakpoint
CREATE INDEX "auth_identities_user_idx" ON "auth_identities" USING btree ("userId");--> statement-breakpoint
INSERT INTO "auth_identities" ("userId", "provider", "providerSubject", "email")
SELECT "id", 'manus'::"auth_provider", "openId", "email"
FROM "users"
ON CONFLICT ("provider", "providerSubject") DO NOTHING;
