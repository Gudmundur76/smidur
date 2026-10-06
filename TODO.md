
## Phase 10 — Neon Auth readiness og identity linking

- [x] `auth_identities` table með `provider`, `providerSubject`, email, timestamps, provider/subject unique index og user/provider unique index.
- [x] `auth_provider` enum styður `manus` og `neon` án þess að virkja Neon login.
- [x] Migration `0008_auth_identities.sql` er apply-uð í Neon og backfill-ar eldri `users` sem Manus identities.
- [x] `upsertUser` heldur Manus identity record uppfærðu í sömu database transaction og user/credits logic.
- [x] Provider-neutral external identity mapper styður framtíðar Neon claims án þess að breyta authorization shape.
- [x] Neon database verification: 1 user, 1 identity, 1 Manus identity; engin credential var birt.
- [x] Typecheck, 15 tests, production build og diff hygiene standast.
- [x] Optional Neon JWT boundary notar Bearer parsing, JWKS verification og issuer check; Manus OAuth er fallback þegar Neon Auth env vantar.
- [x] Optional Vite client notar `@neondatabase/neon-js` token API aðeins þegar `VITE_NEON_AUTH_URL` er stillt; Manus session hefur forgang.
- [x] Explicit identity mapping er krafa: óþekkt Neon `sub` fær engan local user access og email eitt sér link-ar ekki account.
- [x] Typecheck, 18 tests, production build, health/routes og diff hygiene standast.
- [x] Managed Neon Auth er virkjað á Amplify `main` branch með `better_auth` provider.
- [x] Development/Preview runtime hefur `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL` og `VITE_NEON_AUTH_URL` samstillt í secure config.
- [x] JWKS endpoint skilar gildu JSON með signing key; local/public health og routes standast.
- [ ] Eftir er að búa til explicit account-linking UX og prófa Neon sign-in með test account; email eitt og sér má áfram ekki link-a account.

## Phase 11 — Explicit Neon account linking

- [x] Server verifier exposes verified Neon `sub`/email claims only after Bearer JWT, JWKS and issuer validation.
- [x] `auth.linkNeon` requires the existing Manus session plus a valid Neon Bearer session; it never accepts a client-supplied subject.
- [x] Linking is atomic, idempotent and protected against linking one Neon identity to another Amplify user or linking a second Neon identity to one user.
- [x] Link action writes `user.identity_linked` to the audit trail.
- [x] Workspace includes Neon Auth sign-in/sign-up toggle and explicit `Skrá inn og tengja` action.
- [x] Workspace sýnir live stöðu þegar identity er tengd, með linked email og síðasta `lastSeenAt`.
- [x] Browser smoke check shows the linking card in authenticated Workspace; no Neon credentials were entered or stored.
- [ ] Remaining: test with a real Neon Auth account and decide production cookie/domain settings before making Neon the primary provider.

## Phase 12 — Neon identity lifecycle

- [x] `auth.unlinkNeon` er protected og eyðir aðeins Neon mapping fyrir núverandi Manus user.
- [x] Unlink er atomic og skrifar `user.identity_unlinked` audit event.
- [x] Workspace sýnir explicit `Aftengja Neon identity` action með browser confirmation.
- [x] Eftir unlink endurles Workspace identity status og sýnir aftur linking form.
- [x] Typecheck, 18 tests, build, health og diff hygiene standast.
- [ ] Ekki framkvæma unlink sjálfkrafa; raunverulegt Neon sign-in/link próf þarf notanda takeover eða notendainnslátt.
