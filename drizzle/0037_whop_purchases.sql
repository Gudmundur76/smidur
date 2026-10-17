CREATE TABLE "whop_credit_purchases" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"packId" varchar(32) NOT NULL,
	"credits" integer NOT NULL,
	"priceCents" integer NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"checkoutConfigId" varchar(64),
	"paymentId" varchar(64),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"paidAt" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "whop_credit_purchases" ADD CONSTRAINT "whop_credit_purchases_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whop_credit_purchases_payment_unique" ON "whop_credit_purchases" USING btree ("paymentId");--> statement-breakpoint
CREATE INDEX "whop_credit_purchases_owner_idx" ON "whop_credit_purchases" USING btree ("ownerOpenId","createdAt");