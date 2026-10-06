
## Phase 10 — Neon Auth readiness og identity linking

- [x] `auth_identities` table með `provider`, `providerSubject`, email, timestamps, provider/subject unique index og user/provider unique index.
- [x] `auth_provider` enum styður `manus` og `neon` án þess að virkja Neon login.
- [x] Migration `0008_auth_identities.sql` er apply-uð í Neon og backfill-ar eldri `users` sem Manus identities.
- [x] `upsertUser` heldur Manus identity record uppfærðu í sömu database transaction og user/credits logic.
- [x] Provider-neutral external identity mapper styður framtíðar Neon claims án þess að breyta authorization shape.
- [x] Neon database verification: 1 user, 1 identity, 1 Manus identity; engin credential var birt.
- [x] Typecheck, 15 tests, production build og diff hygiene standast.
- [ ] Neon Auth login/callback adapter, cookie policy og explicit account-linking flow eru enn eftir; ekki auto-linka aðeins út frá email.
