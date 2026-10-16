# Amplify sem Whop-app – áætlun (16. okt. 2026)
Framhald af `whop-mat.md`. Byggt á opinberum skjölum docs.whop.com (sótt 16.10.2026). **Óstaðfest** = fann ekki í opinberum skjölum.

## 1. Hvernig Whop-öpp virka
- App er sett upp („installed“) inn í whop (fyrirtæki/samfélag) annars skapara og keyrir þar. Whop sér um innskráningu, greiðslur og farsíma. https://docs.whop.com/developer/apps/overview
- **Sýnir (views)** (https://docs.whop.com/developer/guides/app-views):
  - *Experience view* – fyrir meðlimi, birtist í hliðarstiku whop-sins; slóð `/experiences/[experienceId]` (`exp_…`). „Community games“ eru nefnd sérstaklega sem notkun.
  - *Dashboard view* – fyrir skaparann/stjórnanda; `/dashboard/[companyId]` (`biz_…`).
  - *Discover path* – `/discover`, kynningarsíða appsins (úr Next.js-sniðmátinu: https://github.com/whopio/whop-nextjs-app-template).
- Appið keyrir á **okkar þjóni** og birtist í iframe á whop.com. https://docs.whop.com/developer/concepts
- **Iframe SDK**: `@whop/iframe` (`createSdk({appId})`) eða `@whop/react` (`WhopIframeSdkProvider`, `useIframeSdk`). Notar `postMessage`, aðeins í vafra. Aðgerðir: `openExternalUrl`, opna prófíl, `inAppPurchase`. https://docs.whop.com/developer/guides/iframe
- Sniðmát: Next.js (whop-nextjs-app-template) og React Native. Vite/Express gengur líka (Express-dæmi er í auth-skjölum). Einnig til `whop` CLI og „Websites“ (Vite, whop.site hýsing). https://docs.whop.com/developer/websites/quickstart
- **Heimildir (permissions)**: lýst í stillingum appsins, skapari samþykkir við uppsetningu, required/optional, allt að 100. Uppsetningarhlekkur `https://whop.com/apps/app_xxx/install`. https://docs.whop.com/developer/guides/permissions
- App Store: flokkar m.a. **Games** og **AI**; síur Newest/Trending/„Most Addicting“. https://docs.whop.com/whop-apps/whop-app-store

## 2. Auðkenni notanda í iframe
- Whop setur stuttlífan JWT í hausinn **`x-whop-user-token`** á hverja beiðni á sama origin og iframe-ið (`App.base_url`). Staðfest → `userId` (`user_…`). https://docs.whop.com/developer/guides/authentication
- **Varúð:** skjölin segja að `verifyUserToken` sé **ekki í núverandi `@whop/sdk`** (TS). Python-SDK hefur `verify_user_token` (athugar `aud` = app_id). Í Node þarf því að staðfesta JWT sjálf(ur) (t.d. `jose`) gegn opinberum lykli Whop – **lykill/JWKS-slóð og claims óstaðfest**, þarf að finna í SDK-kóða eða spyrja Whop.
- API þarf að vera á sama léni og framendinn (reverse proxy `/api`), annars fylgir hausinn ekki. Passar við Express sem þjónar bæði framenda og `/api`.
- Aðgangur: `users.checkAccess({id, resource_id: exp_…|biz_…|prod_…})` → `customer` / `admin` / `no_access`.
- Staðbundin þróun: `@whop-apps/dev-proxy` (`whop-proxy --command '…'` eða `--standalone`) setur hausinn á localhost. https://docs.whop.com/developer/guides/dev-proxy

## 3. Greiðslur inni í appinu
- Ferli: (1) bakendi býr til **checkout configuration** (variant/plan + `metadata`), (2) framendi kallar `iframeSdk.inAppPurchase({ planId, id })` → greiðslugluggi Whop, (3) svar `status:"ok"` + `receipt_id`, en **afgreiða eingöngu út frá webhook `payment.succeeded`**, aldrei úr vafranum. https://docs.whop.com/developer/guides/iframe , https://docs.whop.com/developer/guides/accept-payments
- Gjöld: 2,7% + $0,30 (sjá whop-mat.md). **Óstaðfest** hvort aukagjald leggst á app-kaup innan whop annars skapara.
- **Hver fær peninginn / MoR:** Checkout-stillingin er búin til af reikningi appsins (Amplify `biz_…`), svo greiðslan lendir líklega hjá Amplify og Amplify ber ábyrgð á endurgreiðslum/deilum (Whop er aðeins skattalegur MoR í „collects & remits“). **Óstaðfest** fyrir app-kaup innan annars whops. Ef skaparinn á að fá hlut: „direct charges“ á connected account með `application_fee_amount` (þá ber skaparinn gjöld/deilur) eða „transfers“ (platform = MoR). https://docs.whop.com/developer/platforms/collect-payments-for-connected-accounts
- **Tekjuskipting við skapara sem setur appið upp:** fann **enga** sjálfgefna tekjuskiptingu fyrir app-forritara í opinberum skjölum – **óstaðfest**. Hægt að útfæra sjálf með transfers/rev-share (https://docs.whop.com/affiliates/setup-rev-share).
- Webhooks: Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`), `unwrapWebhook` í `@whop/sdk/helpers`, svara <5 s annars endurtekið; þarf `webhook_receive:*` heimildir. Atburðir: `payment.succeeded`, `refund.created/updated`, `dispute.created/updated`, `membership.*`. https://docs.whop.com/developer/guides/webhooks , https://docs.whop.com/developer/guides/refunds-and-disputes
- Sandbox: sandbox.whop.com / sandbox-api.whop.com, prófkort 4242…, **en „Apps & Messaging“ virka ekki í sandbox** – app-flæðið þarf að prófa í production með ódýru prófplani. https://docs.whop.com/developer/guides/sandbox

## 4. Takmarkanir og reglur
- Bannlisti: m.a. fjárhættuspil, kryptó/NFT („non-fiat currencies and digital assets“), leikjasvindl, „lifetime access“-loforð. AI-leikir eru ekki bannaðir. https://docs.whop.com/trust-and-safety/trust-safety-overview/what-is-not-allowed-on-whop
- ⚠️ **Einingar (credits)** gætu flokkast nálægt „digital/alternative currencies“ – lýsa þeim sem „build credits“ fyrir þjónustu, ekki skiptanlegar, ekki endurseljanlegar. Óstaðfest túlkun.
- Ekki lofa „lifetime“; tilgreina gildistíma eininga (t.d. 12 mán.).
- **App Store-yfirferð/skráningarkröfur: óstaðfest** – fann ekki opinbera síðu um review.
- Telegram: Stars eingöngu í Telegram Mini App; aldrei sýna Whop-greiðslu eða hlekk þar. Whop-útgáfan sýnir aldrei Stars.

## 5. Endurnýting Telegram-kóðans (platform adapter)
Sami React/Vite-framendi + Express/tRPC + Drizzle/Neon. Nýtt lag `platform`:
- **Greining**: `?platform=whop` / slóð `/experiences/:expId` → `whop`; `window.Telegram.WebApp.initData` → `telegram`.
- **Auðkenni**: ný tafla `identities (provider, provider_user_id, account_id)`; `accounts` er sameiginlegur. Telegram: initData-HMAC (óbreytt). Whop: `x-whop-user-token`. Tenging reikninga síðar (einnota kóði úr botanum) – annars eru Whop og Telegram aðskildir reikningar.
- **Greiðslur**: `PaymentProvider`-viðmót: `createPurchase(pack)` → Telegram: invoice link (Stars); Whop: checkout configuration → `inAppPurchase`. Afgreiðsla í sömu einingabók (`credit_ledger`) með `source` og einkvæmum `external_ref`.
- **Verð (tillaga, USD)** – $0,30 fast gjald ⇒ forðast smápakka:
  | Pakki | Stars | Einingar | Whop-verð | ~gjöld (2,7%+0,30, + 1,5% erl.) |
  |---|---|---|---|---|
  | Starter | (Single 250) | 6 | $4,99 – aðeins ef nauðsyn | ~12% |
  | Creator | 600 | 18 | **$9,99** | ~7% |
  | Studio | 1750 | 60 | **$29,99** | ~5% |
  Mælt: bjóða Creator og Studio á Whop; Starter valkvætt. Óstaðfest: VSK-háttur.
- **Idempotency**: `payment_events(provider, event_id UNIQUE)` + `credit_ledger.external_ref UNIQUE` (`whop:pay_…`); allt í einni færslu (transaction).
- **Endurgreiðsla/deila**: `refund.created`/`dispute.created` → neikvæð færsla `clawback` fyrir sömu einingar; ef staða fer undir 0 → frysta smíðar þar til jafnað. Tilvísunarbónus dreginn til baka ef fyrstu kaup endurgreidd.
- **Tilvísun (6 einingar)**: virkar á Whop fyrir fyrstu kaup; Whop-hlekkur = install/experience-slóð með `?ref=` – **óstaðfest** hvort query-param lifir í gegnum iframe.

## 6. Tvö viðskiptamódel
**(a) Amplify sem Whop-app fyrir endanotendur.** Skaparar setja Amplify upp í sitt samfélag (Games/AI-flokkur); meðlimir spila leiki og kaupa einingar til að smíða. Dashboard view: skaparinn sér notkun og getur valið leiki samfélagsins. Tekjur: einingasala; hlutur til skapara (t.d. 20%) með transfers – þarf að staðfesta stuðning. Kostur: dreifing gegnum App Store. Áhætta: óþekkt umferð, MoR/endurgreiðslur á Amplify.
**(b) Amplify-smíðaðir leikir/öpp seld af sköpurum.** Skapari smíðar leik í Amplify og birtir hann sem experience í sínu whop, gatað með aðild (checkAccess `customer`). Skaparinn selur aðgang á eigin vöru (hann er seljandi); Amplify rukkar skaparann fyrir smíðar (einingar) eða tekur `application_fee_amount` gegnum connected accounts. Einfaldara regluvarðarlega; Amplify er ekki seljandi leikjanna.
Mælt: byrja á (a) með dashboard-hluta sem leggur grunn að (b).

## 7. Áfangar (sjá spec á ensku)
0. Stofna Whop-reikning + app (notandi gerir; KYC Ísland óstaðfest) · 1. Auðkenni + iframe-birting · 2. Greiðslur + webhooks · 3. Endurgreiðslur, tilvísanir · 4. Dashboard view + App Store-skráning · 5. Módel (b).

## 8. Opnar spurningar
1. Hvernig á að staðfesta `x-whop-user-token` í Node (JWKS/lykill)? 2. Hver er MoR og fær féð við `inAppPurchase` inni í whop annars skapara; er innbyggð tekjuskipting? 3. App Store review-kröfur. 4. Útborgun til Íslands. 5. Teljast einingar „digital currency“? 6. Lifir `?ref=` í iframe? 7. Vill notandinn tengja Telegram- og Whop-reikninga?
