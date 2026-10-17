# Whop payments: verified integration facts (17 Oct 2026)

Sources: https://docs.whop.com/developer/quickstart.md, https://docs.whop.com/developer/guides/embed-checkout.md,
@whop/sdk 2.6.0 source (helpers/verifyWebhook.mjs).

- API key: Whop dashboard > Developer > Account API Keys > Create. Env `WHOP_API_KEY`. Server only.
- Create a one-off checkout with an inline plan (SDK): `client.checkoutConfigurations.create({ plan: { title, plan_type: "one_time", initial_price: 9.99, currency: "usd" }, metadata: {...} })`
  -> returns `purchase_url` (hosted checkout). Cannot send both `plan` and `plan_id`. Redirect URLs are options on this call.
- Webhook: Dashboard > Developer > Webhooks > Create. HTTPS URL, API version v1, event `payment.succeeded`. Secret starts with `ws_`, env `WHOP_WEBHOOK_SECRET`.
- Verify: `import { unwrapWebhook } from "@whop/sdk/helpers"; unwrapWebhook(rawBodyString, { headers, key: WHOP_WEBHOOK_SECRET })` (Standard Webhooks; RAW body required). Respond 200 within 5 s or Whop retries.
- Payment webhook carries the `metadata` set at checkout. Fulfil ONLY from the webhook, never from the return URL.
- Test environment: Whop sandbox has its own dashboard and keys (docs.whop.com/developer/guides/sandbox).

## Implemented (Phase 122)
- shared/whop.ts WHOP_PACKS (USD: single 4.99/6, creator 9.99/18, studio 29.99/60); table whop_credit_purchases (migration 0037, applied to Neon).
- server/whopPay.ts + whopRoutes.ts: POST /api/whop/checkout (session cookie, wh_ users only, 10 per 10 min), POST /api/whop/webhook (raw body, registered before JSON parser, Standard Webhooks signature), pending -> paid once + ledger row `whop:<id>`.
- Gated by WHOP_ENABLED + WHOP_APP_ID + WHOP_API_KEY + WHOP_WEBHOOK_SECRET: without the last two the endpoints return 404 and no buy buttons work.
- UNVERIFIED against live Whop: payment amount field name (`total`), refund event names/fields (payment.refunded / refund.created), WhopClient export name. Run one sandbox/real $4.99 test before announcing.
