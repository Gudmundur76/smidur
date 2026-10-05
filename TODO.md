
## Phase 4 — Generated Entities + CRUD

- [x] `project_entity_records` migration geymir `projectId`, authenticated owner, `entityId`, JSONB data og timestamps með owner/project indexes og cascade foreign keys.
- [x] Protected `entities.list/create/update/delete` procedures sannreyna project ownership, current app-spec entity ID og field types server-side.
- [x] Entity payloads hafa mörk: að hámarki 30 fields, 64 stafa field IDs og 2.000 stafa string values.
- [x] Dynamic table sækir raunveruleg Neon records í stað demo rows.
- [x] Dynamic form styður create og update með required fields, number, boolean, select, textarea og text/datetime input.
- [x] Row actions styðja update og delete; allar aðgerðir eru bundnar við authenticated owner, project ID og entity ID.
- [x] Authenticated browser-próf staðfesti create, update og delete í Neon með test record `Prófunarjóga`; test record var hreinsað eftir prófið.
- [x] Pagination, search og bulk actions eru komin fyrir stærri entity collections; search state sýnir einnig tómt niðurstöðuskilaboð.
