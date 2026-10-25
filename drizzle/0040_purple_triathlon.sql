CREATE TABLE "project_mcp_usage" (
	"projectId" integer NOT NULL,
	"day" date NOT NULL,
	"tool" varchar(60) NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "project_mcp_usage_projectId_day_tool_pk" PRIMARY KEY("projectId","day","tool")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "mcp" jsonb;--> statement-breakpoint
ALTER TABLE "project_mcp_usage" ADD CONSTRAINT "project_mcp_usage_projectId_projects_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;