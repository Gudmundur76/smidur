
## Phase 11 — Optional Neon Auth adapter

Opinber Neon contract er staðfest: React/Vite notar `@neondatabase/neon-js` og `VITE_NEON_AUTH_URL`; Managed Auth tokens eru stuttlíf Bearer JWT og serverinn sannreynir þau með `jose`, `NEON_AUTH_JWKS_URL` og issuer sem origin úr `NEON_AUTH_BASE_URL`.

Amplify er nú með optional adapter. Browser client sækir Neon token aðeins þegar `VITE_NEON_AUTH_URL` er stillt og heldur Manus session token í forgangi. Server context reynir Neon Bearer JWT fyrst þegar bæði server env-gildi eru til staðar, en fellur annars aftur á Manus OAuth. Neon JWT fær aðeins local access ef `providerSubject` er þegar explicit link-uð í `auth_identities`; email er aldrei notað eitt og sér til auto-linking.

Raunveruleg Neon Auth virkjun er vísvitandi eftir: hún krefst branch Auth Base URL/JWKS URL, callback/cookie ákvörðunar fyrir Preview og production, explicit linking UX og test account. Þetta heldur núverandi Manus login stöðugu á meðan adapterinn er tilbúinn.
