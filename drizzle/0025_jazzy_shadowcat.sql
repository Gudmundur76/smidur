CREATE TABLE "beta_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(24) NOT NULL,
	"label" varchar(80),
	"usedByOpenId" varchar(64),
	"usedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beta_signups" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL,
	"email" varchar(200) NOT NULL,
	"note" varchar(500),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "beta_codes_code_unique" ON "beta_codes" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "beta_codes_used_by_unique" ON "beta_codes" USING btree ("usedByOpenId");--> statement-breakpoint
CREATE UNIQUE INDEX "beta_signups_email_unique" ON "beta_signups" USING btree ("email");