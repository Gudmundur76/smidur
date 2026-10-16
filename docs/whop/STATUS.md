# Whop app status

Phase 1 (identity shell) code is in: `shared/whop.ts`, `server/whopAuth.ts`, `server/whopRoutes.ts`, `client/src/pages/WhopApp.tsx`.
Everything is OFF until `WHOP_ENABLED=true`; without a configured key every token is rejected.

Owner actions still needed (Phase 0): create the Whop app, set base URL to amplify.is, then add env vars
`WHOP_APP_ID` and `WHOP_ENABLED=true` (the JWKS URL defaults to Whop's public endpoint).
VERIFIED 16 Oct 2026 from Whop's Python SDK source: JWKS https://api.whop.com/.well-known/jwks.json, ES256, issuer `urn:whopcom:exp-proxy`, `sub` = user id, `aud` = app id (string). The live JWKS endpoint returned 2 EC P-256 keys.
Deferred: `auth_identities` provider enum has no `whop` value yet (needs a migration); users are keyed by `wh_<user id>` openId.
Not built yet: payments, webhooks, refunds, dashboard view content (Phases 2-4).
