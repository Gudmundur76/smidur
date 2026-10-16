# Handoff spec: Amplify as a Whop App (v0, 2026-10-16)
Sources: docs.whop.com/developer/guides/{app-views,authentication,iframe,permissions,webhooks,sandbox,dev-proxy,accept-payments,refunds-and-disputes}, /developer/platforms/collect-payments-for-connected-accounts, github.com/whopio/whop-nextjs-app-template. UNVERIFIED items flagged.

## Constraints
- Telegram build: Stars only, never show Whop links/prices. Whop build: Whop payments only, never Stars. Gate by `platform`.
- Fulfil credits only from `payment.succeeded` webhook, never from client response.
- Whop sandbox does NOT support Apps -> iframe/inAppPurchase must be tested in prod with a cheap hidden test variant. Webhook signature + crediting can be tested in sandbox.
- Same-origin: Whop injects `x-whop-user-token` only on requests to the iframe origin (`App.base_url`). Serve SPA and `/api`+tRPC from the same host (or reverse-proxy).

## Phase 1 – Shell + identity
- Hosting paths: Experience `/experiences/[experienceId]`, Dashboard `/dashboard/[companyId]`, Discover `/discover`. Add Vite routes for these (reuse existing Studio/Play UI).
- `client/src/platform/index.ts`: `detectPlatform(): 'telegram'|'whop'|'web'` (Telegram initData present → telegram; path `/experiences|/dashboard|/discover` → whop).
- `client/src/platform/whop.ts`: `createSdk({ appId: import.meta.env.VITE_WHOP_APP_ID })` from `@whop/iframe` (or `WhopIframeSdkProvider` from `@whop/react`).
- `server/auth/whop.ts`: verify `x-whop-user-token` JWT. NOTE: docs say `verifyUserToken` is not in current TS `@whop/sdk`; implement with `jose` (check signature, `exp`, `aud == WHOP_APP_ID`). Signing key/JWKS URL UNVERIFIED — get from Whop SDK source/support. Then `users.checkAccess({id, resource_id: experienceId})`; dashboard requires `access_level === 'admin'` on `biz_`.
- tRPC context: `ctx.identity = { provider, providerUserId, accountId }` from Telegram initData OR Whop token.
- DB (Drizzle migration): `identities(id, provider text, provider_user_id text, account_id fk, created_at, UNIQUE(provider, provider_user_id))`. Backfill existing telegram users. Add `whop_experience_id`, `whop_company_id` to sessions/analytics as needed.
- Local dev: `pnpm add -D @whop-apps/dev-proxy`; `"dev:whop": "whop-proxy --command 'pnpm dev'"`.

## Phase 2 – Payments
- `server/payments/provider.ts`: interface `PaymentProvider { createPurchase(accountId, packId): Promise<ClientPayload> }`; `telegramStars.ts` (existing), `whop.ts` (new).
- Packs (`shared/packs.ts`): `{ id:'creator', credits:18, stars:600, usd:9.99, whopPlanId:env }`, `{ id:'studio', credits:60, stars:1750, usd:29.99 }`, optional `{ id:'single', credits:6, stars:250, usd:4.99 }` (fee ~12%, default off on Whop).
- tRPC `billing.createWhopCheckout({packId})` → server creates checkout configuration (`POST /api/v1/checkout_configurations`, plan/variant + `metadata:{account_id, pack_id, nonce}`) → returns `{id, planId}`; client calls `iframeSdk.inAppPurchase({ planId, id })`; on `status:'ok'` show "processing" and poll `billing.balance`.
- `POST /webhooks/whop` (raw body!): `unwrapWebhook(payload, {headers, key: WHOP_WEBHOOK_SECRET})` from `@whop/sdk/helpers`; respond 200 < 5 s; process async.
- Tables: `payment_events(provider, event_id, type, payload jsonb, processed_at, UNIQUE(provider,event_id))`; `credit_ledger` add `source`, `external_ref UNIQUE` (`whop:pay_xxx`). Insert event + ledger in one transaction; duplicate → no-op.
- Validate: amount/currency match pack; metadata.account_id exists; account_id of event == our biz.

## Phase 3 – Refunds, disputes, referrals
- `refund.created` / `dispute.created` → ledger `clawback` (-credits, `external_ref: whop:refund:<id>`), balance may go negative → block new builds until ≥ 0. `dispute.updated` won → re-credit.
- Referral: 6 credits on referee's first paid purchase (any provider); claw back if that payment refunded. Whop ref param via experience URL `?ref=` — UNVERIFIED that it survives the iframe; fallback: "enter code" field.
- Existing automatic refund of failed builds stays credit-level (no Whop refund).

## Phase 4 – Dashboard view + listing
- `/dashboard/:companyId`: creator stats (players, builds, credits sold in their whop), curate featured games. Admin-only.
- Permissions: declare minimal set (+ `webhook_receive:*` for payments/refunds/disputes) with justifications.
- App Store listing (category Games/AI), Discover page. Review requirements UNVERIFIED.
- Creator rev-share (model a): optional, via transfers to creator account — UNVERIFIED for app payments; behind flag.

## Phase 5 (later) – Model (b): creators sell Amplify-built games
- Creator builds game in Studio → publish as experience in their whop, gated by `checkAccess` customer on that `exp_`. Creator sells membership; Amplify bills creator for build credits or uses connected accounts `application_fee_amount`.

## Env vars
`WHOP_API_KEY`, `WHOP_APP_ID`, `VITE_WHOP_APP_ID`, `WHOP_COMPANY_ID` (biz_), `WHOP_WEBHOOK_SECRET` (ws_…, pass as-is), `WHOP_ENV=production|sandbox`, `WHOP_PLAN_CREATOR`, `WHOP_PLAN_STUDIO`, `WHOP_PLAN_SINGLE`, `WHOP_TEST_PLAN` (cheap hidden), `WHOP_ENABLED=false`.

## Endpoints
- `GET /experiences/:experienceId/*`, `/dashboard/:companyId/*`, `/discover` → SPA
- tRPC `auth.me`, `billing.packs`, `billing.createWhopCheckout`, `billing.balance`
- `POST /webhooks/whop`

## Test plan
- Unit: JWT verify (valid/expired/wrong aud/missing), platform detection, pack mapping, Stars UI hidden on whop and Whop UI hidden on telegram.
- Webhook: valid/invalid signature, replay same `webhook-id` ⇒ credited once, out-of-order refund before payment, amount mismatch rejected, refund → clawback, dispute won → re-credit, negative balance blocks builds, referral grant + clawback.
- Sandbox: create webhook + test card 4242… end-to-end crediting via hosted checkout link (no iframe).
- Prod smoke (owner account): install via `https://whop.com/apps/app_xxx/install`, open experience, verify identity, buy WHOP_TEST_PLAN with inAppPurchase, confirm credits, refund it, confirm clawback.
- Regression: `pnpm check`, existing referral/Stars tests (phase110) unchanged.

## Open questions
JWT key for Node verification; MoR/fund flow for inAppPurchase inside another creator's whop; built-in dev rev-share; App Store review rules; payouts to Iceland; whether credits risk "digital currency" classification (describe as non-transferable build credits, state expiry, no "lifetime").
