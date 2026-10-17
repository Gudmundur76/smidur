# Whop pricing facts (verified 17 Oct 2026)

## Whop fees (source: https://docs.whop.com/fees)
- Card processing: 2.7% + $0.30 per successful domestic card transaction.
- +1.5% international cards, +1% when currency conversion applies.
- Optional add-ons stack on top: Orchestration 0.8%, Billing 0.5%, Tax and remittance 2% (when enabled and tax collected).
- Unofficial sources (reddit/blogs, not verified): extra platform/marketplace fee (3% on direct links; up to ~30% on Whop marketplace discovery sales). CHECK in the Whop dashboard before pricing.
- Whop iOS in-app purchases: Apple takes 30% (https://docs.whop.com/payments-and-billing/fees/in-app-ios-purchases).

## Amplify credit costs (from code)
- shared/const.ts: BUILD_COST_CREDITS = 6, VISUAL_ASSET_COST_CREDITS = 8 (per generated image).
- shared/aiModels.ts: standard tier = 6 credits, premium tier = 6 + PREMIUM_SURCHARGE (6) = 12 credits.
  Premium models: Claude Sonnet 5.5, GPT-5.2, Kimi K3. Standard: auto, Gemini 3.8 Flash, GPT-5.6 Terra, DeepSeek V4.1 Flash.
- Paid edit = same credits as the chosen model tier. Free runtime fixes cost 0 credits.
- Telegram studio packs: Single 6 credits (250 Stars), Creator 18 (600), Studio 60 (1750). STAR_NET_USD = 0.013.

## Real build cost (project_builds.costMicroUsd, small sample, successful builds)
- create/deepseek-flash 6 cr: avg $0.032 (n=3); create/kimi-k3 6 cr: $0.126 (n=2); create/auto 6 cr: $0.115 (n=3)
- create/claude-sonnet charged 6 cr (old, before premium surcharge): avg $2.82, max $4.37 (n=3); charged 12 cr: $0.20 (n=1)
- edit: $0.03-$0.75; free fixes: avg $0.23 (n=18)
- failed builds (refunded): n=22, avg $0.29 each.
