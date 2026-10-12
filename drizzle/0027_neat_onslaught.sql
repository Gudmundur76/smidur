CREATE TABLE "build_candidates" (
	"id" serial PRIMARY KEY NOT NULL,
	"buildId" integer NOT NULL,
	"projectId" integer NOT NULL,
	"files" jsonb NOT NULL,
	"bundle" text NOT NULL,
	"css" text NOT NULL,
	"summary" text,
	"model" varchar(128),
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "build_candidates" ADD CONSTRAINT "build_candidates_buildId_project_builds_id_fk" FOREIGN KEY ("buildId") REFERENCES "public"."project_builds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_candidates" ADD CONSTRAINT "build_candidates_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "build_candidates_build_unique" ON "build_candidates" USING btree ("buildId");--> statement-breakpoint
CREATE INDEX "build_candidates_project_idx" ON "build_candidates" USING btree ("projectId");