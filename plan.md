
## Phase 6 — Project collaborators og invite flow

Memberships eru project-scoped og byggja á `project_memberships` með `owner`, `editor` og `viewer`. Owners mega invite-a, breyta roles og fjarlægja members; editors mega lesa og breyta entity records; viewers mega lesa. Owner membership er backfill-uð fyrir eldri projects.

Invites nota 7 daga expiry, email binding og SHA-256 hash af one-time random token. Raw token er aðeins skilað við stofnun invite, ekki vistað í Neon. Acceptance krefst þess að authenticated user email passi við invite email og lækkar aldrei núverandi hærra role.

Workspace sýnir members, pending invites, role controls og token acceptance. Project list, workspace, activity, versions og entity access nota sameiginlegt project access guard; entity writes eru editor/owner-only.
