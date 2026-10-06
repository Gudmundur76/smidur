ALTER TABLE "credits_ledger" ADD COLUMN "idempotencyKey" varchar(128);--> statement-breakpoint
CREATE UNIQUE INDEX "credits_owner_idempotency_unique" ON "credits_ledger" USING btree ("ownerOpenId","idempotencyKey");--> statement-breakpoint
ALTER TABLE "credits_ledger" ADD CONSTRAINT "credits_amount_nonzero" CHECK ("credits_ledger"."amount" <> 0);