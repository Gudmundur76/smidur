# Whop app status

Phase 1 (identity shell) code is in: `shared/whop.ts`, `server/whopAuth.ts`, `server/whopRoutes.ts`, `client/src/pages/WhopApp.tsx`.
Everything is OFF until `WHOP_ENABLED=true`; without a configured key every token is rejected.

Owner actions still needed (Phase 0): create the Whop app, set base URL to amplify.is, then add env vars
`WHOP_APP_ID`, `WHOP_ENABLED=true`, and one of `WHOP_JWKS_URL` or `WHOP_JWT_PUBLIC_KEY` (+ `WHOP_JWT_ALG`).
UNVERIFIED: Whop's JWT signing key and claim names (we trust `aud` and `sub`); confirm with Whop support or SDK source.
Deferred: `auth_identities` provider enum has no `whop` value yet (needs a migration); users are keyed by `wh_<user id>` openId.
Not built yet: payments, webhooks, refunds, dashboard view content (Phases 2-4).
