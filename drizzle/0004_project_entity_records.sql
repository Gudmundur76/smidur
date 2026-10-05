CREATE TABLE "project_entity_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"projectId" integer NOT NULL,
	"ownerOpenId" varchar(64) NOT NULL,
	"entityId" varchar(64) NOT NULL,
	"data" jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_entity_records" ADD CONSTRAINT "project_entity_records_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_entity_records" ADD CONSTRAINT "project_entity_records_ownerOpenId_users_openId_fk" FOREIGN KEY ("ownerOpenId") REFERENCES "public"."users"("openId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_entity_records_project_entity_idx" ON "project_entity_records" USING btree ("projectId","entityId");--> statement-breakpoint
CREATE INDEX "project_entity_records_owner_idx" ON "project_entity_records" USING btree ("ownerOpenId");