
## Phase 5 — Activity log, audit trail og user roles

- `audit_events` er append-only event table með optional project scope, authenticated actor, event type, entity identifiers, metadata JSONB og indexed timestamps.
- Project versioning, rollback, entity create/update/delete/bulk-delete og role changes skrifa audit event í sömu database transaction og aðgerðina sjálfa.
- Eldri verkefni fá `project.created` legacy backfill í fyrsta activity query svo UI sýni ekki tómt log eftir migration.
- `audit.recent` er protected og owner-scoped. `admin.users` og `admin.setRole` eru admin-only; notandi má ekki breyta sínu eigin role.
- Workspace sýnir Activity panel. Admin users fá Aðgangsstýring-panel; role change events eru skráðir án project scope.
