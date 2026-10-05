
## Phase 4 — Generated Entities + CRUD

- [x] `project_entity_records` migration geymir `projectId`, authenticated owner, `entityId`, JSONB data og timestamps með owner/project indexes og cascade foreign keys.
- [x] Protected `entities.list/create/update/delete` procedures sannreyna project ownership, current app-spec entity ID og field types server-side.
- [x] Entity payloads hafa mörk: að hámarki 30 fields, 64 stafa field IDs og 2.000 stafa string values.
- [x] Dynamic table sækir raunveruleg Neon records í stað demo rows.
- [x] Dynamic form styður create og update með required fields, number, boolean, select, textarea og text/datetime input.
- [x] Row actions styðja update og delete; allar aðgerðir eru bundnar við authenticated owner, project ID og entity ID.
- [x] Authenticated browser-próf staðfesti create, update og delete í Neon með test record `Prófunarjóga`; test record var hreinsað eftir prófið.
- [x] Pagination, search og bulk actions eru komin fyrir stærri entity collections; search state sýnir einnig tómt niðurstöðuskilaboð.

## Phase 5 — Activity log, audit trail og user roles

- [x] `audit_events` migration með project/actor foreign keys, JSONB metadata og indexed timestamps er apply-uð í Neon.
- [x] Project create/version/rollback og entity create/update/delete/bulk-delete skrifa audit event í sömu transaction.
- [x] Eldri projects fá `project.created` legacy backfill í fyrsta activity query.
- [x] Protected `audit.recent` query er owner-scoped við project.
- [x] Admin-only `admin.users` og `admin.setRole` endpoints eru komin; self-role change er bannað.
- [x] Workspace sýnir Activity panel og admin-only Aðgangsstýring-panel með role toggle.
- [x] Browser-próf staðfesti `Verkefni stofnað` activity entry á project 1 eftir backfill.
- [ ] Næsti áfangi: project collaborators/memberships með role `owner`, `editor`, `viewer` og invite flow.
