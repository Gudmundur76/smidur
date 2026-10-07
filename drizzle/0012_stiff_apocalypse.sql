CREATE TYPE "public"."credit_purchase_status" AS ENUM('pending', 'paid', 'failed', 'expired');--> statement-breakpoint
CREATE TABLE "credit_purchases" (
	"id" serial PRIMARY KEY NOT NULL,
	"userOpenId" varchar(64) NOT NULL,
	"packId" varchar(40) NOT NULL,
	"credits" integer NOT NULL,
	"amountIsk" integer NOT NULL,
	"status" "credit_purchase_status" DEFAULT 'pending' NOT NULL,
	"checkoutSessionId" varchar(255) NOT NULL,
	"paymentIntentId" varchar(255),
	"paidAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_purchases_credits_positive" CHECK ("credit_purchases"."credits" > 0),
	CONSTRAINT "credit_purchases_amount_positive" CHECK ("credit_purchases"."amountIsk" > 0)
);
--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"eventId" varchar(255) PRIMARY KEY NOT NULL,
	"type" varchar(80) NOT NULL,
	"processedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_purchases" ADD CONSTRAINT "credit_purchases_userOpenId_users_openId_fk" FOREIGN KEY ("userOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_purchases_session_unique" ON "credit_purchases" USING btree ("checkoutSessionId");--> statement-breakpoint
CREATE INDEX "credit_purchases_user_created_idx" ON "credit_purchases" USING btree ("userOpenId","createdAt");