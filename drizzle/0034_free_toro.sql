ALTER TYPE "public"."auth_provider" ADD VALUE 'telegram';--> statement-breakpoint
CREATE TABLE "telegram_credit_purchases" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"telegramUserId" varchar(24) NOT NULL,
	"packId" varchar(32) NOT NULL,
	"credits" integer NOT NULL,
	"stars" integer NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"chargeId" varchar(255),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"paidAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "telegram_credit_purchases" ADD CONSTRAINT "telegram_credit_purchases_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_credit_purchases_charge_unique" ON "telegram_credit_purchases" USING btree ("chargeId");--> statement-breakpoint
CREATE INDEX "telegram_credit_purchases_owner_idx" ON "telegram_credit_purchases" USING btree ("ownerOpenId","createdAt");