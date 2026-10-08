CREATE TABLE "project_daily_views" (
	"projectId" integer NOT NULL,
	"day" date NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_daily_views_projectId_day_pk" PRIMARY KEY("projectId","day"),
	CONSTRAINT "project_daily_views_nonnegative" CHECK ("project_daily_views"."views" >= 0)
);
--> statement-breakpoint
ALTER TABLE "project_daily_views" ADD CONSTRAINT "project_daily_views_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;