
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

## Phase 6 — Project collaborators og invite flow

- [x] `project_memberships` með unique project/user constraint, owner/editor/viewer role og project/user indexes.
- [x] `project_invites` með hashed one-time token, pending/accepted/revoked status, 7 daga expiry og project/email indexes.
- [x] Migration `0006_project_memberships.sql` backfill-ar owner membership fyrir eldri projects.
- [x] Owner getur búið til invite fyrir editor eða viewer; raw token er aðeins skilað einu sinni og aðeins hash er vistað.
- [x] Innskráður notandi getur samþykkt token aðeins ef email passar við invite email; núverandi hærra role er aldrei lækkað.
- [x] Owner getur séð members, breytt editor/viewer role og fjarlægt non-owner members; owner er óbreytanlegur.
- [x] Workspace sýnir Collaborators panel, invite form, pending invites og token acceptance form.
- [x] Project list, Workspace, Activity, versions og entity CRUD nota project membership access; entity writes krefjast editor eða owner.
- [x] Typecheck, 13 tests, production build, health/routes og authenticated browser-próf á owner membership/collaborators UI standast.
- [ ] Næsti áfangi: invite revoke/resend og full email delivery integration.

## Phase 7 — Invite lifecycle

- [x] Owner getur afturkallað pending invite; aðgerðin er owner-scoped, atomic og audit-logguð.
- [x] Owner getur sent pending invite aftur; gamla tokenið er revoked og nýtt hashed one-time token er búið til með nýjum 7 daga expiry.
- [x] Workspace sýnir `Senda aftur` og `Afturkalla` controls fyrir pending invites og birtir nýja tokenið aðeins við resend response.
- [x] Accept flow heldur hærra núverandi role; resend/revoke hefur engin áhrif á memberships.
- [x] Typecheck, 13 tests, production build og authenticated Workspace smoke-próf standast.
- [x] Manual-token delivery er samþykkt workflow: owner afritar nýja tokenið úr Workspace og sendir það utan kerfis; enginn email provider er tengdur.
