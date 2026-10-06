
## Phase 11 — Optional Neon Auth adapter

Opinber Neon contract er staðfest: React/Vite notar `@neondatabase/neon-js` og `VITE_NEON_AUTH_URL`; Managed Auth tokens eru stuttlíf Bearer JWT og serverinn sannreynir þau með `jose`, `NEON_AUTH_JWKS_URL` og issuer sem origin úr `NEON_AUTH_BASE_URL`.

Amplify er nú með optional adapter. Browser client sækir Neon token aðeins þegar `VITE_NEON_AUTH_URL` er stillt og heldur Manus session token í forgangi. Server context reynir Neon Bearer JWT fyrst þegar bæði server env-gildi eru til staðar, en fellur annars aftur á Manus OAuth. Neon JWT fær aðeins local access ef `providerSubject` er þegar explicit link-uð í `auth_identities`; email er aldrei notað eitt og sér til auto-linking.

Managed Neon Auth hefur nú verið virkjað á Amplify `main` branch með `better_auth`. Secure Development config er samstillt með branch Base URL, JWKS URL og public Vite Auth URL. JWKS endpoint skilar giltu JSON með signing key og local/public Preview health/routes standast. Manus login er enn óbreytt og fallback.

Næsta lota er explicit account-linking UX og Neon test sign-in. Neon identity má aðeins tengjast eftir verified Neon session og explicit action frá notanda; email eitt og sér má aldrei auto-link-a local account. Production þarf síðan sérstaka cookie/domain ákvörðun áður en Neon verður primary provider.
