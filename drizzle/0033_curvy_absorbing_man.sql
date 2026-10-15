CREATE TABLE "telegram_purchases" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"itemId" varchar(48) NOT NULL,
	"title" varchar(64) NOT NULL,
	"stars" integer NOT NULL,
	"consumable" boolean DEFAULT true NOT NULL,
	"telegramUserId" varchar(24) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"chargeId" varchar(255),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"paidAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "telegram_purchases" ADD CONSTRAINT "telegram_purchases_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_purchases_charge_unique" ON "telegram_purchases" USING btree ("chargeId");--> statement-breakpoint
CREATE INDEX "telegram_purchases_user_idx" ON "telegram_purchases" USING btree ("projectId","telegramUserId");