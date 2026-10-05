
--> statement-breakpoint
INSERT INTO "project_memberships" ("projectId", "userOpenId", "role")
SELECT "id", "ownerOpenId", 'owner'::"project_member_role"
FROM "projects"
ON CONFLICT ("projectId", "userOpenId") DO NOTHING;
