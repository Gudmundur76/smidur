CREATE TABLE "telegram_referrals" (
	"id" serial PRIMARY KEY NOT NULL,
	"inviteeTelegramId" varchar(32) NOT NULL,
	"inviterTelegramId" varchar(32) NOT NULL,
	"slug" varchar(80),
	"source" varchar(16) NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"qualifiedAt" timestamp with time zone,
	"rewardedAt" timestamp with time zone,
	CONSTRAINT "telegram_referrals_inviteeTelegramId_unique" UNIQUE("inviteeTelegramId")
);
--> statement-breakpoint
CREATE INDEX "telegram_referrals_inviter_idx" ON "telegram_referrals" USING btree ("inviterTelegramId");