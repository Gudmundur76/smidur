
## Phase 8 — Publish og public share

- [x] Projects hafa `publicSlug`, `publishedVersion` og `publishedAt`; migration `0007_published_share.sql` er apply-uð í Neon.
- [x] Owner/editor geta publish-að current version; publish er atomic, audit-loggað og endurnýtir slug þegar project er birt aftur.
- [x] Owner getur unpublish-að; það fjarlægir published state en varðveitir allar immutable versions.
- [x] `/share/:slug` sækir aðeins published project/version í public procedure og sýnir read-only app-spec renderer.
- [x] Public share sýnir ekki raunveruleg Neon entity records og er með read-only controls til að forðast óheimilar mutations.
- [x] Route manifest, typecheck, 13 tests, production build, migration og health checks standast.
- [x] Með explicit confirmation var project 1 birt sem version 1 og public share verified á `/share/nytt-verkefni-adea7015ec`.
