CREATE TABLE "app_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"productId" integer,
	"productSlug" varchar(48) NOT NULL,
	"productName" varchar(120) NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"amount" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"feeAmount" integer DEFAULT 0 NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"appUserId" integer,
	"customerEmail" varchar(200),
	"stripeAccountId" varchar(64) NOT NULL,
	"stripeSessionId" varchar(255),
	"stripePaymentIntentId" varchar(255),
	"livemode" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"paidAt" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app_products" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"slug" varchar(48) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" varchar(500) DEFAULT '' NOT NULL,
	"amount" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payout_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"provider" varchar(16) DEFAULT 'stripe' NOT NULL,
	"stripeAccountId" varchar(64) NOT NULL,
	"country" varchar(2) NOT NULL,
	"chargesEnabled" boolean DEFAULT false NOT NULL,
	"payoutsEnabled" boolean DEFAULT false NOT NULL,
	"detailsSubmitted" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_orders" ADD CONSTRAINT "app_orders_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_orders" ADD CONSTRAINT "app_orders_productId_app_products_id_fk" FOREIGN KEY ("productId") REFERENCES "public"."app_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_orders" ADD CONSTRAINT "app_orders_appUserId_app_users_id_fk" FOREIGN KEY ("appUserId") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_products" ADD CONSTRAINT "app_products_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_orders_session_unique" ON "app_orders" USING btree ("stripeSessionId");--> statement-breakpoint
CREATE INDEX "app_orders_project_idx" ON "app_orders" USING btree ("projectId","createdAt");--> statement-breakpoint
CREATE INDEX "app_orders_user_idx" ON "app_orders" USING btree ("projectId","appUserId");--> statement-breakpoint
CREATE UNIQUE INDEX "app_products_project_slug_unique" ON "app_products" USING btree ("projectId","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_accounts_owner_unique" ON "payout_accounts" USING btree ("ownerOpenId");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_accounts_stripe_unique" ON "payout_accounts" USING btree ("stripeAccountId");