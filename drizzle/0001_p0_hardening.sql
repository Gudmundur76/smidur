ALTER TABLE "projects" ADD COLUMN "idempotencyKey" varchar(64) NOT NULL;--> statement-breakpoint
ALTER TABLE "credits_ledger" ADD CONSTRAINT "credits_ledger_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credits_ledger" ADD CONSTRAINT "credits_ledger_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credits_owner_idx" ON "credits_ledger" USING btree ("ownerOpenId");--> statement-breakpoint
CREATE INDEX "credits_project_idx" ON "credits_ledger" USING btree ("projectId");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_idempotency_key_unique" ON "projects" USING btree ("idempotencyKey");--> statement-breakpoint
CREATE INDEX "projects_owner_idx" ON "projects" USING btree ("ownerOpenId");