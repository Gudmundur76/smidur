ALTER TABLE "projects" ADD COLUMN "locale" varchar(16) DEFAULT 'is-IS' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "market" varchar(32) DEFAULT 'iceland' NOT NULL;