

## Phase 15 — Amplify Visual Kit MVP

Amplify Visual Kit verður **Nordic editorial art-direction layer** ofan á Design Engine: sama theme, accent-litur og typografíska ró fylgja appinu yfir í hero-myndir, product visuals og campaign assets. Fyrsti áfanginn er metadata-first og krefst ekki nýrrar gagnagrunnstöflu; `visualKit` verður backward-compatible hluti af `appSpec` sem vistast í núverandi `project_versions.spec` JSONB.

### MVP scope

- `shared/visualKit.ts` skilgreinir örugg hlutverk, template IDs, palette constraints og default visual kit.
- `shared/appSpec.ts` bætir optional/default `visualKit` við spec contractið svo eldri versions parse-ist áfram.
- `server/design.ts` býr til visual-kit plan út frá sama `DesignPlan` og theme; LLM má síðar velja template en serverinn heldur allowlist og safe defaults.
- Workspace sýnir íslenska Visual Kit yfirsýn með sex fyrstu template directions, planned asset roles og „Koma fljótlega“ state þar til myndagerð/storage endpoint er tilbúið.
- Engin þriðja aðila gallery-mynd er notuð sem production asset. Raunveruleg generation verður næsta undiráfangi í gegnum Manus Service API og `/manus-storage/`, með credits og server-side rate limit.

### Hönnun

- **Design movement:** Nordic editorial systems design með cinematic visual direction.
- **Principles:** ein skýr myndræn áhersla, mælanlegt crop/safe-area, HTML-texti yfir myndum og samræmd palette.
- **Color philosophy:** djúpur ink-bakgrunnur, kalkhvít typography og moss/copper accents sem tengja visual assets við Amplify themes.
- **Layout:** lóðrétt art-direction rail í Workspace fremur en ópersónulegt template grid; hvert template er stutt af hlutverki, notkun og crop guidance.
- **Signature elements:** orbit-mark, editorial eyebrow labels og lifandi accent line.
- **Interaction:** notandi velur asset role og direction; Remix breytir aðeins skilgreindum variation budget.
- **Animation:** róleg opacity/translate-in, engin stöðug auto-motion; hover sýnir crop og output contract.
- **Typography:** serif display fyrir direction og sans-serif UI fyrir controls.
- **Brand essence:** „Fyrstu sjónrænu ákvarðanirnar fyrir íslenskar hugmyndir — áður en þú opnar myndvinnsluforrit.“
- **Voice:** skýr, róleg og verkleg; „Veldu hlutverkið. Amplify sér um sjónræna stefnuna.“ / „Sama app. Samræmdari myndheimur.“
- **Signature color:** Amplify moss `#9fbe5c`, notað sparlega sem action/accent.

### Project structure

- `shared/visualKit.ts`: Zod contract, template catalog og defaults.
- `shared/appSpec.ts`: backward-compatible inclusion í persisted generated spec.
- `server/design.ts`: deterministic plan → visual kit injection.
- `client/src/pages/Workspace.tsx`: Visual Kit overview and template selection preview.
- `client/src/styles.css`: existing Workspace card language; new styles should reuse existing tokens.

## Phase 15.1 — Server-side Visual Asset Generation

Visual Kit generation keyrir aðeins í protected tRPC mutation. Serverinn les current project version úr Neon, sannreynir editor access, reserve-ar 8 credits atomically, sækir tiltækt image model úr Manus `ListModels`, kallar `GenerateImage`, upload-ar niðurstöðuna í managed storage og vistar stable `/manus-storage/...` slóðina í `project_versions.spec.visualKit.assets`. Ef ImageService eða storage bregst, er credit refund-að í sér transaction og browserinn sér íslenskt villuboð.

`server/visualKit.ts` smíðar prompt úr project prompt, persisted theme palette, selected template og crop/text-safe contract. Inputið leyfir aðeins template IDs úr `shared/visualKit.ts`; notandi getur ekki sent eigin model enum eða storage path. `server/db.ts` heldur reserve/finalize/refund aðgerðum aðskildum svo external API kallinn gerist aldrei inni í langri database transaction.

## Phase 15.2 — Visual Asset Gallery

Workspace sýnir virk generated assets í gallery með allowlisted role label, selected-asset detail og tveimur crop panels fyrir desktop/mobile. Archive er protected tRPC mutation sem setur `archived: true` í persisted appSpec; storage object er ekki eytt og credits eru ekki endurgreidd. Gallery síar archived assets, en `visualKitSchema` les eldri specs backward-compatibly með `archived: false` default.


## Phase 17 — Kóðayfirferð og production hardening

**Design movement:** Nordic editorial product UI heldur áfram, en production layer verður ósýnileg öryggisstoð: skýr íslensk copy, róleg error recovery og engin debug-leki.

**Core principles:** kostnaður er atómískur og endurtekningaröruggur; serverinn treystir aldrei browser-sendi credit/spec gögnum; production bundle inniheldur ekki source-location/debug upplýsingar; notandi fær næga skýringu til að halda áfram án hrára stack traces.

**Project structure:** `drizzle/` geymir additive schema migrations; `server/db.ts` á credit- og persistence invariants; `server/_core/index.ts` á request limits/security middleware; `server/_core/static.ts` á production serving án Vite; `server/ai.ts` á safe provider parsing; `client/src/components/ErrorBoundary.tsx` á localized recovery; `client/src/index.css` á self-hosted typography og accessibility tokens.

**Delivery constraints:** migration er non-destructive og þarf að keyra í Neon áður en ný ledger-idempotency er notuð; Cloud Preview má ekki fá `X-Frame-Options` eða restrictive `frame-ancestors`; dependency warnings sem koma úr transitive Neon/Better Auth eru skráðar en ekki leystar með blindri major-upgrade.


## Phase 21 — Kóðagerð (ákvörðun notanda 2026-10-06: „færa okkur í kóðagerð“)

### Markmið
Amplify færist úr stýrðri forskrift (AppSpec + okkar renderer) yfir í **raunverulega kóðagerð** eins og Lovable/Base44: gervigreindin skrifar React + TypeScript + Tailwind skrár, við þýðum þær á þjóni og keyrum í einangruðum ramma. Eldri spec-verkefni halda áfram að virka óbreytt.

### Staðreyndir úr núverandi kerfi (staðfest 2026-10-06)
- `project_versions`: id, projectId, ownerOpenId, version, prompt, suggestion, appType, spec (jsonb notNull), createdAt; unique (projectId, version).
- `projects`: name, prompt, suggestion, currentVersion (default 1), publicSlug, publishedVersion, status.
- `credits_ledger`: amount (≠0), reason, idempotencyKey (unique per owner), projectId.
- Router: `createDraft`/`createVersion` staðfesta suggestion-token → `assertCanAffordBuild` → `enforceAiRateLimit("build:"+openId)` → `architectAppSpec` → DB-færsla. `projects.shared` (public) skilar útgefinni útgáfu; `PublishedPreview` teiknar spec.
- `ensureProjectVersion` býr sjálfkrafa til útgáfu 1 ef engin er til — verður að sleppa þessu fyrir kóðaverkefni í byggingu.
- Þjónninn sendir ekki CSP-haus (aðeins nosniff, Referrer-Policy), svo srcdoc-iframe getur haft eigin meta-CSP.
- `esbuild` ^0.25 er í devDependencies → verður að færa í dependencies því þjónninn þýðir kóða í keyrslu.
- LLM-kall: `${MANUS_API_URL}/v1/chat/completions` með `MANUS_API_KEY`.

### Líkön (úr builtin-llm-models skill, snapshot 2026-06-29; staðfesta með /v1/models)
- `claude-sonnet-4-6` ($3/$15) — sterkur í kóða; nota `max_tokens`.
- `gpt-5` ($1.25/$10) — nota `max_completion_tokens` + `reasoning.effort`.
- `gemini-3-flash-preview` ($0.5/$3) — hraður; nota `max_tokens`, ALDREI `max_completion_tokens`.
- Ekkert streaming á proxy.

### Arkitektúr
1. **Gögn:** `project_versions` fær `kind` ('spec'|'code', default 'spec'), `files` jsonb (`[{path, content}]`), `bundle` text (þýddur JS). Kóðaútgáfur geyma líka gilt lágmarks-spec (deterministic fallback) svo Workspace (entities/fyrirspurnir) virki.
   Ný tafla `project_builds`: projectId, ownerOpenId, kind ('create'|'edit'), status ('running'|'succeeded'|'failed'), stage, request, baseVersion, resultVersion, error, creditsCharged, model, createdAt/updatedAt/finishedAt.
2. **Ósamstillt bygging:** kóðagerð tekur 1–4 mín, of langt fyrir HTTP-beiðni. createDraft/edit býr til build-færslu, dregur inneign frá og skilar strax; vinnslan keyrir í bakgrunni í Node-ferlinu; client pollar `projects.buildStatus`. Bygging sem hefur staðið >10 mín telst misheppnuð og inneign er endurgreidd (instance getur endurræst við deploy).
3. **Kóðagerð (server/codegen):** LLM skilar `<file path="src/...">…</file>` blokkum (ekki JSON, til að forðast escaping-villur). Staðfesting: slóðir `^src/[A-Za-z0-9_/-]+\.(tsx|ts|css)$`, ≤30 skrár, ≤60 KB á skrá, ≤250 KB samtals, `src/App.tsx` skylda.
4. **Þýðing:** esbuild bundle á sýndar-skráakerfi (plugin; engin fs-lesning). Externals: `react`, `react/jsx-runtime`, `react-dom/client`, `lucide-react`, `@amplify/sdk` → leyst úr `window.__AMPLIFY_DEPS__`. Villur úr þýðingu fara í eina sjálfvirka lagfæringarumferð hjá LLM.
5. **Keyrsla:** `iframe sandbox="allow-scripts allow-forms"` (EKKI allow-same-origin → ógagnsær uppruni, enginn aðgangur að vafrakökum eða API). srcdoc með meta-CSP: `connect-src 'none'`. Vendor-bundle (React 19, lucide-react, SDK) og Tailwind browser-runtime eru hýst hjá okkur á `/runtime/` (engin ytri CDN, GDPR).
6. **SDK (`@amplify/sdk`):** `useRoute()`, `navigate()`, `Link`, `submit(entityId, data)`. `submit` fer með postMessage til foreldris, sem staðfestir uppruna og skema og kallar `entities.create` (forskoðun) eða nýtt rate-limited `projects.sharedSubmit` (útgefin síða).
7. **Viðmót:** Home → createDraft → forskoðun sýnir framvindu byggingar → appið keyrir í rammanum. „Breyta með prompti“ → edit-bygging. Kóðasýn sýnir skrárnar. Útgefnar kóðasíður keyra í sama einangraða ramma.
8. **Inneign:** sami kostnaður og núverandi bygging (`BUILD_COST_CREDITS`) fyrir nýja byggingu og breytingu; endurgreitt ef bygging misheppnast.

### Líkanasamanburður (2026-10-06, arkitektastofa úr verkefni 7, sama prompt)
| Líkan | Tími | Úttak (tokens) | Skrár | Þýðing | Mat |
| --- | --- | --- | --- | --- | --- |
| claude-sonnet-4-6 | 105 s | 14 374 | 10 | ok í fyrstu tilraun (48 KB) | Besta hönnun og efni; valið aðallíkan |
| gpt-5 (reasoning low) | 104 s | 14 117 | 19 | ok (39 KB) | Nothæft, síður fágað |
| gemini-3-flash-preview | 46 s | 7 519 | 10 | ok (23 KB) | Hraðast; varalíkan ef Sonnet bregst |

Staðfest í vafra: srcdoc-rammi með `sandbox="allow-scripts allow-forms"` + meta-CSP teiknar React, Tailwind browser 4.1.14 og SDK-leiðsögn (`Link` → formsíða) rétt. Runtime: vendor.js 62 KB gz, tailwind.js 69 KB gz, ekkert eval.

### Útfærsluákvarðanir byggingarflæðis (2026-10-06)
- **Hver vel heppnuð bygging býr til nýja útgáfu** (`kind='code'`, `files`, `bundle`, `css`, spec afritað úr grunnútgáfu svo entities/Workspace virki). createDraft: v1 = spec (arkitekt, sýnd strax), v2 = kóði þegar byggingu lýkur. Rollback virkar því á milli spec- og kóðaútgáfa.
- **Inneign:** fyrsta kóðabygging eftir createDraft er innifalin (createDraft dró `BUILD_COST` frá; `creditsCharged=0`). `codeBuild` (spec-verkefni → kóði) og `codeEdit` draga `BUILD_COST` frá í sömu færslu og build-röðin er búin til (ledger-lykill `codebuild:<id>`); misheppnuð bygging endurgreiðir (`codebuild-refund:<id>`) og aðeins einu sinni (uppfærsla `where status='running'`).
- **Lagfæringar („Laga villu“):** ókeypis en hámark 3 á hverja grunnútgáfu + sama AI rate limit.
- **Ein bygging í gangi á hvert verkefni** (partial unique index `project_builds_one_running`). Bygging sem hefur ekki uppfærst í 10 mín er merkt misheppnuð og endurgreidd þegar staðan er lesin.
- **Vinnsla:** í Node-ferlinu með semaphore (hámark 3 samhliða); stig: `queued` → `generating` → `compiling` → `fixing` → `saving`.
- **LLM:** `claude-sonnet-4-6` (max_tokens 32000, 240 s timeout) → varalíkan `gemini-3-flash-preview` ef kall bregst eða úttak þáttast ekki.
- **Gögn til client:** `projects.versions` skilar ekki `files`/`bundle`/`css` (of þungt); `projects.codeBundle` skilar bundle+css núverandi útgáfu; `projects.codeSource` skilar skrám; `projects.shared` skilar bundle+css en aldrei `files`.
- **Opinber form:** `projects.sharedSubmit` (public, rate limit á IP+slug) staðfestir entity og reiti gegn útgefnu spec — lagar líka form á eldri útgefnum vefsíðum sem kölluðu protected `entities.create`.

## Phase 22 — Inneignakaup með Stripe Checkout (pay-as-you-go)

**Af hverju núna:** Inneignir verða í dag aðeins til við nýskráningu (`STARTING_CREDITS`, db.ts:158). Án kaupa skilar pay-as-you-go líkanið engum tekjum. Áfanginn er óháður gervigreindarkvótanum (enn 412 þann 2026-10-07 08:03).

**Verð (úr fyrri framlegðargreiningu, stillanlegt í `shared/creditPacks.ts`):**
| Pakki | Inneignir | Verð | ≈ byggingar (6 inneignir) |
|---|---:|---:|---:|
| Grunnur | 100 | 4.900 kr. | 16 |
| Vöxtur | 500 | 14.900 kr. | 83 |
| Stofa | 1.500 | 34.900 kr. | 250 |
ISK: Stripe tekur `unit_amount` í aurum (krónur × 100) og krefst deilanleika með 100 — staðfest í test-sessioni áður en treyst er. Áskriftir (7.900 / 19.900 / 49.900 kr./mán.) koma í síðari áfanga.

**Greiðslusamningur platformsins (references/payments.md):**
- Virkja: `webdev.config` POST `integrations/stripe/enable` (tómur body) → platform býr til `STRIPE_SECRET_KEY`, `VITE_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`. Aldrei biðja notanda um þá, aldrei handbæta.
- Föst webhook-slóð `POST /api/stripe/webhook`; atburðir: payment_intent.succeeded/payment_failed, customer.subscription.created/updated/deleted, checkout.session.completed. Undirskrift staðfest með **hráum bytes** (express.raw á undan JSON-parser). Óþekktir atburðir fá 200.
- Cloud Preview: `POST integrations/stripe/webhook` `{}` tengir test-webhook við núverandi Preview; `GET config` → `stripe.sandbox_webhook_url`, `matches_current_preview`.
- Checkout Session á þjóni: `customer_email`, `client_reference_id`, `metadata.user_id`, `metadata.customer_email`, `allow_promotion_codes: true`; success/cancel URL úr raunverulegum vafra-origin; opnast í nýjum flipa + toast.
- Inneign aðeins úthlutað úr vistuðu fulfillment-ástandi (webhook), aldrei úr redirect-breytum; idempotent með vistuðum event-ID.
- Lágmarksgögn: kaupfærsla (notandi, pakki, inneignir, upphæð, checkout session ID, payment intent ID, staða, tímar) + unnin event-ID. Ekki raw payload né kortagögn.
- Kaupsaga: dagsetning, upphæð, staða, pakki; „í vinnslu“ aðskilið frá „hætt við“.
- Prófkort `4242 4242 4242 4242`. Eigandi claimar Stripe sandbox (Settings › Integrations); live-lyklar settir í Dashboard eftir birtingu + endurbirting.

**Útfærsla:**
- `shared/creditPacks.ts` — eina uppspretta pakka.
- `drizzle/schema.ts` — `credit_purchases` (unique `checkoutSessionId`, status `pending|paid|failed|expired`) og `stripe_events` (PK `eventId`).
- `server/billing.ts` — Stripe biðlari, `createCreditCheckout`, `handleStripeWebhook` (checkout.session.completed með `payment_status=paid` → ein færsla: merkja paid + ledger `+credits`, idempotencyKey `stripe:<sessionId>`).
- `server/_core/index.ts` — webhook-route með `express.raw` **á undan** `express.json`, undanþegin CSRF-origin vörninni.
- tRPC `billing.packs` (public), `billing.checkout` (protected + rate limit), `billing.purchases` (protected).
- Client: `/inneign` síða (pakkar + kaupsaga + staða eftir skil), „Kaupa inneign“ í hliðarstiku og þegar inneign dugar ekki.

**Skilauppruni (success/cancel URL).** Production samþykkir aðeins nákvæman lista: `https://amplify.is`, `https://www.amplify.is`, `https://smidur-ontgpr4b.manus.space` og valfrjálsa `APP_PUBLIC_ORIGINS` (kommuaðskilið). Viðskeytis-samsvörun (`*.manus.space`/`*.manus.computer`) er ekki notuð því hún hleypir ótengdum síðum á sömu hýsingu að. Utan production er líka leyfður localhost og Cloud Preview-hýsill á forminu `<port>-<sandbox>-<suffix>.<svæði>.manus.computer`, en aðeins ef hann er sá sami og `Origin` beiðninnar (prófunarlyklar eingöngu).

## Phase 23 — Fleiri líkön í gegnum OpenRouter og raunkostnaður á hverja smíði

**Markmið:** Lækka kostnað á smíði og fá aðgang að fleiri líkönum, án þess að missa Manus sem varaleið.

- `server/codegen/llm.ts` styður tvo OpenAI-samhæfða þjónustuaðila. Manus-líkön eru án forskeytis (`claude-sonnet-4-6`); OpenRouter-líkön eru með forskeytinu `openrouter:` (`openrouter:anthropic/claude-sonnet-5.5`).
- **Líkanakeðja:** `resolveCodegenModels()` ræður röðinni fyrir hverja smíði.
  - Sjálfgefið, þegar `OPENROUTER_API_KEY` er til: `openrouter:google/gemini-3.8-flash` → `openrouter:deepseek/deepseek-v4.1-flash` → Manus `claude-sonnet-4-6` → Manus `gemini-3-flash-preview` (hámark 4).
  - `CODEGEN_MODELS` (kommuaðskilið) yfirskrifar röðina; ógild auðkenni og OpenRouter-færslur án lykils eru hunsuð.
- **Villuflokkun:** 401/402/403 frá OpenRouter (rangur lykill, engin inneign, lokað) merkir þjónustuaðilann niðri, og keðjan sleppir öðrum OpenRouter-líkönum og fer á Manus. Manus-kvóti fer á sama hátt yfir á OpenRouter ef það er síðar í röðinni; annars birtist villan. Upplýsingar frá þjónustuaðila fara aldrei til notanda.
- **Persónuvernd:** öll OpenRouter-köll senda `provider.data_collection = "deny"`; `OPENROUTER_ZDR=true` krefst að auki zero-data-retention endapunkta. Lyklar þjónustuaðilanna fara aldrei á rangan endapunkt (prófað).
- **Raunkostnaður:** OpenRouter skilar `usage.cost` í hverju svari. `UsageMeter` safnar tokens og kostnaði yfir öll köll smíðarinnar, og worker vistar þau í `project_builds` (`llmCalls`, `promptTokens`, `completionTokens`, `costMicroUsd`, `unpricedCalls`), líka fyrir smíðar sem mistakast. Manus-köll eru talin í `unpricedCalls` því verð á hvert kall er ekki gefið upp. Migration `0013` (aðeins viðbætur).
- **Verð** (OpenRouter `/api/v1/models`, 7. okt. 2026, USD á 1M tokens inn/út): claude-sonnet-5.5 $2/$10, gemini-3.8-flash $0,75/$3,75, deepseek-v4.1-flash $0,05/$1,20, qwen3.8-flash $0,15/$0,47, mistral-large-4 $0,68/$2,09. Til samanburðar Manus claude-sonnet-4-6 $3/$15.
- **Gjöld OpenRouter:** engin álagning á líkanaverð; 5,5% gjald (lágmark $0,80) við kaup á inneign.
- **Streymi:** OpenRouter-köll nota SSE (`stream: true`). Takmörk eru 90 s þögn milli pakka og 6 mín. heildarþak (undir 10 mín. `BUILD_STALE_MS`). Keep-alive athugasemdir (`: OPENROUTER PROCESSING`) eru hunsaðar og kostnaður lesinn úr síðasta pakka. Tímarof við lestur flokkast nú sem tímarof en ekki „tómt svar“. Kall sem endar án nothæfs svars (t.d. úttak of langt) er samt talið í kostnaðarmælingu.
- **Stærðarmörk:** gæðakrafa (≤14 skrár, ~1.600 línur) og strangt mark aftast í verkbeiðni (<60 KB, hnitmiðaðar undirsíður, endurtekið efni í `src/data.ts`). Viðmið í system-prompti einu dugði ekki (Gemini 90 KB/337 s, DeepSeek skorið við 32k). Með markinu í verkbeiðni, 40k úttaksþaki fyrir OpenRouter og `provider.sort = "throughput"`: Gemini 176 s/77 KB/26,3k tokens/$0,10 og DeepSeek 109 s/63 KB/29,5k/$0,035, bæði þýdd í fyrstu tilraun með heila síðu.

### Samanburður líkana (7. okt. 2026, sama smíði: verkefni 7, arkitektastofa)

| Líkan | Niðurstaða | Tími | Úttakstokens | Kostnaður | Mat |
| --- | --- | --- | --- | --- | --- |
| Gemini 3.8 Flash (OpenRouter) | Þýddist í fyrstu tilraun, 13 skrár | 183 s | 29.673 | $0,113 | Sterkasta hönnunin: eigin SVG-teikningar, tölfræði, umsögn |
| DeepSeek V4.1 Flash (OpenRouter) | Þýddist í fyrstu tilraun, 17 skrár | 81 s | 24.549 | $0,030 | Traust og heil síða, hraðast og ódýrast |
| Claude Sonnet 5.5 (OpenRouter) | Fór yfir 32k úttaksþak | 210 s | >32.000 | ≈$0,33 | Of orðmargt fyrir núverandi þak |
| Qwen 3.8 Max (OpenRouter) | Fór yfir 6 mín. heildarþak | 364 s | — | — | Of hægt |
| Claude Sonnet 4.6 (Manus, núverandi v4) | 10 skrár, 43 KB | — | ≈14.000 | ≈$0,22 (listaverð) | Einfaldasta hönnunin |

## Phase 24 — Kostnaður og framlegð (stjórnborð)

Markmið: eigandinn sér raunkostnað gervigreindar á hverja kóðasmíð og framlegðina af inneignunum sem hún skilar.

- **Slóð og aðgangur:** `/kostnadur` (Wouter), gögn úr `admin.economics({ days: 7 | 30 | 90 })` sem notar `adminProcedure` (innskráning + `role = admin`). Hlekkur „Kostnaður og framlegð“ birtist aðeins stjórnendum í hliðarvalmynd. Eigandaaðgangurinn (notandi 1) fékk `admin` beint í Neon, því `OWNER_OPEN_ID` passar ekki við Neon Auth-auðkenni. Innskráning varðveitir hlutverkið.
- **Útreikningar (`shared/economics.ts`, hrein föll):** kostnaður = OpenRouter-uppgefinn kostnaður × (1 + 5,5% gjald); köll án uppgefins kostnaðar (Manus) eru áætluð út frá listaverði (`claude-sonnet-4-6` $3/$15, `gemini-3-flash-preview` $0,5/$3 á milljón tokens; óþekkt líkan fær dýrasta verðið) og merkt „áætlað“. Tekjur = inneignir heppnaðra smíða × virði inneignar (meðalverð greiddra kaupa án 24% vsk; annars listaverð Grunns, 39,5 kr.). Misheppnaðar smíðar eru endurgreiddar og skila engum tekjum. Smíðar frá því fyrir mælingu (`llmCalls = 0`) eru taldar en ekki með í kostnaði/tekjum.
- **Þjónn (`server/economics.ts`):** sækir allt að 5.000 smíðar á tímabilinu (með nafni verkefnis), greidd kaup (allt og á tímabilinu) og stöðu OpenRouter-lykils (`/api/v1/key`, 60 s skyndiminni, 8 s tímamörk, `null` við villu, lykillinn aldrei sendur í vafra). Gengi USD→ISK: `USD_ISK_RATE` (50–500) eða 122.
- **Viðmót:** fimm lykiltölur (tekjur, kostnaður, framlegð, smíðar, meðalkostnaður/-tími), tafla eftir líkani, nýjustu 50 smíðar með tokens/kostnaði/tekjum/framlegð, og hliðarspjöld fyrir OpenRouter-stöðu, greidd kaup og forsendur. Stripe-gjöld eru ekki dregin frá.
- **Afmörkun:** mælir kóðasmíðar (stærsti kostnaðarliðurinn). AI-tillögur, arkitekt og Visual Kit-myndir eru ekki enn mældar.
## Phase 25 — Áreiðanlegt skipulag og E2E-staðfesting kóðagerðar
Kveikja: Manus-gervigreindin (MANUS_API_URL) skilaði 412 „usage exhausted“ 7. okt. Tillagan (`ai.suggest`) stöðvaði þá notandann, en hönnunarplanið og arkitektinn féllu hljóðlaust á fyrirfram ákveðna útgáfu. Kóðasmíðin var þegar komin á OpenRouter (Phase 23).
- **`server/planningLlm.ts`:** sameiginlegt lag fyrir skipulagsköll. Keðja: `openrouter:google/gemini-3.8-flash` (ef `OPENROUTER_API_KEY`), síðan Manus `gpt-5-mini` (`MANUS_LLM_MODEL` yfirskrifar). `PLANNING_MODELS` (komma-aðskilið, `openrouter:` forskeyti) yfirskrifar keðjuna; ógild/ónothæf gildi eru hunsuð, hámark 3.
- **Staðfesting í keðjunni:** hvert kall fær `parse`. Svar sem fellur á staðfestingu (t.d. ógilt JSON) telst misheppnuð tilraun og næsta líkan er reynt, áður en gripið er til fyrirfram ákveðinnar útgáfu.
- **Tímamörk:** heildarfrestur kallanda gildir (tillaga + plan 45 s, arkitekt 55 s) og hver tilraun nema sú síðasta hefur eigið þak (tillaga 25 s, plan 12 s, arkitekt 35 s), svo hægur aðili skilji eftir tíma fyrir varaleiðina.
- **Beiðnir:** OpenRouter með `max_tokens`, `reasoning: { effort: low, exclude: true }`, `usage.include`, `provider.data_collection = deny` (valfrjálst `zdr`), JSON-hamur þegar við á. Manus-beiðnir óbreyttar (`max_completion_tokens`, `reasoning: low`).
- **Villur:** `not_configured | quota | rate_limited | timeout | provider | empty | invalid` → sömu íslensku villuboð og áður. Kvótatilkynning til eiganda aðeins þegar Manus er síðasta fallið.
- **Mæling (live, bakarí-prompt):** tillaga 9,7 s ($0,0025), hönnunarplan 4,0 s ($0,0013), arkitekt 19,6 s ($0,0098, 4 síður) ≈ $0,014 ≈ 1,7 kr á nýtt verkefni.
- **Samningur forma og gagnalíkans:** prompt lýsir select-reitum með leyfðum gildum (`"cake" = „Pöntun á afmælistertu“`). `server/codegen/contract.ts` skannar `submit("<entity>", { … })` með bókstaflegu entity og hlut: óþekkt entity, óþekktir reitir (nema spread), skyldureitir sem vantar og bókstafleg select-gildi utan valkosta (merking samþykkt). Frávik fara í sömu lagfæringarumferð og þýðingarvillur; standi þau eftir lagfæringu er næsta líkan reynt. `validateEntityRecord` varpar merkingu (NFC, hástafaóháð, bil jöfnuð) á gildi og hafnar öðru.
- **Upphafsslóð í kóðaramma:** srcdoc með `sandbox="allow-scripts allow-forms"` hefur ógagnsæjan uppruna, svo `history.replaceState` kastar. Slóðin er sett sem `globalThis.__AMPLIFY_INITIAL_ROUTE__` (JSON, `<` táknað) og runtime les hana á undan hash.
- **E2E:** sjálfvirkt Playwright-flæði í einangruðum vafra-context með tímabundnum prófnotanda (aldrei sameiginlegi sandbox-vafrinn, sem er innskráður á aðgang eigandans): prompt → tillaga → vistun → „Byggja sem kóða“ → keyrandi síða → formsending. Prófnotanda og gögnum eytt á eftir.

## Phase 26 — Val notanda á gervigreindarlíkani
Beiðni: „tengja yfir á OpenRouter og gefa notanda val um gervigreindarlíkan.“ OpenRouter var þegar tengt (Phase 23 kóðagerð, Phase 25 skipulag). Nýtt er að notandinn velur líkanið sem skrifar kóðann.
- **Katalógur (`shared/aiModels.ts`):** `auto` (Sjálfvirkt, mælt með, sjálfgefin keðja), `gemini-flash` (Gemini 3.8 Flash, hönnun), `gpt-terra` (GPT-5.6 Terra, fágað og hratt), `deepseek-flash` (DeepSeek V4.1 Flash, hraðast), `claude-sonnet` (Claude Sonnet 5.5, vandað). Viðmótið sýnir heiti, framleiðanda, lýsingu, hraða og verð. `modelRef` fer aldrei til vafrans.
- **Verðþrep:** staðlað = `BUILD_COST_CREDITS` (6), vandað = 6 + `PREMIUM_SURCHARGE_CREDITS` (6) = 12. Ástæða: Claude Sonnet 5.5 kostaði $0,322 á smíð (199 s, 14 skrár) á móti $0,03–0,12 fyrir hin, svo framlegðin helst svipuð.
- **Keðja (`server/codegen/modelChoice.ts`):** valið líkan fyrst, síðan sjálfgefna keðjan án tvítekninga (hámark 4), svo að Manus-líkan sé alltaf varaleið ef OpenRouter liggur niðri. OpenRouter-val krefst `OPENROUTER_API_KEY`; annars sýnir listinn það sem „Ekki í boði“ og þjónninn hafnar því með íslenskri villu (BAD_REQUEST) áður en nokkuð er rukkað.
- **Gjaldtaka:** `createDraft` athugar inneign fyrir fullu verði valsins áður en arkitektinn keyrir; drögin rukka 6 eins og áður og fyrsta smíðin rukkar aðeins álagið (6) ef vandað er valið. Ef inneign breyttist á milli er smíðað með `auto` í stað þess að fella vistunina. `codeBuild`/`codeEdit` rukka fullt verð valsins. Ókeypis lagfæringar nota alltaf sjálfvirku keðjuna og hunsa val.
- **Endurgreiðsla álags:** ef vandað var valið en annað líkan kláraði (varaleið) skilar `completeProjectBuild` álaginu í sömu færslu (`codebuild-tier-refund:<id>`, einkvæmt) og lækkar `creditsCharged`. Misheppnuð smíð endurgreiðir allt eins og áður. Reglan er hreint fall (`premiumSurchargeRefund`).
- **Gögn:** `project_builds.model_choice varchar(24)` (migration 0014, `auto` vistað sem null). Smíðaborðinn sýnir „… með DeepSeek V4.1 Flash“ og áætlaðan tíma líkansins.
- **Viðmót:** `useModelChoice` (localStorage `amplify.modelChoice`, samstillt milli íhluta og flipa; óaðgengilegt val fellur á `auto`) og `ModelPicker` (Radix Popover, dökkt Nordic-spjald, `aria-pressed` hnappar, Escape lokar). Staðsetning: efst í prompt-composer á forsíðu (í stað „Smiðsgreind β“), í „Byggja sem kóða“ borðanum og í prompt-ritlinum fyrir kóðabreytingar. Verð á hnöppum fylgir valinu.
- **E2E (Preview):** valgluggi, verð og minni staðfest; raunveruleg smíð með DeepSeek V4.1 Flash á 83 s. Fundið og lagað: klipptur valgluggi, `auth.identity` → `null`, og tímamark skipulagskalla sem gat horfið við ruslasöfnun.
- **Neon-token í tRPC-biðlara (`client/src/lib/neonAuth.ts`):** Neon Auth er auka-auðkenni og má aldrei tefja beiðnir. Token í skyndiminni fram að `exp` − 30 s (hámark 5 mín.), „engin lota“ í 30 s, samtímaköll sameinuð, kynslóðateljari hindrar að úrelt svar sé vistað. Bið takmörkuð eftir vísbendingu í localStorage (`amplify.neonSessionHint`: óþekkt 1,5 s, `none` 0 s, `session` 4 s); svarið klárast alltaf í bakgrunni. Neon-tenging notar `fresh: true` og Workspace ógildir eftir innskráningu/nýskráningu. Fyrsta hleðsla 6,3 s → 2,5 s, næstu 0,6 s.

## Phase 27 — Visual Kit sem framleiðir raunverulegt markaðsefni
Beiðni: „Visual Kit verður að geta framleitt efni sem hægt er að nota við raunverulega markaðssetningu.“ Áður bjó Visual Kit til stakar myndir án íslensks texta, sniða eða stærðarmarka. Nú er **Markaðsstúdíó** (`/projects/:id/markadsefni`) sem skilar birtingarhæfum auglýsingum.
- **Meginregla:** gervigreind býr aðeins til *textalausar* grunnmyndir (myndalíkön skrifa íslenska stafi illa). Allur texti, merki, CTA, litir og letur eru sett ofan á með ákveðinni (deterministic) teiknivél á þjóni, svo stafir eins og ð, þ, æ og ö eru alltaf réttir.
- **Snið (`shared/marketing.ts`, 15):** Meta 1080×1350, 1080×1080, Story/Reels 1080×1920 (örugg svæði 14% efst, 35% neðst, 6% hliðar), hlekkur 1200×628, X 1600×900, Google Display 300×250, 336×280, 300×600, 160×600, 728×90, 970×250, 320×100, 320×50 (hvert ≤150 KB), forsíðumynd 1920×1080 og fréttabréfshaus 1200×400. Textamörk fylgja miðlunum (Meta fyrirsögn ~40, Google fyrirsögn ≤30 / lýsing ≤90, efnislína ≤50).
- **Grunnmyndir (3 fjölskyldur):** portrait 4:5 (færslur, ferningur, lóðréttir borðar), tall 9:16 (Stories/Reels) og wide 16:9 (hlekkir, vefur, láréttir borðar, fréttabréf). Notandi getur hlaðið upp eigin mynd í stað gervigreindar og stillt lóðréttan fókus.
- **Myndalag (`server/imageProvider.ts`):** OpenRouter Image API fyrst — „Vönduð“ = `openai/gpt-image-2` (best tómt rými fyrir texta, ~36 s, ~$0,05), „Hraðvirk“ = `bytedance-seed/seedream-4.5` (2K, ~16 s, $0,04), `black-forest-labs/flux.2-pro` til vara — og Manus Image til vara ef OpenRouter liggur niðri. Visual Kit notar sama lag og vistar myndir varanlega (`storagePut`).
- **Teiknivél (`server/marketing/{fonts,layout,render}.ts`):** opentype.js mælir og brýtur línur (minnkar fyrirsögn áður en undirtexta er sleppt), fjórar uppsetningar (overlay, panel, editorial, statement) auk sérstakra borðauppsetninga, SVG → `@resvg/resvg-js` (`renderAsync`, stíflar ekki þjóninn) → `sharp` JPEG með stærðarþaki. Birtusýni bak við texta (95. hundraðshluti) ákveður minnsta yfirlag sem nær **≥4,5:1** birtuhlutfalli. Letur eru OFL og fylgja með (Manrope, Fraunces, Archivo) í þremur leturpörum.
- **Texti (`server/marketing/copy.ts`):** íslensk auglýsingatextagerð í gegnum `planningChat` (JSON, stafamörk klippt á orðaskilum, fyrirsagnavalkostir) og ensk, textalaus myndaleiðbeining. Allt er breytanlegt í viðmóti með teljurum.
- **Gögn og gjöld:** `marketing_campaigns` og `marketing_image_jobs` (migration 0015). Texti kostar 2 inneignir, hver gervigreindarmynd 8; forskoðun og niðurhal eru ókeypis. Gjald með advisory lock og einkvæmum idempotency-lykli (`marketing-image:<id>`), sjálfvirk endurgreiðsla ef myndagerð mistekst eða úreldist (líka við endurræsingu þjóns). Breytingar nota `expectedRevision` (bjartsýn læsing).
- **Niðurhal (`server/marketing/http.ts`):** zip með möppu á miðil, öllum völdum sniðum, `texti.txt` (allur auglýsingatexti) og `LESTU-MIG.txt`; einnig stakt JPG. Upphleðsla mynda og merkis (PNG/JPEG/WebP, stærðarmörk, merki ≥120 px) krefst innskráningar, `X-Amplify-Upload` hauss og trausts uppruna. Hraðatakmarkanir á texta, myndum, forskoðun, upphleðslu og útflutningi.
- **Upprunavörn (`server/_core/origin.ts`):** sameiginleg fyrir tRPC-breytingar, upphleðslu og Stripe-skilaslóðir. Production treystir aðeins nákvæmum uppruna (`amplify.is`, `www.amplify.is`, `smidur-ontgpr4b.manus.space`, `APP_PUBLIC_ORIGINS`) eða eigin Host — ekki lengur `*.manus.space`/`*.manus.computer` viðskeytum, sem hefðu treyst ótengdum síðum á sömu hýsingu. Þróun leyfir líka localhost og Cloud Preview.
- **Viðmót:** fjögur skref (Skilaboð → Texti → Myndir og vörumerki → Snið og niðurhal), herferðalisti, nákvæmar forskoðanir með stærð og birtuhlutfalli, hlekkur úr vinnusvæðinu.

**E2E-niðurstaða (Preview):** heilt flæði staðfest með raunverulegri gervigreind og Neon-bókhaldi (texti 10 s, gpt-image-2 69 s, 5 snið, zip og stakt JPG, 72 → 62 inneignir). Í kjölfarið bættust við: `balanceLines` í útlitsvélinni (minnsta línubreidd sem heldur línufjölda, eins og CSS `text-wrap: balance`) og `logoTone`/`resolveLogoScrim` í teiknivélinni, sem velur dökkan eða ljósan skugga bak við upphlaðið merki þar til grafískt birtuhlutfall nær 3:1.

## Phase 28 — Innsýn (verkefnagreining)
- **Villa:** „Innsýn“ í hliðarvalmynd vinnusvæðis var hnappur án aðgerðar. Allir hlutir hliðarvalmyndarinnar leiða nú á síður; Home skrunar að `#templates`/`#verkefni` þegar komið er með hash.
- **Gögn:** `project_daily_views (projectId, day, views)` með FK og cascade (migration 0016) — aðeins dagleg talning, engar IP-tölur, vafrakökur eða gestaauðkenni vistuð. Innsendingar, smíðar, inneignir, útgáfur, markaðsefni og virkni eru lesin úr núverandi töflum.
- **Talning (`server/insights.ts`):** `projects.sharedView` (opinbert, slug staðfest) kallar `recordPublicView`; minnisvörn takmarkar gest/síðu (30 mín.), síðu (1.200/klst.) og heild (3.000/mín.); villur gleypast svo birt síða virki alltaf. Viðmótið kallar einu sinni á vafralotu (sessionStorage).
- **Skýrsla:** `insights.project` (protectedProcedure + `requireProjectAccess` viewer) skilar tímabilinu og fyrra tímabili; hrein föll í `shared/insights.ts` (UTC-dagalyklar, umbreyting, breyting, samantekt færslna eftir reitaskilgreiningu, íslensk atburðaheiti með prófi sem tryggir að hvert `eventType` þjónsins sé þýtt).
- **Viðmót (`client/src/pages/Insights.tsx`):** sama ritstjórnarlega útlit og Kostnaður (`econ-*` + `insights-*`), SVG-súlurit heimsókna og innsendinga, tímabilsval, aðgengilegar töflur og farsímaútgáfa.

## Phase 29 — Inneignaskortur og áfylling stjórnenda
- **Tvær ólíkar inneignir.** Amplify-inneign er staða á aðgangi notanda í `credits_ledger` (keypt í Stripe, upphafsinneign eða áfylling stjórnanda). OpenRouter-inneign er rekstrarkostnaður Amplify hjá gervigreindarþjónustunni og sést aðeins á /kostnadur. Notandi getur ekki verið stöðvaður af OpenRouter-inneign án þess að fá sérstaka villu (AI_QUOTA_MESSAGE).
- **Merking.** `server/creditShortfall.ts` býr til `TRPCError(PRECONDITION_FAILED)` með `cause: CreditShortfall(cost)`; `errorFormatter` í `server/_core/trpc.ts` bætir `data.creditShortfall = { cost, canGrant }` við, þar sem `canGrant` er aðeins satt fyrir stjórnendur. Allar varpanir á `InsufficientCreditsError` (createDraft, createVersion, rebuild, codeBuild, codeEdit, Visual Kit, markaðsefni) nota þetta.
- **Áfylling.** `admin.creditAccounts` og `admin.grantCredits({ targetOpenId, amount 1–10.000, requestId uuid })` eru `adminProcedure`; færsla með `idempotencyKey = admin-grant:<uuid>` og `reason = "admin_grant"`, notandi verður að vera til. Viðmót: `client/src/components/admin/AdminCredits.tsx` neðst á /kostnadur (`#inneignir`).

## Phase 30 — Kóðasmiðja í anda Lovable (kóði fyrst)
- **Ein lýsing → smiðja.** Forsíðan kallar `projects.start({ prompt, idempotencyKey, modelChoice })` í stað `ai.suggest`/`createDraft`. Þjónninn býr til verkefni, spec-útgáfu 1 og keyrandi `create`-smíð í einni færslu (Amplify-inneign dregin frá einu sinni) og vísar strax á `/projects/:id/smidja`. Sami lykill tvisvar skilar sama verkefni án gjalds, líka þótt fyrsta smíðin hafi klárað inneignina (endurspilun er athuguð á undan inneigna- og hraðatakmörkun). Smell meðan innskráning hleðst er geymt og keyrt um leið og hún er staðfest.
- **Lifandi framvinda.** `project_builds.progress` (JSON, migration 0017) geymir `{ phase: planning|writing|compiling|fixing, plan, files, fixFiles, brief, attempt }`. Worker skipuleggur fyrst (heiti, hugmynd, spec), streymir svo kóða frá OpenRouter/Manus (`onText`) og `server/codegen/progress.ts` les skráarheiti og stærðir úr straumnum, hreinsar og vistar með inngjöf (hjartsláttur). `projects.buildHistory` skilar tímaröð smíða (beiðni, plan, skrár, niðurstaða, líkan, inneignir) og fellir/endurgreiðir smíð sem hætti að senda hjartslátt (10 mín.), svo smiðjan bíður aldrei endalaust.
- **Smiðjan (`client/src/pages/Builder.tsx`).** Tveggja dálka vinnusvæði: vinstra megin `BuilderChat` (samtal, framvinduþrep Skipulag → Kóði → Þýðing → Tilbúið, skrár sem verða til, villur með endurtekningu, tillögur og innsláttarreitur sem kallar `projects.codeEdit`), hægra megin Forskoðun/Kóði. `BuilderPreview` notar óbreyttan sandkassa `CodeFrame` (allow-scripts allow-forms, engin same-origin), tækjastærðir, slóð, endurhleðslu og ókeypis „Laga villu“ (`mode: "fix"`). Form í appinu vista í gegnum `entities.create` + `toEntityData`. Útgáfuval, „Gera þessa virka“ (rollback), Birta/Taka úr birtingu og tenglar í vinnusvæði, markaðsefni og innsýn. Farsími: flipar Samtal/Forskoðun/Kóði. Könnun á 1,5 s aðeins meðan smíð keyrir.
- **Kóðaritill.** `CodeWorkbench` (skráatré, ný/eydd/endurheimt skrá, breytingatalning, vistun) og `CodeEditor` (gegnsætt textasvæði yfir lituðum `<pre>`, línunúmer, samstillt skrun, Tab-inndráttur). `shared/codeHighlight.ts` skilar aðeins textatókum sem React birtir sem textahnúta — ekkert `dangerouslySetInnerHTML`. Ritillinn helst lifandi milli flipa (óvistaðar breytingar tapast ekki), `beforeunload` og staðfesting við brottför/útgáfuskipti. Áhorfendur sjá ekki kóðann; eigandi/ritstjóri (`projects.byId.accessRole`).
- **Handvirk vistun.** `projects.codeSave({ projectId, baseVersion, files: allar skrár, summary })` staðfestir slóðir (`src/…/*.tsx|ts|css`, `src/App.tsx` skylda, ≤30 skrár, ≤60 KB), þýðir á þjóni með esbuild og samningsathugun og vistar sem ný kóðaútgáfa + `manual`-smíð án gjalds (12/mín. á notanda). Þýðingarvilla vistar ekkert. Úrelt `baseVersion` eða keyrandi smíð → CONFLICT. Smíðaræsing, handvirk vistun og rollback deila sömu læsingu á verkefni (`projectCodeLockKey`), og rollback er hafnað meðan smíð keyrir. `manual`-smíðar eru utan framlegðar-, innsýnar- og lagfæringartalningar.
- **Eldri leiðir halda sér.** Vinnusvæði, forskoðun, markaðsefni, innsýn og uppbyggði renderer eru óbreytt; aðalhnappar vísa nú í smiðjuna („Opna smiðju“, „Opna í smiðju“) og hún er í hliðarvalmynd vinnusvæðis. Eldri verkefni án kóða fá „Smíða kóða“ í smiðjunni.

## Phase 31 — Hönnunarskill tengd Visual Kit (beiðni: „visual kit þarf að vera tengt við verkefnið … skills fyrir hönnun … þeim þarf að fylgja visual kits“)

- **Rannsókn.** Opnu hönnunar-skillin á netinu eru textaleiðbeiningar án myndefnis: DESIGN.md frá Google Labs (Apache-2.0, alpha — YAML-tákn + markdown-kaflar; notað af Stitch, Claude Code, Cursor), awesome-design-md (MIT, 73 DESIGN.md-skrár dregnar af vörumerkjasíðum — aðeins innblástur, ekki afrita vörumerki), UI/UX Pro Max (MIT; stílar, pallettur, leturpör, reglur eftir atvinnugrein) og Anthropic frontend-design (forðast almenn letur, djörf stefna, hreyfing). 21st.dev Magic og Magic Patterns eru lokaðar AI-UI þjónustur með íhlutasöfnum. **Ekkert þeirra fylgir Visual Kit (listræn stefna myndefnis)** — það er sérstaða Amplify: *skill = DESIGN.md hönnunarkerfi + Visual Kit*.
- **Skill-safnið (`shared/designSkills.ts`).** 8 skill: Norræn ritstjórn, Hraun og ljós, Hlýtt handverk, Svissneskt grid, Mjúk ró, Plakat, Skýr vara, Leikandi samfélag. Hvert hefur tákn (bakgrunnur, yfirborð, texti, daufur texti, áhersla + texti á áherslu, rammi — öll ≥ WCAG AA, prófað), leturpar, form (hvöss/mjúk/rúnuð), hástafi í fyrirsögnum, leiðbeiningar (yfirlit, uppsetning, íhlutir, hreyfing, gera/forðast), Visual Kit (stefna, efni, lýsing, forðast) og 4 myndauppskriftir (hetjumynd 16:9, stemningsmynd 16:9, nærmynd 4:5, samfélagsmiðlar 1:1) með crop/text-safe reglum. `pickDesignSkill` velur sjálfkrafa út frá íslenskri lýsingu.
- **Hönnun er hluti af útgáfunni.** `spec.design = { skillId, chosenBy: auto|user|import, custom? }`; `applyDesignToSpec` samstillir líka renderer-þema og `visualKit.direction/palette`, svo eldri forskoðun, myndgerð og markaðsefni fylgja sama skilli. Visual Kit eignir fá `usage` og `aspect`.
- **Letur í keyrsluumhverfinu.** 15 OFL-leturfjölskyldur (17 woff2-skrár, latin-subset með þ ð æ ö á é í ó ú ý — staðfest með fontTools) raktar í `client/runtime-fonts/` (með leyfisskrá); `scripts/build-runtime.mjs` afritar þær í `client/public/runtime/fonts/` (git-hunsað) svo þær fylgja Docker-byggingunni; próf tryggir að hver skrá sem `shared/runtimeFonts.ts` vísar í sé rakin. Sandkassaramminn fær innlínu `@font-face` frá eigin uppruna (CSP óbreytt: `font-src` origin/data); `/runtime/fonts` sendir `Access-Control-Allow-Origin: *` (aðeins þar) því sandkassinn hefur null-uppruna. Ytri letur (Google Fonts o.fl.) eru áfram bönnuð í kóðanum.
- **Kóðagerð.** Create/edit/fix prompt fá HÖNNUNARSKILL-blokk (tákn, letur með þyngdum, form, íhlutir, hreyfing, gera/forðast) og VISUAL KIT MYNDIR (nákvæmar `/manus-storage/` slóðir, notkun, alt, text-safe). Innflutt DESIGN.md prósi er hreinsaður og settur í `<design-md>` sem leiðbeiningar eingöngu.
- **Byrjunarsmíð með skilli og hetjumynd.** `projects.start({ …, designSkillId?, withVisual? })`: skill er valið af notanda eða sjálfkrafa; ef `withVisual` er hetjumynd (8 inneignir, tekin á þjóni) búin til eftir skipulag og áður en kóðinn er skrifaður (hámark 200 s, endurgreitt ef mistekst, smíðin heldur áfram). Framvindan sýnir `design` og `visual` (waiting/generating/done/skipped/failed) í samtalinu.
- **Hönnun-flipi í smiðjunni (`DesignPanel`).** Núverandi skill með lifandi sýnishorni (raunveruleg letur), skipta um skill (ókeypis, `projects.designSet`, hafnað meðan smíð keyrir), „Endurhanna appið í þessum stíl“ (venjuleg samtalsbreyting sem heldur efni/síðum/gögnum), Visual Kit uppskriftir skillsins (`visualAssets.generate({ recipeId })`), myndasafn verkefnisins með „Setja inn í appið“ (samtalsbreyting með nákvæmri slóð og staðsetningu), tengill í Markaðsefni, DESIGN.md útflutningur (með `x-amplify-visual-kit` viðbót) og innflutningur (`projects.designImport`: YAML með alias-takmörkum og stærðarmörkum, aðeins hex-litir, leturvörpun á letursafnið með athugasemdum, WCAG-leiðrétting). Ritillinn helst opinn (falinn) svo óvistaðar kóðabreytingar tapast ekki.
- **Forsíða.** Skrifarinn sýnir skill-flögur (Sjálfvirkt + 8) og „Hetjumynd úr Visual Kit í sama stíl +8 inneignir“; heildarverð uppfærist og ný idempotency-lykill verður til þegar valið breytist.
- **Myndir í sandkassanum.** `/manus-storage/<key>` svarar með 307 á undirritaða CDN-slóð sem `img-src <origin>` í sandkassanum lokar á (CSP gildir líka um tilvísanir). Því umritar `buildCodeFrameDocument` aðeins `/manus-storage/visual-kit/` í bundle/CSS yfir í `/api/media/visual-kit/` (`server/mediaProxy.ts`): eingöngu Visual Kit lyklar eftir ströngu mynstri, undirrituð slóð í skyndiminni 20 mín., aðeins `image/*` frá uppruna, `Cache-Control: immutable`, `Cross-Origin-Resource-Policy: cross-origin`. Kóði, útflutningur og spec halda kanónísku `/manus-storage/` slóðunum; CSP sandkassans er óbreytt.
- **Öryggi og gjöld myndgerðar (eftir óháða yfirferð).** `visualAssets.generate` krefst `requestId` (uuid, einn á hvern smell); gjald og endurgreiðsla eru bundin `requestKey` (`req:<uuid>` / `build:<id>`) með einstökum ledger-lyklum, svo endurspilun rukkar aldrei tvisvar og endurgreiðsla gerist einu sinni og aldrei án gjalds. Myndgerð hefur tímamörk á þjóni (`withVisualTimeout`), stöðugt auðkenni (`visualAssetIdFor`) og `src` er aðeins samþykkt sem `/manus-storage/`-slóð (`safeStorageSrc`, líka í skema). `persistVisualAsset` og `completeProjectBuild` taka sömu verkefnislæsingu og lok smíðar sameina Visual Kit eignir sem bættust við á meðan, svo mynd tapast aldrei.

## Phase 32 — Fínvinnsla í anda Apple (beiðni: „Claude skill … sem byggir á hönnun Apple“)
- **Heimild:** umtalaða skillið er `apple-design` eftir Emil Kowalski (https://github.com/emilkowalski/skills, MIT, ~44 þús. stjörnur). Það er unnið úr WWDC-fyrirlestrum Apple og fjallar um *hegðun og fínvinnslu* (viðbragð, truflanlegar hreyfingar, gormar, rúmfræðilegt samræmi, efni/gegnsæi, leturbil eftir stærð, endurgjöf, aðgengi), ekki litapallettu, og því fylgir ekkert Visual Kit. Önnur „Apple HIG“-skill eru fyrir SwiftUI/native og henta ekki vefkóðagerð.
- **Ákvörðun 1 — þverlægt lag:** `shared/craft.ts` þýðir og aðlagar reglurnar að keyrsluumhverfi Amplify (React + Tailwind v4, engir aukapakkar, ekkert net): `active:scale-[0.97]` 100ms, aðeins transform/opacity, ease-out inn og sama leið út, valmyndir vaxa frá hnappi, leturbil/línubil eftir stærð, `font-optical-sizing:auto`, gegnsæ efri stika (`backdrop-blur`) án gegnsæis ofan á gegnsæi, fjórar tegundir endurgjafar, `aria-current`, `motion-reduce:`, `prefers-reduced-transparency`, `prefers-contrast`, 3:1 rammar formreita, 44px snertifletir. `CRAFT_RULES` er hluti af `CODEGEN_SYSTEM_PROMPT` og gildir því um smíð, breytingar og lagfæringar í öllum skillum; litir, letur og karakter skillsins ráða ef reglur stangast á.
- **Ákvörðun 2 — níunda skillið „Tært gler“ (`clear-glass`):** ljós hlutlaus grunnur (#f4f4f6/#ffffff), næstum svartur texti, einn blár áherslulitur (#0a63d1, 5,65:1), rúnuð form, Inter fyrir fyrirsagnir og meginmál, kyrrlát fjaðurlík hreyfing og eigið Visual Kit (stúdíóvörumyndir á mjúkum bakgrunni; bannað: merki, Apple-vörur eða eftirlíkingar, læsilegur skjátexti). Sett á undan „Skýr vara“ svo „Apple“ vinni jafntefli við „app“ í sjálfvirku vali.
- **Letur:** SF Pro má ekki hýsa utan Apple-palla. Í staðinn er Inter (OFL 1.1, breytilegt `wght` 100–900 + `opsz` 14–32, íslenskir stafir staðfestir) sjálfhýst í `client/runtime-fonts/inter-var.woff2` með almennu `system-ui, sans-serif` varaletri; `OFL.txt` og `LICENSE-Inter.txt` fylgja.
- **Ákvörðun 3 — „Rýna og fínpússa“:** Fínvinnslu-kort í Hönnun-flipanum sýnir sex atriði, heimild og hnapp sem sendir *fasta* breytingabeiðni (`polishRequest()`, ekkert notendaskilgreint heiti) í gegnum venjulega `projects.codeEdit`. Verð og líkan ákvarðast því á þjóni (venjulegt breytingagjald) og ný útgáfa verður til eins og við aðrar breytingar.
- **Leyfi og vörumerki:** `THIRD_PARTY_NOTICES.md` geymir allan MIT-textann (Copyright (c) 2026 Emil Kowalski), DESIGN.md-sniðið og leturleyfin. Apple er aðeins nefnt lýsandi („í anda hönnunarreglna Apple“); engin merki, letur eða myndefni Apple eru notuð eða hýst.
- **Eigið viðmót:** hnappar Amplify fá sama þrýstiviðbragð (`:active` scale .97, aðeins þegar `prefers-reduced-motion: no-preference`) og sýnilegan `focus-visible` ramma.

## Phase 33 — Kvikmyndahamur: kvikmyndalegir vefir (beiðni: „getum við gert cinematic vefsíður“)
- **Markmið:** Amplify á að geta smíðað vefi sem segja sögu eins og stuttmynd — senur sem festast og breytast við skrun, hægar myndavélahreyfingar, textabirting, letterbox, filmukorn og tímakóði — í lifandi kóðasmiðjunni, ekki sem sniðmát. Áhrifin verða að virka í sandkassanum (ekkert net, engir aukapakkar), virða „minni hreyfingu“ og halda texta aðgengilegum.
- **Ákvörðun 1 — eigið hreyfisafn `@amplify/motion`:** í stað GSAP/Framer Motion (leyfi, stærð, ytri net) er safnið skrifað sérstaklega fyrir keyrsluumhverfið (`client/src/runtime/motion.tsx`, hrein stærðfræði í `shared/motionMath.ts`). Það fer í vendor-pakkann og þýðandinn varpar `@amplify/motion` á hann eins og `@amplify/sdk`. Ein sameiginleg rAF-lykkja sem keyrir aðeins meðan verkefni eru skráð og síða skrunast; öll áhrif nota transform/opacity eða CSS-breytu (`--progress`), og hver íhlutur hefur `prefers-reduced-motion`-útgáfu (kyrr mynd, texti strax, senur í rólegum skrefum). Íhlutir: `Reveal`, `RevealText`, `KenBurns`, `Parallax`, `ScrollScene`, `HorizontalScroll`, `Letterbox`, `FilmGrain`, `Vignette`, `CountUp`, `Marquee`, `ScrollProgress`, `Timecode` og krókarnir `useReducedMotion`, `useInView`, `useScrollProgress`, `useScrollEffect` + `clamp/mix/range`. `MOTION_EXPORTS` er einn sannleikur fyrir keyrslu, prompt og próf. `RUNTIME_VERSION` bætir útgáfufyrirspurn við `/runtime/*.js` svo eldri skyndiminni haldi ekki gömlum vendor-pakka.
- **Ákvörðun 2 — kvikmyndareglur í kóðagerð:** `shared/cinematic.ts` geymir `CINEMATIC_RULES` (byggingu í senum: opnunarsena → 2–3 festar senur → lárétt röð → tölur → lokasena; ein ríkjandi hreyfing á senu, yfirlag undir texta, farsímaútgáfa, aðgengi). Reglurnar fara aðeins í prompt þegar skillið er kvikmyndalegt, lýsingin biður um það (`wantsCinematic`) eða notandinn velur „Gera kvikmyndalegt“ — annars eru venjulegir vefir óbreyttir.
- **Ákvörðun 3 — tíunda skillið „Kvikmyndasaga“ (`cinema-story`) og merkið `cinematic`:** nær svartur grunnur, hlýtt tungsten-gull sem eina áherslan (AA-skerpa prófuð), Cormorant / Archivo / IBM Plex Mono úr sjálfhýsta letursafninu, hvöss form, kaflamerki í mono. Visual Kit uppskriftir eru senur úr einni töku (Upphafssena, Sena 2, Nærmynd (insert), Samfélagsmiðlar). „Hraunbjarmi“ fær líka `cinematic`. Sjálfvirkt val fyrir kvikmynd/ferðaþjónustu/upplifun/hátíðir; innflutt DESIGN.md með kvikmyndalegu grunnskilli heldur merkinu.
- **Ákvörðun 4 — kvikmyndapakki úr Visual Kit:** skrifarinn býður „Engar myndir / Hetjumynd / Kvikmyndapakki (3 senur, +24)“ sem `radiogroup`. `projects.start` tekur `visualPack` (eldra `withVisual` virkar áfram); þjónninn reiknar verð og athugar inneign fyrir smíð + allar myndir. Worker býr til hero/atmosphere/detail í röð áður en kóði er skrifaður, hver mynd gjaldfærð sér og idempotent (lyklar `build:<id>`, `build:<id>:atmosphere`, `build:<id>:detail`; fyrsti lykillinn óbreyttur frá Phase 31), misheppnaðar myndir endurgreiddar og smíðin heldur áfram. `sequenceLine` lætur myndlíkanið halda sama heimi, litvinnslu og linsu milli taka. Framvinda (`progress.visual.count/srcs`) er hreinsuð á þjóni (hámark 3, aðeins eigin geymsluslóðir) og samtalið sýnir senuræmu í rauntíma.
- **Ákvörðun 5 — Hönnun-flipinn:** Kvikmyndahamur-kort sýnir sex atriði, stöðu senanna þriggja í Visual Kit („Búa til“ fyrir þær sem vantar, venjulegt myndverð) og hnapp „Gera kvikmyndalegt“ / „Endurbyggja senurnar“ sem sendir *fasta* beiðni (`cinematicRequest()`, merkt `[Kvikmyndahamur]`) í gegnum venjulega `projects.codeEdit` — verð og líkan á þjóni, ný útgáfa, efni/síður/gögn haldast.
- **Öryggi:** engin ný ytri slóð í sandkassanum (myndir fara um eigin `/api/media/` proxy), engin HTML-innspýting, prop-gildi í hreyfisafninu eru klemmd (`clamp`) og fókuspunktar Ken Burns leitaðir með `hasOwnProperty` (ekki prototype-lyklar).
- **Óháð yfirferð og lagfæringar:** (1) *munaðarlaus myndgjöld* — ef ferlið deyr milli gjaldfærslu og vistunar endurgreiðir `refundOrphanedVisualCharges` (`server/visualRecovery.ts`, keyrt á 5 mín. fresti á hverju tilviki) gjöld eldri en 15 mín. (innan 7 daga) sem hafa hvorki endurgreiðslu né eign með stöðugu auðkenni í *neinni* útgáfu verkefnisins; endurgreiðslan notar venjulega idempotency-lykilinn, svo samtímis keyrslur endurgreiða aldrei tvisvar. (2) *Raunveruleg tímamörk myndgerðar* — `withVisualDeadline` sendir `AbortSignal` í OpenRouter, Manus og geymslu, næsti veitandi er ekki reyndur eftir tímamörk og endurgreiðsla bíður eftir að kallið hafi sest (harðt bakstopp ef veitandi hunsar merkið). (3) rAF-lykkjan aftengir skrun/resize-hlustara þegar síðasti áskrifandi fer og er óvirk í kyrrstöðu; skrunkrókar, `ScrollProgress` og `Timecode` virða minni hreyfingu (rólegir 25 % skref, engin stika). (4) Myndavalið er fullt `radiogroup` (örvar, Home/End, roving tabindex); senuhnappar læstir meðan smíð keyrir.

## Phase 34 — Endurgera vef úr slóð (beiðni: „get ég slegið inn url líkt og haf-afl.is og beðið amplify um að endurgera síðuna fyrir mig?“)
- **Markmið:** notandi slær inn slóð að núverandi vef (t.d. `haf-afl.is`). Amplify les opinbera vefinn ókeypis, sýnir hvað fannst (síður, orð, tengiliðir, form, myndir, litir) og endurgerir hann síðan sem raunverulegt React-app í smiðjunni — með *sama* texta, síðum, tengiliðum og myndum, en nýju og nútímalegu útliti úr hönnunarskilli. Ekkert efni er búið til og upprunalegi vefurinn breytist ekki.
- **Ákvörðun 1 — tvö þrep, skoðun ókeypis:** `siteImport.inspect({url, attest:true})` (protectedProcedure) les vefinn og vistar skyndimynd í nýrri töflu `site_imports` (eigandi, slóð, host, JSON-skyndimynd, fjöldi síðna/mynda; FK með `onDelete: cascade`). Notandinn sér samantekt og ýtir svo á „Endurgera vef“ sem kallar `projects.start` með `importId` (eigandi athugaður með `getOwnedSiteImport`, gildir í 24 klst.). Verð er venjuleg smíð — innflutningur og afritun mynda kosta ekkert og smíðin er endurgreidd ef hún mistekst.
- **Ákvörðun 2 — örugg sókn (`server/siteImport/net.ts`):** aðeins http/https á sjálfgefnum portum, engin auðkenni í slóð; allar DNS-niðurstöður verða að vera opinberar unicast-tölur (IPv4, IPv6, IPv4-varpaðar, CGNAT, link-local, metadata 169.254.169.254 o.fl. bannaðar) og tengingin er fest við yfirfarna tölu (vörn gegn DNS-rebinding); hver tilvísun (mest 4) er athuguð aftur; stærðarmörk eru framfylgt meðan streymt er og tímamörk eru á hverri beiðni og allri skoðuninni (45 s). Auðkennandi `AmplifyBot/1.0` notandaumboð.
- **Ákvörðun 3 — virða eigandann:** `robots.txt` lesið samkvæmt RFC 9309 (sértækasta regla gildir, `Crawl-delay` virt, 5xx = banna allt); bannaðar síður eru sleppt og skráðar í athugasemdir. Notandi verður að staðfesta að hann eigi vefinn eða hafi heimild til að nota efnið (framfylgt á þjóni með `attest: z.literal(true)`). Hraðatakmörk: 6 skoðanir á mínútu, 40 á dag, ein í einu á notanda, 3 samtímis alls.
- **Ákvörðun 4 — greining (`extract.ts`, `crawl.ts`):** `node-html-parser` (MIT). Forsíða + allt að 5 undirsíður úr valmynd/tenglum á sama léni (innskráning, körfur, skjöl, bloggfærslur sleppt). Falinn texti (`hidden`, `display:none`, `aria-hidden`, sr-only), skriftur og stílar eru fjarlægð. Dregið út: fyrirsagnir/efnisgreinar/listar í röð, valmynd, haus/fótur (sameiginlegur fótur geymdur einu sinni), form með reitum, netföng, símanúmer, heimilisföng, samfélagsmiðlar, merki/ljósmyndir/samstarfsmerki, vörumerkjalitir (og ríkjandi litur merkisins með sharp) og letur. Stafasett (windows-1252/ISO-8859-1) afkóðuð rétt fyrir eldri íslenska vefi.
- **Ákvörðun 5 — myndir afritaðar, aldrei tengt beint (`images.ts`):** valið er merki, ljósmyndir dreift á síður og allt að tvö samstarfsmerki (mest 8). Hver mynd er sótt með sömu öruggu sókn, SVG hafnað, `limitInputPixels`, endurkóðuð í WebP (lýsigögn/EXIF/GPS fjarlægð, hámark 1920 px) og vistuð sem `visual-kit/import-<hash>.webp`. Þær verða Visual Kit eignir (`importedFrom`, `importedKind`, hlutverk hero/product/brand) og birtast í appinu um eigin `/api/media/` proxy. Afritun keyrir samhliða skipulagi; einstakar villur stöðva ekki smíðina.
- **Ákvörðun 6 — kóðagerð:** worker setur `source`-línu í lifandi framvindu (vefur, síður, myndir afritaðar) og kóðagerðin fær blokkina `<upprunalegur-vefur>` með öllu efni síðnanna (mest 3.200 stafir á síðu, 16.000 alls), tengiliðum, valmynd og myndum. Textinn er skýrt merktur sem *gögn, ekki fyrirmæli* (vörn gegn prompt-innspýtingu) og reglur kveða á um að nota hann orðrétt, halda sömu síðum og leiðum og gera formin virk. Endursmíð erfir `sourceImportId`.
- **Ákvörðun 7 — viðmót:** forsíðan fær flipana „Ný hugmynd / Endurgera vef“ (`tablist` með örvalyklum). `RebuildComposer` sýnir slóðarreit, heimildarstaðfestingu, skönnunarstöðu og samantekt (litir, síður, orð, myndir, tengiliðir, form, athugasemdir), skillval og val um að nota myndir af vefnum. Ef slóð er slegin inn í hugmyndareitinn býðst „Endurgera vef“. `/?endurgera=haf-afl.is` opnar haminn beint og slóðin geymist yfir innskráningu. Í samtali smiðjunnar sýnir `SourceRow` upprunalega vefinn og smámyndir afritaðra mynda.
- **Lagalegt:** aðeins opinberar síður, robots.txt virt, staðfesting á heimild krafist og efni notandans sjálfs er endurnýtt — Amplify býr ekki til nýtt efni í nafni annarra.
- **Ákvörðun 8 — eftir yfirferð:** (a) slóðir af vefnum eru aðeins afkóðaðar ef niðurstaðan er hrein slóð (`decodePath` + `PLAIN_PATH`), annars haldast þær %-kóðaðar; `quote()` er beitt á *öll* gildi í gagnablokkinni (slóðir, vefslóðir, netföng, símanúmer, letur, litir) og fletur út stýristafi/línubrot, svo `</upprunalegur-vefur>` eða fölsk fyrirmælalína kemst aldrei inn. (b) Myndaafritun fær `AbortController`: ef skipulag bregst eða smíð er stöðvuð er hætt og beðið eftir uppgjöri í `finally`, og merkið berst í hverja `safeFetch`. (c) Wix afhendir óbreyttar upprunamyndir mjög hægt (600 kB > 40 s), svo `preferredImageUrls` biður fyrst um `/v1/fit/w_1920,h_1920,q_90/` útgáfu á sama hýsli og notar upprunann sem varaleið (haf-afl.is: 6/7 afritaðar í stað 4/7). Alt-texti sem er bara skráarheiti víkur fyrir íslenskri lýsingu.
- **Sannprófun:** raunveruleg E2E á Preview gegn haf-afl.is (19/20; eina frávikið var tímasetning mælingar á smámyndum — endurmæld: allar hlaðast): skoðun 37,6 s ókeypis → 4 síður, 1.013 orð, 7 myndir + merki, netfang, form → „Endurgera vef“ → smiðja með lifandi framvindu → kóðaútgáfa 2 með orðréttri fyrirsögn „VIRKJUM ORKU HAFSINS.“, netfangi, heimilisfangi í Vestmannaeyjum og 5 síðna valmynd; myndir um `/api/media/`, engin bein tenging; 6 inneignir dregnar einu sinni. 475 einingapróf.

## Phase 35 — Deila úr Visual Kit á samfélagsmiðla (Postiz)

**Markmið.** Hver notandi getur sent myndir úr Visual Kit og tilbúnar herferðir úr markaðsstúdíóinu beint á sína eigin samfélagsmiðla (Instagram, Facebook, LinkedIn, X, Threads, Bluesky, Mastodon, Telegram) — birta strax, tímasetja eða vista sem drög — án þess að Amplify hýsi eða reki tímasetningarþjónustu sjálft.

**Ákvörðun: Postiz sem ytri þjónusta, ekki innbyggður kóði.** [Postiz](https://github.com/gitroomhq/postiz-app) er AGPL-3.0. Við afritum engan Postiz-kóða inn í Amplify og keyrum hann ekki sem hluta af okkar þjónustu; Amplify talar eingöngu við opinbera Postiz Public API (`https://api.postiz.com/public/v1`) sem biðlari. Þannig gildir AGPL ekki um Amplify-kóðann, og hver notandi á sitt Postiz-svæði, sínar rásir og sína áskrift. Sjálfhýst Postiz er stutt síðar með því að stilla eigin API-slóð (`POSTIZ_API_URL`).

**Tvær tengileiðir.**
- *API-lykill (virkt núna):* notandi límir lykil úr Postiz (Stillingar → Public API). Þjónninn staðfestir hann með `GET /me`/`/integrations` áður en hann er vistaður; ógildur lykill er aldrei geymdur.
- *OAuth 2.0 (tilbúið, óvirkt þar til forrit er skráð hjá Postiz):* `/api/social/postiz/start` → Postiz → `/api/social/postiz/callback`. Virkjast þegar `POSTIZ_CLIENT_ID`/`POSTIZ_CLIENT_SECRET` eru sett; viðmótið sýnir hnappinn aðeins þá.

**Gögn (migrations 0019 + 0020, keyrðar á Neon).** `social_connections` (einn Postiz-reikningur á notanda, `authMethod` = `api_key|oauth`, innsiglaður tóki), `social_oauth_states` (einnota state, aðeins SHA-256 hash geymt, 10 mín. líftími), `social_media` (skyndiminni upphlaðinna mynda eftir efnisfingrafari + rás, svo sama mynd fer ekki tvisvar upp) og `social_shares` (hver deiling, idempotency-lykill einstakur á notanda, staða, Postiz-auðkenni, tímasetning).

**Þjónusta (`server/social/`).**
- `crypto.ts` — AES-256-GCM, lykill leiddur með HKDF-SHA256 úr leyndarmáli þjónsins; notandaauðkenni er AAD svo innsiglaður tóki eins notanda opnast ekki fyrir annan.
- `postiz.ts` — biðlari með tímamörkum, villukóðun í íslensk skilaboð, aldrei skráning á svörum eða tókum Postiz.
- `media.ts` — undirbýr mynd fyrir hvern miðil (Instagram 4:5–1.91:1 skurður, JPEG ≤ 950 KB, langhlið ≤ 2048 px, án lýsigagna).
- `service.ts` — tenging, rásalisti (60 s skyndiminni), deiling með idempotency (`claimShare` í færslu), staða, afturköllun drög/tímasettra, hraðatakmörk á notanda (deiling 6/10 mín., API-lykill 5/10 mín., OAuth 10/10 mín. o.fl.), textamörk hverrar rásar (Postiz-skýrð hámörk notuð þegar til). Aðgangur: aðeins eigandi/ritstjóri verkefnis má deila; aðeins myndir verkefnisins sjálfs (geymslulykill staðfestur, `loadStoredImage` með bætamörkum).
- `http.ts` — OAuth-ræsing krefst trausts uppruna (lokuð CSRF-vörn), state-kaka `HttpOnly; Secure; SameSite=Lax` á `/api/social/postiz`, callback aðeins á sama trausta hýsli, `redirect_uri` sent í báðum skrefum, örugg heimkoma (`safeReturnPath`) með `?postiz=tengt|villa`.
- `router.ts` — `social.status/channels/connectApiKey/addChannel/share/refresh/cancel/disconnect`, allt `protectedProcedure`.

**Viðmót.** `SocialShareDialog` (íslenska): tengiskref, val rása með táknum og stafateljara á rás, Instagram færsla/saga, „Birta núna / Tímasetja / Vista sem drög“, nýlegar færslur með stöðu og afturköllun. „Deila á miðla“ á hverri Visual Kit mynd (Hönnun-flipi smiðjunnar) og á hverri herferð (Snið og niðurhal). `usePostizReturnNotice` sýnir tilkynningu og hreinsar `?postiz=` úr slóðinni. Deiling kostar engar Amplify-inneignir.

**Þverlægar lagfæringar sem fylgdu.**
- `server/_core/zodMessages.ts` + tRPC `errorFormatter`: notendur fá stutt íslensk villuboð í stað hrás Zod-JSON (lagar eldra atriði úr kóðarýni).
- `client/src/components/ui/dialog.tsx`: Radix skilar fókus aðeins á `DialogTrigger`; allir gluggar Amplify opnast úr venjulegum hnöppum, svo fókus féll á `BODY`. Nú man `DialogContent` hvaða element opnaði gluggann og skilar fókus þangað (gildir fyrir alla 4 gluggana).
- `project.social_shared` audit-tegund með íslenskri merkingu í Innsýn.

**Sannprófun.** `server/social.test.ts` (28) + `server/reviewFixes35.test.ts` (5): textamörk, slóðir, innsiglun/AAD, Postiz-biðlari með gervi-fetch, myndvinnsla, idempotent deiliflæði, OAuth redirect_uri/hýsill/CSRF, leynd svara, íslensk Zod-skilaboð. Óháð öryggisyfirferð; allar staðfestar ábendingar lagaðar. Playwright E2E á Preview 18/18: Deila-hnappur á mynd og herferð, íslenskur gluggi, falinn lykilreitur, raunverulegt kall á Postiz með ógildum lykli → íslensk villa og engin tenging vistuð, Escape lokar og fókus snýr aftur á hnappinn, `?postiz=villa` tilkynning og hreinsuð slóð, farsímagluggi innan skjás, inneignir óbreyttar. Raunveruleg birting á miðil krefst Postiz-aðgangs notanda og er prófuð með gervi-Postiz í einingaprófum.

## Phase 36 — Útflutningur og Netlify undir eigin léni

**Markmið.** Notandi getur tekið núverandi þýdda kóðaútgáfu úr Amplify og annaðhvort sótt hana sem sjálfstætt ZIP eða sett hana beint út á sinn Netlify-aðgang. Form á útflutta vefnum halda áfram að virka með opinberu REST-endpointi Amplify, en Netlify-token og önnur leynd gögn fara aldrei í vafrann.

**Útfærslumynstur.** `server/exportStatic.ts` byggir sjálfstæða möppu með `index.html`, runtime (`runtime/vendor.js` og `runtime/tailwind.js`), sjálfhýstum leturgerðum og afrituðum Visual Kit-myndum. Myndir eru sóttar úr `/manus-storage/visual-kit/`, stærðar- og MIME-athugaðar, nefndar á öruggan hátt og slóðir í bundle/CSS endurskrifaðar yfir í `assets/`. Útflutta HTML-skráin hefur íslenskt tungumál, CSP sem leyfir aðeins eigin skrár og Amplify-origin fyrir formköll, `__AMPLIFY_EXPORT_SUBMIT_URL__` og slóð-escape fyrir inline JavaScript/CSS. `client/src/runtime/vendor.tsx` notar `fetch` í standalone-útflutningi en heldur `postMessage`-samskiptum inni í sandkassanum.

**Form og aðgangur.** `server/exportRoutes.ts` skráir `GET /api/export/:projectId` fyrir innskráðan eiganda/ritstjóra, með 6 útflutningum á mínútu, no-store svörum og íslenskum villum. `POST /api/public/submit` og OPTIONS preflight eru opinber fyrir útflutta vefi, en nota sama Zod-skema, sömu birta-app leit, formstaðfestingu og tvíþætt hraðatakmarkakerfi og birt app. Þannig eru gögn send inn á rétta birtu útgáfu en ekki á verkefni sem er bara auðkennt með ID.

**Netlify.** `server/deploy/netlify.ts` er takmarkaður API-client með föstu `https://api.netlify.com/api/v1` uppruni, `redirect: "error"`, tímamörkum, svarstærðarmörkum, Zod-svörum og öruggum íslenskum villuboðum. `server/deploy/store.ts` geymir aðeins AES-256-GCM-innsiglaðan token í `deploy_connections`, bundinn við notanda sem AAD; `site_deployments` geymir site ID, stöðu, URL, útgáfu og custom domain en ekki token. `server/deploy/service.ts` staðfestir token fyrst með `/user`, býr til Netlify-site við fyrstu útsetningu, endurnýtir skráð site við síðari útsetningar, og setur út ZIP-ið. Connect/deploy/domain eru hraðatakmörkuð á notanda; ógildur token merkir tenginguna invalid.

**Eigin lén.** Notandi slær inn ASCII/punycode-lén án slóða. Þjónninn staðfestir að notandinn hafi ritstjóraaðgang að verkefninu áður en lén er tengt, sendir lénið til Netlify og sýnir CNAME-markmið (`<site>.netlify.app`) ásamt leiðbeiningu um A/ALIAS fyrir rótarlén. Stöðuleit krefst að minnsta kosti viewer-aðgangs.

**Viðmót og hönnun.** `ExportPanel` er nýtt „Útflutningur“-flip í `Builder`, með ZIP-korti, Netlify-tengingarskrefum, falnum token-reit, útsetningu, stöðusókn, aftengingu og lénstengingu. Farsímaflipinn sýnir sama flæði. Allur notendatexti er á íslensku, hnappar hafa stöður/fókus og villur birtast með `role="alert"`.

**Gögn og uppfærsla.** Migration `0021_smiling_dark_phoenix.sql` bætir við `deploy_connections` og `site_deployments` með foreign keys, cascade-eyðingu, unique-indexum og owner-indexi. Runtime-version hækkar í 34 svo nýr vendor-kóði komist framhjá eldri cache.

**Sönnun.** `server/exportStatic.test.ts` sannprófar ZIP-byggingu, relative asset-slóðir, inline-script/style escaping, runtime injection, CSP og submit URL. Playwright E2E á Preview staðfestir 14/14: útflutningsflip, ZIP með `index.html`/runtime/fonts, standalone submit URL, verkefnisheiti og relative letur, ekkert Amplify-origin í bundle, örugg villa við ógildan Netlify-token, farsímaflæði og engar síðuvillur. Endurútsetning og aðgangsvörn voru yfirfarin og lagfærð áður en Phase 36 var lokað.

## Phase 37 — GitHub Sync eins og Vercel

**Markmið.** Notandi getur tengt eigin GitHub-reikning við Amplify, valið repository og branch, push-að núverandi kóðaútgáfu með íslensku commit-message og sótt GitHub-breytingar eftir diff-skoðun. GitHub-repo notandans verður source-of-truth fyrir sync-flæðið en Amplify heldur áfram að geyma verkefnisstöðu, Visual Kit, credits og deployment metadata í Neon.

**Mikilvæg afmörkun.** Þetta er notendatengd GitHub-tenging inni í Amplify, ekki breyting á Managed by Manus canonical repository-inu. Núverandi Manus-managed repo og Webdev checkpoint-flæði haldast óbreytt. GitHub App/OAuth-tenging verður eigandabundin og token fer aldrei í browser, client bundle, ZIP eða logs.

**Design movement.** „Git-native Nordic workspace“: dökkur graphite-grunnur, ískaldir blágráir surfaces og einn rafgulur commit-accent sem merkir nýja útgáfu. Panelinn á að líkjast stjórnstöð fyrir útgáfur frekar en hefðbundnu settings-formi.

**Kjarni hönnunar.** (1) sýnileg heimild og branch-staða, (2) diff fyrst, action síðan, (3) rólegar states fyrir synced/changes/conflict, (4) íslensk og nákvæm microcopy. Layout er tvískipt: efst tenging og repo-status, síðan branch/commit rail og neðst stærri diff/action-svæði. Signature elements eru commit-pip, branch-chip og þunnur „sync line“ milli Amplify og GitHub. Hreyfingar eru stuttar og gagnlegar: status-pip pulse-ar aðeins meðan API-kall stendur yfir, diff opnast með 160ms opacity/translate og conflict fær enga skraut-hreyfingu.

**Brand voice.** Hnitmiðuð íslenska: „Kóðinn þinn, undir þinni stjórn.“ og „Skoðaðu breytingarnar áður en þær fara í repo.“ CTA-ar eru „Tengja GitHub“, „Velja repository“, „Skoða diff“, „Push-a útgáfu“ og „Sækja breytingar“.

**Runtime.** `server/github/client.ts` notar native `fetch` með föstu `https://api.github.com` origin, User-Agent, timeout, response-size limit, tree/blob API og íslenskum safe errors. Sameiginlegt `server/_core/tokenSeal.ts` notar AES-256-GCM með user-openId sem AAD og les einnig eldri Phase 35 ciphertext svo Netlify/Postiz tengingar rofni ekki. `server/github/service.ts` sér um owner-scoped rate limits, GitHub user/repository/branch lestur, safe path normalization, tree/blob diff, atomic commit creation, compile/typecheck í pull og SHA-conflict detection. `server/github/http.ts` sér um sama-site OAuth start/callback með einnota hash-uðu state, atomic claim, host-bound callback og safe return path.

**Gögn.** Nýjar töflur: `github_connections` (einn virkur access token per notanda), `github_oauth_states` (einnota state hash og expiry), `github_project_links` (project ↔ repository/branch, síðasta SHA og sync mode) og `github_sync_events` (push/pull/conflict saga). Foreign keys, cascade-eyðing, owner/project indexar og unique constraints vernda tenant-isolation.

**API/UI.** Protected tRPC queries/mutations sýna connection status, repository list, branches, project link, diff summary og sync history. Builder fær nýjan „GitHub“ tab við hlið „Útflutningur“ með tengingu, repo/branch selector, diff preview, commit-message reit, Push/Pull actions, disabled/busy states, `role="alert"` villum og conflict state. Allt UI er á íslensku og krefst editor-aðgangs fyrir write, viewer-aðgangs fyrir read; status er líka bundinn við project viewer-aðgang svo metadata leki ekki milli verkefna.

**Sync contract.** Push notar source files úr `project_versions.files`, leyfir aðeins öruggar relative paths, notar GitHub Contents/git refs API með explicit branch og idempotent commit message, og skráir commit SHA. Pull les tree/blob-efni, sýnir diff gegn núverandi Amplify source og skrifar ekkert í verkefnið fyrr en notandi samþykkir; samþykkt pull verður ný manual code version eftir compile/typecheck og stale-base athugun. Ósamræmi í branch SHA gefur conflict state, ekki silent overwrite.

**Secrets og release.** Production þarf GitHub OAuth App `GITHUB_CLIENT_ID` og `GITHUB_CLIENT_SECRET` í protected Secrets; þau eru ekki til staðar í núverandi project-config og verða beðin um í öruggu input-card áður en GitHub virkjast. Þar til þau eru stillt sýnir UI „GitHub-tenging er ekki stillt“ og hefur ekki sync-aðgerð virka. Webhook signing secret er ekki notað í þessari útgáfu. Phase 37.1 connection/repository/first-push foundation og Phase 37.2 pull diff/apply eru nú útfærð; Phase 37.3 bætir webhook previews og sjálfvirkt GitHub → Netlify flæði.

**Sönnunarmarkmið.** Nú staðfest með 7 unit-prófum í `server/github/client.test.ts`: path traversal, repo validation, size/duplicate limits, OAuth config/authorize/code exchange, fast GitHub origin og safe provider errors, auk token seal/AAD og Phase 35 legacy ciphertext. `pnpm check`, `pnpm test` (529/529), `pnpm build` og `git diff --check` standast. Eftir OAuth secrets þarf markviss E2E fyrir callback-state, connected panel, diff-before-pull, SHA-conflict, authorization boundaries og bundle/log secret-leak checks; webhook/preview er vísvitandi eftir Phase 37.3.

## Phase 38 — Framlegðarvél v2 og AI usage ledger
**Markmið.** Framlegðarsíðan skal svara spurningunni „hvað kostaði þetta í raun og hvað fengum við fyrir það?“ með öllu AI-notkunartímabilinu, ekki aðeins síðasta kóðagerðarlíkani hverrar smíðar. Nettótekjur eru metnar út frá raunverulegri inneignanotkun í ledger, án vsk og með áætluðum Stripe-gjöldum; ómældur eða áætlaður kostnaður er sýndur sér í stað þess að lýkjast sem núll.

**Ákvörðun 1 — atviksstærð fyrir öll AI köll.** Ný tafla `ai_usage_events` geymir eina færslu á hvert mælt köll: eigandi, verkefni, valfrjálst `projectBuildId`, flokkur (`suggestion`, `design_plan`, `architect`, `codegen`, `visual`, `marketing_copy`), provider, líkan, prompt/completion tákn, provider-kostnað í micro-USD, merki um áætlun, tímalengd og tímasetningu. Taflan geymir engin prompt eða svar, hefur cascade-FK á notanda/verkefni/smíð og indexa fyrir tímabil, verkefni, build og eiganda. Migration `0023_jazzy_steve_rogers.sql` er keyrð á Neon.

**Ákvörðun 2 — mæling sett inn á raunverulegum köllum.** Smiðsgreind, hönnunaráætlun og App Architect senda usage-event í `planningChat` í gegnum fail-soft callback. Kóðagerð nýtir `UsageMeter.events` sem skráir hvern þíð með réttu líkani og provider, þar með talin eyðin sem greidd er þrátt fyrir tóm svar. Visual Kit myndir í byrjunarsmíð og handvirkri myndagerð skrá provider/model/cost. Auglýsingatexti er skráður með eiganda og verkefni. Accounting-villa má aldrei stöðva smíð eða myndagerð; hún er logguð en endurgreiðslu- og vistunarflæði halda áfram.

**Ákvörðun 3 — mixed-provider reikningur.** Eldri heildarfjöldi á build (`costMicroUsd`, `llmCalls`, `unpricedCalls`) er enn fallback fyrir gögn fyrir usage-ledger. Nýjar smíðir með events eru reiknaðar per köll: OpenRouter hefur raunverulegan provider-reported kostnað, Manus LLM er áætlað úr listaverði eftir líkani, og Visual Kit Manus-mynd hefur skýra stillanlega listaverðsáætlun (`MANUS_IMAGE_ESTIMATED_COST_USD`, sjálfgefið $0,13). Blandað OpenRouter + Manus build fær því réttan kostnað í stað áætlunar um hlutfall kalla.

**Ákvörðun 4 — provider- og greiðslugjöld aðskilin.** OpenRouter-gjaldið er skráð sem áætluð úthlutun á 5,5% kaupgjaldi (með lágmarki $0,80 hjá OpenRouter), ekki sem markup á hvert API-kall. Heimild: [OpenRouter FAQ](https://openrouter.ai/docs/faq) staðfestir 5,5% Stripe kaupgjald, 5% crypto og engan markup á provider-usage. Stripe er áætlað með `STRIPE_FEE_RATE` (sjálfgefið 1,5%) og `STRIPE_FIXED_FEE_ISK` (sjálfgefið 10 kr.) á brúttó kaupfjárhæð; gildin eru hægt að yfirskrifa með ENV. Nettóvirði einnar inneignar er meðalverð greiddra kaupa án vsk og eftir þessi áætluðu Stripe-gjöld.

**Ákvörðun 5 — tekjur úr raunverulegri inneignanotkun.** Economics les `creditsLedger` á tímabilinu og reiknar gjaldfærðar inneignir, endurgreiðslur (idempotency-key/reason með refund/endurgreiðslu) og nettóneyslu. Þannig teljast build, Visual Kit, markaðstexti, markaðsmyndir og önnur greidd AI-verk saman, en misheppnuð verk fá endurgreiðslu og skila engri nettótekjum. Framlegð = nettótekjur af notkun mínus allur mældur/áætlaður AI-kostnaður, ekki lengur bara kostnaður síðasta líkans hverrar smíðar.

**Ákvörðun 6 — skýr notendaviðmót.** Economics síðan sýnir nettótekjur af notkun, heildar AI-kostnað, framlegð eftir áætluðum gjöldum, notaðar/endurgreiddar inneignir og meðalkostnað á mælda smíð. Ný tafla „AI-notkun eftir tegund“ sundurliðar Smiðsgreind, hönnunaráætlun, App-arkitekt, kóðagerð, Visual Kit og markaðstexta, ásamt provider-sundi OpenRouter/Manus og merkjum Mælt/Áætlað/Ómælt. Forsendur sýna gengi, virði fyrir og eftir Stripe, vsk, OpenRouter kaupgjald og Manus myndákostnaðar-ENV. Ómæld köll birtast í viðvarandi merkingu í stað þess að gleymast.

**Takmörk.** Gögn fyrir `ai_usage_events` byrja að safnast frá Phase 38; gömul builds nota eldra aggregate-fallback og eru merkt þannig. Manus-álagning er ekki þekkt og listaverðsáætlanir eru lágmark, sýndar sem áætlanir. Stripe-gjöld eru áætluð úr ENV/venjulegri gjaldskrá þar til raunverulegur Stripe balance/transfer fee feed er tengdur. Raunveruleg production validation eftir deployment á að staðfesta að nýr report hleðst og að AI events birtist á tímabilinu eftir næstu smíð.

## Phase 39 — Opinber sölusíða og innskráð Amplify Studio
**Markmið.** `amplify.is` verður einföld, SEO-væn sölusíða fyrir Amplify Studio: við byggjum vefi, Visual Kit myndir og markaðsefni fyrir íslensk fyrirtæki með núverandi Amplify-bakenda. Sjálft vinnusvæðið hylst fyrir almenning og er aðgengilegt á `/stofa` með Manus-innskráningu þar til SaaS-beta er tilbúin.
**Afmörkun.** Þetta er ekki ný multi-tenant SaaS-lag enn. Engin organizations-lag, engin viðskiptavina-portal og engin ný greiðsluflæði eru í þessari útgáfu. Markmiðið er að skilja opinbera markaðsskilaboð frá innri framleiðsluvél án þess að fjarlægja núverandi Builder, Economics, GitHub, Netlify eða Visual Kit.
**Útfærslumynstur.** Ný statísk síða í `client/public/landing/index.html` og `client/public/landing/landing.css` hefur raunverulegt HTML, íslenska title/description, canonical, Open Graph/Twitter metadata, aðgengilega uppbyggingu og eigin OG-mynd. Production `serveStatic` og Vite dev-server bera hana á `/` og `/beta` áður en SPA-fallback nær henni; gamalt `/?endurgera=...` flæði heldur áfram að falla í SPA og er sent á `/stofa?endurgera=...`.
**Design movement.** „Nordic studio storefront“: svartur grunnur, mjúk mosa-græn og rafgul accent, stórt Fraunces-letur, blanda af editorial texta og stjórnborðslíkjandi vörukortum. Signature elements eru „studio board“ með stöðum (Vefur, Myndir, Miðlar, Lén), þunnar neon-línur og róleg hreyfing sem gefur tilfinningu fyrir framleiðsluvél án þess að sýna innri kóðann.
**Sýnishorn.** Landing-síðan sýnir þrjú verkefni úr vinnu stofunnar: `opnum.xyz` sem kosningavefur með tvítyngu efni og opinberum heimildum, `novus.is` sem rekjanlega réttarheimildaleit með MCP-aðgangi og `vidskiptastofan.is` sem þjónustuvefur fyrir skrifstofuaðstoð litra fyrirtækja. Kortin eru einföld, svört og tengd beint út með `noopener noreferrer`.
**Brand voice.** Skýr íslensk þjónustufyrirvari: „Vefurinn þinn og markaðsefnið — byggð á dögum.“ og „Amplify er framleiðsluvélin; við notum hana fyrir þig.“ CTA-ar eru „Sækja um beta-aðgang“, „Sjá hvernig þetta virkar“ og „Opna stofuna“.
**Aðgengi og öryggi.** `/` og `/beta` eru algjörlega opinber og innihalda engin inneignar-, kóða-, leynda- eða admin-gögn. `/stofa` sýnir innskráningarhlið fyrir óinnskráða notendur og heldur öllum núverandi protected tRPC/vörnum óbreyttum. Allir innri hlekkir á `/` eru færðir á `/stofa`; NotFound sendir notanda á `/stofa` í stað þess að fella hann í opinberu landing-greinina.
**Sönnunarmarkmið.** `pnpm check`, öll próf, `pnpm build`, `git diff --check`, leyndarlykjaleit, route-manifest samræmi við App routes, dev-response fyrir `/` og `/stofa`, production smoke fyrir `/`, `/beta`, `/stofa` og `/?endurgera=haf-afl.is`. Raw HTML á `/` skal innihalda H1, description, canonical og meginmarkaðstextann án JavaScript-keyrslu.

## Phase 40 — Ný kvikmyndaleg landing úr Amplify-export

**Markmið.** Notandinn endurhannaði opinberu Amplify forsíðuna inni í Amplify og sendi ZIP-útgáfuna til að setja í notkun. Nýja síðan á að skipta út fyrri statísku landing á `amplify.is/` og `/beta`, en halda `/stofa` sem óbreyttu innskráðu Builder-vinnusvæði.

**Útfærsla.** ZIP-innihaldið er sett sem nýtt `client/public/landing/index.html`, en runtime-, font- og myndaskrár þess eru pakkaðar undir `client/public/landing/v2/` og allar relative slóðir eru endurritaðar þangað. Þannig nýtir nýja hönnunin export-útgáfuna án árekstra við Amplify app runtime eða Vite `assets/`. Í HTML er bætt íslensku SEO-, OG/Twitter- og canonical-metadata, fölu H1/noscript fallback, og preload á hero mynd. Client-side route-guard passar að `/stofa` fái alltaf fullan reload inn í raunverulega Studio-appið í stað þess að export-appið taki yfir slóðina innan síðu.

**Öryggi og gagnafloð.** Nýja forsíðan heldur forminnsendingum á `https://amplify.is/api/public/submit`; engir provider-, OAuth-, Netlify- eða OpenRouter leyndarlyklar eru í HTML eða asset-skrám. CSS/JS/font/myndir eru self-contained og berast af sama origin.

**Sönnun.** `pnpm check`, 544/544 Vitest próf, `pnpm build`, `git diff --check`, dev asset checks fyrir runtime, hero, font og `/stofa` (öll 200), auk cache-busted full-page screenshot sem sýnir nýju kvikmyndalegu hönnunina.

## Phase 41 — Marktungumál og markhópur (beiðni: „getum við gert út á fleiri markaði … á öðrum tungumálum?“)

**Markmið.** Notandi getur valið tungumál og markað fyrir nýtt verkefni áður en smiðja hefst. Útgáfan skal skrifa gestasnúinn texta á valið tungumál og nota markaðarvenjur sem henta völdum markhóp, en Amplify-viðmótið sjálft heldur áfram að vera íslenskt. Íslenska og Ísland eru sjálfgefin gildi.

**Stuðningur í fyrstu útgáfu.** Tungumál: `is-IS` (Íslenska), `en-US` (Enska/BNA), `da-DK` (Danska), `nb-NO` (Norska), `sv-SE` (Sænska) og `de-DE` (Þýska). Markaðir: `iceland`, `nordics`, `europe`, `north-america` og `global`. `inferMarketFromLocale` stillir markhópinn sjálfkrafa eftir tungumáli nema notandinn hafi valið annan markhóp.

**Útfærslumynstur.** `shared/locales.ts` er eini sannleikurinn fyrir stuðningssett, sjálfgefin gildi, merkingar og leiðbeiningarstrenginn sem fer í AI-prompta. `projects` fær `locale varchar(16)` og `market varchar(32)` (migration `0024_thin_cargill.sql`, keyrð á Neon). `projects.start` staðfestir gildin með Zod; `createStartedProject` vistar þau í verkefninu og stimplar þau inn í `spec.designSystem.locale`, `spec.designSystem.market` og `spec.visualKit.locale` svo eldri gögn parse-a áfram með íslenskum sjálfgefnum gildum.

**Flæði í gegnum smíðina.** Builder-skrifarinn á forsíðu og endurgerðar-flæðið fá `TargetMarketControls` (tungumál + markaður). Worker les `project.locale/market` örugglega með fallback, sendir target inn í Smiðsgreind, hönnunaráætlun, App Architect og kóðagerð. `buildCreatePrompt` og `buildEditPrompt` hefjast á `MARKTUNGUMÁL OG MARKAÐUR` blokkinni; App Architect skrifar verkefnisheiti, síður, form, netfang/síma-staðgengla og allan gestasnúinn texta fyrir markaðinn; Visual Kit stefnan nefnir valið tungumál; alt-texta-regla kóðagerðar vísar í marktungumálið í stað fastrar íslensku. Kóða-auðkenni, slóðir, entity-id og select-gildi halda áfram að vera ASCII-örugg.

**Sönnun.** `server/locales.test.ts` læsir stuðningssett og hafnanir, sjálfgeföld gögn og fallback, target-flæði í `planDesign`/`injectDesignPlan`, Visual Kit stefnu og create-prompt ásamt alt-texta-reglu. Full staðfesting eftir lokabreytingar: `pnpm check`, 552/552 Vitest próf (40 test files) og `pnpm build`.

**Dropdown-fínpússun (beiðni: „laga layout á drop down menu … snyrtilegri og í stíl“).** Native `<select>`-gluggar má ekki stíla í dökku þemað, svo `TargetSelect` er sérhönnuð listbox-komponent: dökkur trigger með mono kóða-merki (`is-IS`, `iceland`) og snúnings-chevron, valmynd rendert í portal (ekki klippt af `overflow:hidden` composer), flip upp við skjábrún, blur/skygging og lime-active hover í sama stíl og composer/sidebar. Fullt lyklabordsaðgengi: listbox/option roles, `aria-activedescendant`, örvar, Home/End, Enter/Space, Escape og Tab-lokun, click-outside lokun, active option skrollast í sýn. Markhópur-auto-follow hegðunin er óbreytt. Sjónrænt staðfest með tímabildum statískum harness (eytt eftir screenshot).

**Líkanaviðbót (beiðni: „better kimi 3 og gpt 5.2“).** `MODEL_CHOICES` fékk tvö premium-líkon til viðbótar Claude Sonnet 5.5: `openrouter:openai/gpt-5.2` ($1.75/$14 per 1M tóken, 400k samhengi) og `openrouter:moonshotai/kimi-k3` ($0.80/$13.50, 1M samhengi). Bæði eru í premium-þrepi með sömu endurgreiðslureglu við fallback. Verðmæling byggir á beinni OpenRouter `/models` skrá; raunkostnaður les úr `usage.cost` í svarinu eins og áður, svo engin verðtafla þarf uppfærslu. Kveikja á valið krefst aðeins `OPENROUTER_API_KEY` — ekkert kóðabreytt flæði.

## Phase 42 — Leikur/3D í smíðapípunni (Áfangi A: 3D upplifanir og litlir leikir)

Markmið: notandi getur beðið um 3D leik/upplifun („búðu til 3D leik“, „platformer“, „arkadía“) og fengið spilæanlegan leik í smíðjunni — sömu ramma, sömu inneign, sami preview/export.

**Ákvarðanir:**
- **Greining, ekki nýtt verkefnategundar-flæði:** `wantsGame()` í shared/games.ts (orðalistamynstur með orðamörkum; „leikskóli/leikstjóri“ slá ekki út) + `designPlan.game` flagg sem fylgir spec (`designSystem.game`). Engin schema-migration; engin composer-breyting í þessum áfanga (prompt-hugmynd í PROMPT_IDEAS sýnir möguleikann).
- **`@amplify/game` runtime-eining** (handskrifuð, í vendor.js): `useGameLoop` (rAF, dt ≤ 50ms, pásu þegar falinn), `useKeys` (live Set af keydown-kóðum, preventDefault á örvum/Space), `usePointer`, `sfx` (WebAudio-oscillatorhljóð án asset-skráa; virkar eftir fyrsta inntak) og `useBestScore` (minni; engin varanleg geymsla í opaque-origin ramma).
- **`three` pakki:** esbuild boundlar `three/build/three.module.js` per-leik úr node_modules (sama mynstur og lucide-react) — vendor.js haldist létturn fyrir venjulega vefi. Prompt krefur nefndan innflutning (named imports) fyrir tree-shaking.
- **Leikja-prompt:** `codegenSystemPrompt(game)` bætir LEIKJA-VIÐBÓT við keyrslusamninginn; create-prompt fær leikjagerð (stöðuvél menu/playing/over, HUD, lyklabord+snerti, endurræsing) í stað síðu-kröfu; gagnalíkan/submit er slökkt á í leikjum; stærðarleiðbeining ~2.500 línur / 20 skrár (harðmörk 30 skrár/250 KB óbreytt). Edit-prompt fær sömu reglur þegar verkefnið er leikur.
- **RUNTIME_VERSION bump** (nýtt vendor-export) og contract/próf: compile-próf sem þýðir lítinn three-leik; wantsGame-mynsturpróf; designPlan.game próf.
- Verð/inneign óbreytt í Áfanga A (standard smíð); GLB-módel og hljóð-assets koma í Áfanga B.

## Phase 43 — Tölvuleikjavélin (Áfangi B): stigatöflur, tegundir, composer-togg

Markmið: Amplify-leikir eru „fullbúin vél“ — varanleg stigatöfla, tegundarvísar leiðbeiningar og sýnilegur Leikur/3D-hamur í composer.

**Ákvarðanir:**
- **Stigatafla án nýs bakenda:** leikjaspec fær alltaf `leikstig`-fyrirlag (leikmaður: text, stig: number) ef ekkert gagnalíkan er til. Nýtt `list(entityId)` í `@amplify/sdk` (postMessage `amplify:list` → CodeFrame → tRPC `entities.publicList` → Neon, 25 nýjustu, aðeins skilgreindir reitir). Opinber leseindapunktur `GET /api/public/entries?slug&entity` fyrir útflutna vefi, með read-rate-limit (30/heimamaður, 300/app á 10 mín glugga).
- **Export-lagfæring:** útflutnings HTML fær `__AMPLIFY_EXPORT_SLUG__` og `__AMPLIFY_EXPORT_LIST_URL__`; vendor submit sendir slug (lagaði gölu export-submit leið) og list() virkar í útflutningi þegar verkefnið er útgefið.
- **Tegundavél:** shared/gameGenres.ts — geimur, runner, platformer, puzzle, kappakstur, vörn; detectGenre(prompt) velur eina og bætir vélbúnum leikjareglum (myndavél, stýring, lykkja, erfiðleikastig) við create-prompt.
- **Composer-togg:** „Leikur / 3D“ hnappur í PromptComposer → `game: true` í projects.start → `spec.designSystem.game = true` við stofnun; worker varðveitir flaggið úr creation-spec þegar architect endurbyggir planið. Greining (wantsGame) virkar áfram sem fallback.
- RUNTIME_VERSION 36 (nýtt sdk-export `list`).

## Phase 44 — Tölvuleikjavél Áfangi C: GLB-3D-módel, lagleg hljóðvél

Markmið: leikir geta notað raunveruleg 3D-módel (GLB) úr Visual Kit og fengið bakgrunnstónlist án hljóðskráa.

**Ákvarðanir:**
- **GLB-stuðningur:** visualKit.assets fá `kind: "image" | "model"` (sjálfgefið image) og nýtt templateId `game-3d-model`. GLB geymd í `visual-kit/*` storage; media-proxy þjónar þeim (content-type frá CDN). CSP rammans fær `connect-src <origin>` (aðeins same-origin; ramminn er opaque-origin án lykja). compile.ts leyfir `three/examples/jsm/loaders/GLTFLoader.js` (esbuild boundlar, three deilt). Prompt fær „3D-MÓDEL TIL ÞÁTTA“ blokk með nákvæmum URL + GLTFLoader-mynstri + skyldu-fallback í procedural-líkan.
- **Tónlistarvél:** `music` í @amplify/game — generative bakgrunnshlykkja (bassapúð + arpeggio, pentatonic) með skapi („rolegur“/„spennu“/“dökkur“), byggð á sama WebAudio-context og sfx. Engar skrár, CSP-öruggt.
- **Agent-ferli:** scripts/add-game-model.mts skráir GLB (uppalaðið með manus-upload-file --webdev) í visualKit verkefnis. Server býr ekki sjálfur til GLB (Tripo3D API er agent-hlið); eigandi eða agent útvegar líkön.
- RUNTIME_VERSION 37.

## Phase 45 — FPS-tegund + pointer lock (gámahafnar-FPS)

Markmið: spilæanlegur 3D FPS lifnaðarleikur í Amplify-ramma (ekki AAA-spec — stílfærð útgáfa).

**Ákvarðanir:**
- Ný tegund `fps` í gameGenres: pointer-lock músaskoðun (movementX/Y), hitscan Raycaster skot með tracer/muzzle-flash, primitive-humanoid óvinir með HP + höfuðskot-x2 + drop-kössum, 4–6 bylgjur með stjóra í lokin, gámahafnar-umhverfi (sólsetur, þoka, GLB-líkön ef listuð), HUD með skjöld sem endurhleðst, music-skipti dokkur/spennu.
- CODE_FRAME_SANDBOX fékk `allow-pointer-lock` (virkjast aðeins á notendasmell inni í ramma; ekkert nýtt traust).
- E2E: scripts/test-fps-gen.mts keyrir FPS-hugmynd í gegnum raunpípuna með GLB-líkönum (gámur + krani) skráðum sem kind=model í spec.visualKit.
- Ekki innan viðmiða: rigged/hyper-realistic karakterar, raunveruleg streymi af bökkum, gamepad/mobile-touch, 8 bylgjur með þrífas boss — utan 60KB ramma.

## Phase 46 — Leikjavél Áfangi D: „juice“- og inntakseiningar í @amplify/game

Markmið: færa hit-stop, particles, camera-shake, flash, object-pool og gamepad úr hverjum leik yfir í vendor-runtime (stækkar ekki leikjabudget), plús lögðuð bardaga-SFX.

**Ákvarðanir:**
- `createFX(scene, THREE)` — particle-bursts (Points + eigin líftími/þyngd), trauma-shake (kvadratísk dofnun), hitStop/timeScale, DOM flash; `fx.update(dt)` í lykkju. THREE kemur frá leiknum sjálfum (engin tvöföld three í vendor).
- `createPool(create, reset, size)` — hlutapottur fyrir skot/óvini; `getGamepad()` — snapshot inni í lykkju (ekki hook).
- Ný SFX: shot/shotgun/explosion (suðuhaf í gegnum bandpass + lágt þrykk), reload/empty/heal — allt smíðað án skráa.
- GAME_RUNTIME_ADDENDUM skjalfestir allt með notkunarmynstri; RUNTIME_VERSION 38.
- Vegur fram á: Áfangi E = margra-álaga smíðipípa (vélargrunnur → vopn → óvinir → bylgjur → HUD) fyrir stóra specs; Áfangi F = animated-GLB (AnimationMixer) asset-safn; Áfangi G = headless sjálfskoðun.

## Phase 47 — Leikjavél Áfangi E: margra-álaga smíðipípa (staged builds)

Markmið: stórir leikjaspecs (FPS/bylgjur/vopn/boss) passa ekki í eitt líkankall — gæði hrynja eftir ~60KB nýs kóða. Lausn: ákveðin (ekki LLM-áætluð) 3-áfanga pípa.

**Ákvarðanir:**
- `isComplexGameBuild(prompt, game)`: signals (fps/first-person/bylgjur/waves/boss/vopn/skjöldur/augment) eða prompt ≥ 260 stafir → áfangsmdíð. Einfaldir leikir (snake o.s.frv.) halda einföldu einu-kalls leið.
- `planGameStages()`: 3 fastir áfangar — Kjarni (types.ts samningur + App.tsx skel + index.css), Heimur (scene.ts með buildWorld-samningi), Leikjahermún (GameView.tsx: lykkja, inntak, óvinir, bylgjur, vopn, HUD, stigatafla).
- Samnings-flæði: hver áfangi fær fyrri skrár ORÐRÉTT inn í prompt sem `<contract-file>`; mergeStageFiles læsir þeim (síðari áfangi getur EKKI yfirskrifað, bara viðbætt sínum skrám); vantar skrá → retry með lagfæringarnótu → næsta líkan í keðju.
- generate.ts: compileAndFix dreginn út úr attempt() og endurnýttur af bæði single-shot og staged; generateStagedGame() í generate.ts; worker óbreyttur (sama generateNewApp API), kostnaður skráist per kall eins og áður.
- Próf: server/staged.test.ts — heuristic, áætlun, samnings-inline, merge-reglur, fullur flæði með mock líkani + raun esbuild, og single-shot varðveisla fyrir einfalda leiki.

## Phase 48 — Leikjavél Áfangi F: hreyfð (rigged) GLB-líkön með AnimationMixer

Markmið: „natural rigged animation“ — Visual Kit líkön með beinum og klippum skuli spilast hreyfð í leikjum, með klippunöfnum lesnum beint úr GLB.

**Ákvarðanir:**
- shared/glbClips.ts: parseGlbClips les animations[].name úr GLB JSON-chunk (magic + chunk-gerð staðfest, þolir ógilda gögn). add-game-model.mts notar hana og skráir clips á assetið.
- visualKit: asset.clips?: string[] (aðeins merkingarbært fyrir kind=model).
- prompt.ts 3D-MÓDEL blokk: rigguð líkön merkt „HREYFT — klippur: …“ + reglur: createAnimator(new AnimationMixer(gltf.scene), gltf.animations), anim.play("Nafn", fade), anim.update(dt) í lykkju, SkeletonUtils.clone() (ALDREI .clone() á rigguð).
- game.tsx: createAnimator(mixer, clips) — crossfade stöðuvél í vendor (leikurinn býr sjálfur til mixer af sínu THREE — engin tvöföld three í vendor); óþekkt klippuheiti = no-op sem hrunar ekki.
- compile.ts: alhæfður three-examples leysari (GLTFLoader + SkeletonUtils), villuboð uppfærð.
- RUNTIME_VERSION 39; gameAssets.test.ts +5 próf (schema, prompt-reglur, SkeletonUtils-þýðing, GLB-klippu-lesari).

## Phase 49 — Leikjavél Áfangi G: sjálfskoðun og sjálfvirk lagfæringarlykkja

Markmið: leikur sem hrynur eða rendrar tóman skjá skal aldrei bíða eftir að notandinn ýti á „Laga villu“ — boot-villur greinast og lagfærast sjálfkrafa (bounded), handvirkur hnappur er varaleið.

**Ákvarðanir:**
- shared/selfCheck.ts: decideAutoFix — auto-fix aðeins ef (a) villa kemur innan 45s frá frame-mount (boot-villa, ekki miðjan leik), (b) ≤2 tilraunir per útgáfa, (c) canFix (réttindi, engin smíði í gangi, núverandi útgáfa). Allt annað → handvirkur hnappur eins og áður.
- vendor mount(): tóms-skjá varðhundur — ef #root er tómur 3s eftir render → reportError (hljóð bilan sem áður bara sást sem svartur rammi). RUNTIME_VERSION 40.
- Builder.tsx + ProjectPreview.tsx: handleRuntimeError fer í gegnum decideAutoFix; auto-fix sýnir „Sjálfskoðun fann keyrsluvillu — Amplify lagar hana sjálfkrafa…“ og kallar sama codeEdit(mode:"fix") og hnappurinn.
- Próf: server/selfCheck.test.ts (7 próf — gluggi, hámark, seint mót, réttindi, wiring, varðhundur, útgáfa).
- E2E: harness með vísvitandi hrynjvillu → error boundary → amplify:error berst til hosts (skjámynd sönnun).

## Phase 50 — Enskur leikjatexti + leikprófunarrás (iteration loop v1)

Markmið (beiðni): leikjaviðmót á ensku þó markaðurinn sé Ísland („gamers eru vanir ensku umhverfi“), og fyrsta ítrunarlykkjan: build → playtest → villur aftur í auto-fix.

**Ákvarðanir:**
- Enskur leikjatexti: GAME_RULES krefur ENSKAN texta inni í leik (valmyndir, HUD, game over) og yfirskrifar MARKTUNGUMÁL-regluna fyrir leikjaefni; stigatöflureglur líka enskar („No scores yet — be the first!“).
- Playtest-rás (vendor): „amplify:playtest“ (durationMs 3–10s, sjálfgefið 6s) keyrir hermd inntak (WASD/Space/örvar + pointer-smell á canvas), safnar runtime-villum og les __AMPLIFY_FRAME_COUNT__ (useGameLoop telur), sendir „amplify:playtest-report“ { errors, frames, canvas }. Dedupe á samtímis prófum.
- CodeFrame: autoPlaytest prop sendir prófun 0.8s eftir ready; onPlaytest afhendir skýrsluna. BuilderPreview pass-through.
- Builder: isGameProject (wantsGame á prompt/name — byId skilar ekki spec) kveikir autoPlaytest; villur úr skýrslu fara í handleRuntimeError/decideAutoFix (þ.e. sjálfvirk lagfæring innan 45s gluggans), hrein próf sýnir „Leikprófun tókst — N rammar, engar villur“.
- RUNTIME_VERSION 41; 9 ný próf (playtest.test.ts). E2E harness: mini-leikur sem hrynur á W → probe sendur → villusöfnun virk (skjámynd: ready → prófan keyrir).

## Phase 51 — Aðskildir skipunarrammar: Vefsíður & öpp vs Leikjavél

Markmið (beiðni): sér skipunarrammi fyrir leikjavélina — vefsíður/öpp í sínum ramma, leikir í sínum. Einfaldara og skýrara.

**Ákvarðanir:**
- Composer hefur tvo mode-tabs efst: „Vefsíður & öpp“ (Globe2) og „Leikjavél“ (Gamepad2), ComposerEngine = "web" | "game".
- Vef-rammi: óbreyttur — TargetMarketControls (tungumál + markaður), hönnunarskills, visual pack, PROMPT_IDEAS.
- Leikja-rammi: engin markhópaval (leikjatexti er enskur samkvæmt Phase 50 — það væri ruglandi að bjóða markaðsval sem á ekki við), leikja-placeholder, GAME_PROMPT_IDEAS (4 leikjahugmyndir), upplýsinganóta „Leikjaviðmót er á ensku · stigatafla og sjálfvirk leikprófun fylgja“, flow-note um three.js/@amplify/game + sjálfvirka leikprófun.
- Gamla „Leikur / 3D“ toggle-hnappnum fjarlægður (tabbar koma í staðinn); game-flagg leiðir úr composerMode === "game" í runBuild.
- CSS: .composer-mode-tabs/.composer-mode-tab (pill-tabs í sama stíl og TargetSelect), .composer-game-note (dashed border, muted). Gamla toggle-CSS er ónotað en skilið eftir (óhætt).
- 623/623 próf græn, build hreint. (Ekkert nýtt próf — UI-einungis endurskipulagning; game-flagg flæði þegar prófað í gameMachine.test.ts.)

## Phase 52 — Sjónræn endurgjöf (visual feedback loop)

Markmið: loka stærstu eyðunni við Manus-leikjavélina — vélin getur *seð* leikinn, ekki bara greint villur. Eftir hreina leikprófun tekur ramminn sjálfskjámynd, vision-líkan ber hana saman við bréfið og ein bundin úrbæta fer í gang.

**Ákvarðanir:**
- Skjámyndargripa: game.tsx captureGameFrame keyrir INNI í useGameLoop taskinu (WebGL drawing-buffer lifir bara þar); vendor „amplify:screenshot“ setur flagg + 1.2s fallback án lykkju. JPEG q0.72, max 960px (~2–60 KB).
- CodeFrame: autoReview prop — hrein leikprófun (0 villur) trigger screenshot 400ms síðar; „amplify:screenshot-result“ fer í onScreenshot.
- Þjónn: reviewGameVisual í ai.ts — planningChat með image_url content (planningLlm framlengdur með PlanningContentPart); vision-prompt ber saman bréf vs mynd, skilar { ok, issues[0–4] } á ensku (leikir eru enskir); bókhaldsflokkur „visual“ (endurnýtur ledger-flokk).
- Router: projects.visualReview — protected, enforceAiRateLimit, data-URL validation (max 400 KB).
- Builder: handleScreenshot — ein sjálfvirk úrbæta per útgáfu (visualFixAttempts map), sendEdit með 3 helstu atriðum; yfir því notice sem segir notandanum frá fundnum atriðum. Hrein mynd: „samsvarar bréfinu“.
- RUNTIME_VERSION 42; 8 ný próf (visualReview.test.ts). E2E harness: 2D-canvas leikur → screenshot → JPEG data URL með rauða ferningnum sýnilegur (skjámynd sönnuð).

## Phase 53 — Eðlisfræðivél: cannon-es í leikjaverkefnum

Markmið (beiðni: „halda áfram að byggja til að ná sömu gæðum og leikjavél manus.im“): loka eðlisfræði-eyðunni — leikir geta haft árekstra, fallhlífa, höggvísa kúlur og stafla án handvirkrar stærðfræði í hverjum leik.

**Ákvarðanir:**
- cannon-es 0.20 sett upp; compile.ts leysir „cannon-es“ úr dist/cannon-es.js (ESM) nákvæmlega eins og three — bundin per-app inn í leikja-bundluna, ALDREI í vendor.js (aðeins leikir bera bætana, ~60 KB minnifkað).
- Leyfislista-villuboð uppfært með cannon-es.
- GAME_RUNTIME_ADDENDUM: EÐLISFRÆÐI blokk með API-stub (World/Body/Box/Sphere/Vec3, world.step(1/60, dt, 3) í useGameLoop, afritun position/quaternion yfir í three) og perf-reglum (< 40 líkamar, endurnýja Body, sleep-stillingar, einfaldar hreyfingar án cannon-es).
- 5 ný próf (physics.test.ts): leyfi, raunþýðing með world.step, öryggismörk óbreytt (axios hafnað), prompt-blokk, vendor ósnortinn.
- E2E harness: hoppkúla með cannon-es — ball.y félzt stöðugt á 0.50 (= kúlugeisli) eftir fall á ground-planið; skjámynd sönnuð (debug-sýndúlleikurinn leiddi í ljós að harness-iframe var of stutt, ekki vandamál í vélinni).

## Phase 54 — Ítranardýpt: ókeypis sjónræn úrbótukeðja

Markmið (beiðni: „höldum áfram að byggja til að ná sömu gæðum og leikjavél manus.im“): gæða-lykkjan ítrar sig sjálf eins og Manus, án þess að gleyma hagkvæmni.

**Ákvarðanir:**
- **Lagfæring á inneignar-galli úr Phase 52**: sjónræn sjálfvirk úrbæta notaði sendEdit (mode „edit“ = charged) — sjálfvirk lykkja má ALDREI eyða inneign notandans. Nú: mode „fix“ með nýju fixKind „visual“ (z.enum runtime|visual) → ókeypis, bundin af sama MAX_FIXES_PER_VERSION=3 og runtime-lagfæringar.
- **buildVisualFixRequest** í generate.ts: önnur framing en hrunvillur („Sjónræn endurskoðun berð saman… fann ósamsvörun. Lagaðu án þess að breyta öðru sem virkar.“).
- **Keðju-ítrun í Builder**: visualChain ref — eftir úrbætu mountast ný útgáfa → playtest → skjámynd → review aftur (lykkjan keyrir sjálf), en max 2 visual-fix í röð; síðan fær notandinn gagnrýnin í notice. Endurstillist þegar review segir ok.
- 9 próf græn (visualReview.test.ts uppfært: visualChain, fixKind, buildVisualFixRequest).

## Phase 55 — Stærri leikir: 5-áfanga smíðipípa

Markmið (beiðni: „já höldum áfram" — hækka stærðartakmörk leikja): risa-GameView.tsx í Phase 47 bar renderer + inntak + óvini + vopn + hljóð + fx í EINU líkankalli og gæði hrörnuðu með stærð. Nú: sér áfangi fyrir hvert kerfi.

**Ákvarðanir:**
- 5 áfangar (DAG-raðaðir, hver sér fyrri skrár verbatim sem bindandi samning): core (types+App+css) → world (scene.ts) → **combat** (combat.ts: vopn, óvina-AI, bylgjur, drops, stig — hrein rökfræði án DOM) → **audio** (audio.ts: createAudioDirector með music/sfx úr @amplify/game) → gameplay (GameView.tsx: renderer+input+lykkja sem tengir allt).
- GameStage id stækkað ("combat" | "audio" viðbót); core-áfangi skilgreinir nú líka CombatOpts/CombatSystem/AudioDirector samninga í types.ts.
- Ætluð per-áfanga stærð í focus-línum (combat 25–40 KB, gameplay 30–45 KB) — heildarleikur ~2x stærri en áður án gæðahrýrnunar á neinu einu kalli.
- mergeStageFiles óbreytt: síðari áfangi getur aldrei yfirskrifað samningsskrá (warning + hunsuð).
- staged.test.ts uppfært: 5 áfangar, COMBAT/AUDIO mocks, 5 köll í fullum flæðiprófi (raun esbuild).

## Phase 56 — Líkön í appinu: sjálfsafgreiðslu GLB-upload í Visual Kit

Markmið (beiðni: „halda áfram að byggja að gæðum manus.im“): loka „handvirk skripta“ eyðunni — leikjapípan neyðir þegar kind:"model" einingar (Phase 44) með klippuleiðbeiningum (Phase 48), en eina leiðin inn var operator-skripta. Service API hefur engan 3D-endapunkt (athugað), Data API er sandbox-scoped — því er sjálfsafgreiðslu-upload rétta skrefið.

**Ákvarðanir:**
- Nýr raw route `POST /api/visual-model-upload` (express.raw 12 MB, FYRIR JSON-parser — annars borðar 100kb parserinn GLB-ið). Auth: Neon + Manus sdk (sama og tRPC).
- Validation: projectId+label skylda, glTF-magic (0x46546c67), hámark 10 MB, skýr íslensk villuboð (400/401/404/413/429).
- Flæði: parseGlbClips (klippur úr rigguðum líkönum) → storagePut (model/gltf-binary) → persistVisualAssets kind:"model" með advisory-lock — sama ferli og sannað í Phase 44/48.
- ÓKEYPIS (engin myndagerðarkostnaður) en rate-limited (enforceVisualAssetRateLimit).
- Workspace Visual Kit: nýr „Leikjalíkön (GLB)“ hluti — upload-hnappur, listi með klippum; líkön filtruð ÚR myndastrimlum/gallery (ekki <img>-renderanleg).
- 5 próf (modelUpload.test.ts) + E2E: raun 2,1 MB GLB → 401 auth-gate (route mountaður, raw-body flæði virkt).

## Phase 57 — Gameplay-kerfisvél (@amplify/game systems kit)

Markmið: líkaninn endurnýtar reynt kerfi í stað þess að búa waves/armor/style-rank/vopn til frá grunni í hverjum leik.

- `client/src/runtime/systems.ts` (nýtt): 6 DOM-frjálsg kerfi — `createPlayerStats` (health + hleðjanlegt armor: absorbtion, break, regen-delay 1s, rate), `createWeaponRig` (slots, fireRate/ammo/reload, Q quick-swap, onFire/onEmpty/onSwap), `createWaveManager` (spawn scheduling, intermission, boss-waves, onSpawn/onWaveClear/onAllClear), `createStyleMeter` (D→SSS ladder, kill-style multipliers, decay), `createAugmentDeck` (stackable between-wave val með maxStacks), `createOverdrive` (8s óendanlegra-ammo gluggi með cooldown).
- game.tsx re-exportar öllu systems.ts í `game`-hlutinn; vendor runtime v43.
- `shared/games.ts`: LEIKJAKERFI-blokk í GAME_RUNTIME_ADDENDUM með notkunarviðmótum; survival/FPS SKULU nota wave manager + player stats, vopnaleikir SKULU nota createWeaponRig.
- Próf: `server/gameSystems.test.ts` (10 próf) — atburðarásir fyrir hvert kerfi + compileProject bundling; 652 próf græn í heild.

## Phase 58 — FPS-dýpt: boss-phases, touch-stýringar, damage-numbers, vignette

Markmið: vélin taki á allt í draum-FPS-promptnum sem kerfi geta borið — marg-fasa boss, landscape mobile stýringar, floating damage numbers og hörð lág-heitja viðbrögð.

- `createBossPhases` (threshold-descending: at 0.66/0.33, onPhaseEnter/onBossDefeated, defeat bei heilsu ≤ 0)
- `createTouchControls` (landscape mobile: move-stick + look-pad + custom buttons; DOM-hjúpuð, dispose, engar kröfur í Node)
- `createDamageNumbers` (24-staka pool, rise+fade, litur per kall)
- `fx.vignette(level, color)` — varanleg rauð brúnt-vignetta (aldrei blur/chromatic split), 0.25s easing
- FPS-genre-reglur: raunverulegt optical-element (red-dot/iron-sight kamera-offset, aldrei overlay), hitStop/shake við kill, vignette í lág-heitju, createTouchControls fyrir mobile, hleðsluröð (titill + fyrsta bylgja fyrst)
- Runtime v44; 655/655 próf græn (13 ný í gameSystems.test.ts)

## Phase 59 — Kerfis-framþvingun (compliance loop)

Markmið: líkaninn nýti @amplify/game-kerfin — E2E sýndi að hann kóðaði bylgjur/armor/style frá grunni þrátt fyrir addendum.

- staged.ts: combat-áfangi endurskrifaður — tengir kerfin (createWaveManager/createPlayerStats/createWeaponRig/createStyleMeter/createAugmentDeck/createOverdrive/createBossPhases), bann við eigin bylgjastjórnun; gameplay-áfangi fær optic/damage-numbers/vignette/touch kröfur.
- Ný export: `requiredGameSystems(prompt)` (prompt-signal → kerfi) og `systemsCompliance(files, required)` (regexp á import).
- generate.ts: eftir 5 áfanga — ef kerfi vantar, eitt afmarkað samræmis-kall sem endurskrifar combat.ts/GameView.tsx með kerfin innbyggð (contract files verndaðir).
- E2E sönnun (raun líkanaköll): fyrsta keyrsla — 0/10 kerfi notuð. Eftir framþvingun: 9/10 (waves/stats/style/augments/overdrive/boss/touch/damage-numbers/vignette JÁ; createAnimator eftirstandandi). Titillskjár sýnir nákvæmar tölur promptins (150 armor, 55/s, 8s Overdrive, 1.25×, red-dot) + stigatöflutengingu.
- 659 próf græn (4 ný í staged.test.ts).

## Phase 60 — Villuskýrsla og lagfæringar-endurtekning

Markmið: „Ekki tókst að byggja kóðann (óvænt villa á þjóninum)“ eftir tveimur biluðum leikjasmíðum (build #64, #65 — claude-sonnet, 7 líkanaköll, dawna á compiling).

Orsök: lagfæringarkallið (fix round) í compileAndFix var eina óvaraða líkanakallið í pípunni — hrá netvilla/straum-rof þar fannst ekki og birgestist sem almenn villa, án endurtekningar.

- generate.ts: fix-kall endurtekið einu sinni við raw-villum (LAGFÆRING-tilraun 2); óendurtekanleg CodegenModelError kastast eins og áður.
- worker.ts: userFacingFailure nefnir nú flokk og skilaboð óþekktra villna (t.d. „TypeError: terminated“) í villu-string build-röðarinnar — greining án logga.
- staged.test.ts: 2 ný próf (raw villa í fix → 3 köll og lagið; óþekkt villa → skýr ástæða).
- 661 próf græn.

## Phase 60.1 — Skýr UPDATE-villa: varchar(128) overflow á model-dálki

Markmið: nýja greiningin sýndi raunverulega orsök — `DrizzleQueryError` á endanlegu `update project_builds`.

Orsök: `projectBuilds.model` er `varchar(128)`, en áfangasmiðir (leikir) skila `usedModels.join(" + ")` — 5-6 líkana-IDs (~250+ stafir). Vistun mistókst eftir að allt verkið (5+ líkanaköll, þýðing) var lokið.

- economics.ts: `clampBuildModelColumn()` — klampar á 128 stafi fyrir dálkaskrift.
- db.ts: completeProjectBuild notir klampinn á `model` (með skýringu).
- economics.test.ts: regression-próf (6 líkanarok klampað; eitt ID óbreytt).
- 662 próf græn.

## Phase 61 — Gæðastökk í leikjavélinni

Markmið (beiðni: „graphísk hönnun er afar slök… spurning um að röng llm séu notuð“): rétt — leikjasmíðir þóttu á flash-líkönum (gemini-flash í E2E-sniði) og skiluðu lélegri hönnun.

- Líkanaröð leikja: `resolveModelsForChoice(id, env, game)` — leikjasmíðir á „Sjálfvirkt“ fara nú á claude-sonnet-5.5 fremst (fljótu líkönin varaþjónusta); worker og generateStagedGame setja bæði leikja-röðina (staged ferlið sjálft notar hana sem sjálfgefið, ekki aðeins worker).
- Gæðastig í áfanga-promptum: mælanleg kröfur per áfangi (lýsingarrigi + þokur + 8+ hlutir með efnamismun í heiminum; 3+ óvinategundir með ólíkri AI, eigin recoil/spread per vopn, drops-tafla, bylgju-escalation í bardaga; crosshair/hitmarker/viewmodel/HUD/kill-tilbakagjörning í hermúnni).
- Gæðapússun: ein afmarkað pússunarkall eftir samningageymslu — líkanið metur leikinn gegn GAME_QUALITY_CHECKLIST (7 mælanleg stig) og endurskrifar aðeins pússanlegar skrár (App/combat/GameView/scene/audio); merge-taki við hlutmengi (mergePolishFiles); bilun í pússun brýtur aldrei bygginguna (fail-soft).
- E2E sönnun: draum-FPS gegn raunpípu — 828 KB bundle, 5/5 kerfi, pússun keyrð; títill-skjár með hönnunarskilum, Hall of Fame stigatöflu, Ensk UI og stýriskýringum.
- 666 próf græn (4 ný).

## Phase 62 — AI-texture-pakki fyrir leikjavélar

Markmið (beiðni: „seadance eða önnur frábær grafík models“): grafík-líkönin (Seedream 4.5 / GPT-Image-2 / Flux 2 Pro — þegar í myndakeðjunni) tengd inn í leikina sjálfa.

- visualKit: kind/role „texture" + template „game-texture"; generateGameTexture() — seamless tileable efni (1:1) úr efsta myndakeðjunni, vistuð í Visual Kit.
- worker: leikjasmíðir fá texture-pakka (4 efni — steypa, ryðgaður málmur, þema-tiltekið efnisyfirlit úr promptinum, blautur asfalt) áður en kóði skrifast; fail-soft per efni, mælt í ai_usage_events.
- codegen: VEFJUR-blokk í leikja-promptum — TextureLoader með RepeatWrapping/repeat/colorSpace og skyldubundin MeshStandardMaterial-notkun (flatur litur bannaður þar sem vefja er til); texture-kind fer gegnum CodegenContext.
- games.ts: textúru-bannið fellt að nýjum undanþágum (GLB + VEFJUR).
- Sönnun: raun-E2E — 1024×1024 texture mynduð, vistuð og þjónuð í gegnum /api/media proxy; 3 ný próf; 669/669 græn.

## Phase 63 — Farsíma-viðmót + SEO fyrir birt verkefni

Markmið (beiðni: „better mobile viðmót svo allir aðgerðahnappar séu aðgengilegir á farsíma. Eru allar síður indexaðar á leitarvél líka birt verkefni?“)

**Mobile (client):**
- Öll aðgerðarún (composer, top-actions, mk-panel, builder-top, preview-toolbar, credits-top) beygja sig á ≤760px — enginn hnappur flæðir út af skjánum.
- Snertimörk: tákn- og aðgerðahnappar a.m.k. 44×44px á farsímum og öllum snertiskjáum (pointer: coarse); composer-skill-þumlur stækkaðar.
- Auka skýrleiki á litlum skjáum: breadcrumb styttur, „inneignir“ orðið falið í topbar (talnan + tákn birtast).

**SEO (server):**
- Nýtt server/publishedPages.ts: /sitemap.xml er nú dynamic — listar /, /stofa og allar birtu /share/:slug slóðirnar með lastmod úr Neon (cache 5 mín, ≤500 slóðir).
- /share/:slug fær nú per-síðu head: <title> úr verkefnisheiti, lýsingu úr tillögu, canonical, Open Graph, twitter:card, robots index/follow og JSON-LD CreativeWork (cache 60s). Leitarvélar geta nú með réttum titli og lýsingu birtingar.
- robots.txt: /share/ var þegar leyfilegur slóður (bara app-síður bannaðar).
- Sönnun: 4 ný próf + dev-E2E (sitemap með 6 slóðum, share-head með öllum meta-stökum).

## Phase 64 — Beta-mannvæði: signup, inngangskóða og gallerí

Markmið (beiðni: „já“ — samþykkt mælingu: signup-form á forsíðu + inngangskóða-kerfi + gallery birt verkefna)

- **Landing (amplify.is)**: nýr kafli neðst — „Byggt með Amplify“ gallerí (dregur birt verkefni úr /api/public/gallery, tengist /share-slóðum) og beta-skráning (nafn/netfang/hvað notaðir vilja byggja → POST /api/beta/signup).
- **Server**: server/betaSignup.ts — signup með zod-gildi, rate-limit, einstakt netfang; gallery cache 60s; redeemBetaCode transaction með FOR UPDATE; generateBetaCodes (AMP-XXXX-XXXX).
- **DB**: migration 0025_jazzy_shadowcat.sql — beta_signups (email einstakt) og beta_codes (kóði einstaktur, notkun bundin við eitt openId). Framkvæmd á Neon.
- **Stofan**: innskráðir notendur án notuðs kóða sjá kóða-innslátt („Beta-inngangskóða þarf til að komast inn“); admin sleppur; árangurslaust ráð til baka á forsíðu.
- **Skrifta**: scripts/make-beta-codes.mts býr til og prentar ónotuð kóða (6 kóðar útbúnir fyrir fyrstu bylgju).
- Sönnun: 3 ný próf (signup-samningur, rate-limit, kóða-myndun via script), 676 græn alls; E2E á dev — signup „created“, gallery með 4 birtingum.

## Phase 65 — Villuleiðrétting, endurhönnuð forsíða og SEO/GEO

- **Villa („Uncaught error vite react“)**: `/share/:slug` í dev skilaði framleiðsluskel án Vite/react-refresh preamble → nú Vite-umbreytt skel með per-page head (`server/_core/vite.ts`, `server/publishedPages.ts`). Í framleiðslu: `vite:preloadError`/dynamic-import vörn í `client/src/main.tsx` sem endurhleður einu sinni þegar úreltir chunkar eftir útgáfu valda villu.
- **Forsíða** (`client/public/landing/index.html`): endurskrifuð sem statísk, merkingarbær HTML (engin client-renderuð vendor-skel lengur → allt efni í upphaflegu HTML, raunverulegir tenglar án hash-router-hleranna). „Nordic noir terminal“ stíll: Instrument Serif + IBM Plex Mono + Manrope, gullinn #d8b06a, kóðarammi í hero, AI-myndir (hero + leikjavél). Kaflar: Hvað er Amplify (tilvitnanleg skilgreining), Þjónusta, Ferli, Leikjavél, Verkefni + gallerí (statískir /share tenglar sem fallback), Verð, Spurningar, Beta-form. Farsímavalmynd, 44px snertisvæði, reduced-motion.
- **SEO/GEO**: einn h1, JSON-LD @graph (Organization, WebSite, SoftwareApplication, Service, ItemList, FAQPage — allar spurningar sýnilegar á síðu), OG/Twitter large image, `llms.txt`, `/stofa` fjarlægt úr sitemap-index (stangaðist á við robots), hreinni meta-lýsingar og og:image á birtum síðum (`metaDescription`), gallerílýsingar hreinsaðar.

## Phase 66 — Heildaryfirferð kóða og villuleiðréttingar

Fjórar samhliða yfirferðir (bakendi, smíðaferli, framendi, runtime). Engin villa fannst sem tapar inneign eða hleypir notanda í gögn annars. Lagað:
- **Runtime (v45)**: game loop endurskipuleggur rAF áður en tick keyrir (ein villa frystir ekki leikinn); fjölsnerting rakin með `touch.identifier` (stýripinni + útsýni samtímis); `music.start` frestað þar til AudioContext er `running` (engin nóðu-uppsöfnun fyrir gesture), `resume().catch`; `createFX().dispose()`; NaN-vörn í burst; `AbortSignal.timeout` fallback (eldri Safari/Firefox); parent→frame skilaboð krefjast uppruna hýsils; `decodeURIComponent` varið; villur í motion-tasks sendar til hýsils; birt öpp skrá keyrsluvillur.
- **Bakendi**: Stripe-lota rennur út ef kaupfærsla vistast ekki; `createProjectVersion` notar verkefnalás (version race); beta-kóði nr. 2 gefur rétta villu (ekki 500); rate-limit/headCache takmörkuð; rollback með skýru aðgangseftirliti (editor má); Express async handföng varin.
- **Smíðaferli**: hjartsláttur í hverri lagfæringartilraun og meðan byggingar bíða í röð (ekki ranglega „rann út á tíma“); leikjaáferð ekki vistuð eftir tímamörk; branch ≤200 stafir.
- **Framendi**: villuboð á birta/fela/endurheimta, í vinnusvæði (hlutverk, meðlimir, boð, Neon, Visual Kit), á eyðingu færslna og aftengingu Postiz; `/#templates` heldur hash; debounce-hreinsun; vörn gegn óþekktu myndgæðagildi; einstakir list-keys.

## Phase 67 — Grafíkkjarni leikjavélarinnar (`@amplify/game/render`)

Markmið: lyfta sjónrænum gæðum myndaðra three.js-leikja úr „flötum primitives" í nútíma rendering án þess að gervigreindin þurfi að smíða rendering-pípu sjálf.

- `client/src/runtime/render.ts` — `createRenderKit({ canvas, scene, camera, preset, quality })`: ACES tone mapping + sRGB, raunhiminn (Sky, ský) + PMREM-umhverfisspeglanir, sól (DirectionalLight) með skugga sem fylgir leikmanni (`followShadow`, texel-snap), hemisphere-ljós, FogExp2, hamið UnrealBloom, GTAO (aðeins desktop/high), FXAA/SMAA, ResizeObserver. Hjálparföll: `scatterInstances` (InstancedMesh), `makeLOD`, `pbr()` efnasnið, `createModelLoader()` (GLB með Draco + Meshopt, án credentials, skyndiminni).
- `shared/renderQuality.ts` — gæðastig low/medium/high, `detectInitialTier`, `createAdaptiveQuality` (lækkar eftir einn hægan glugga, hækkar eftir þrjá hraða og ekki innan 10 s frá lækkun; hunsar hikst > 250 ms), ljósasnið sunset/noon/overcast/night/studio og PBR-snið. Hreint (engin three), einingaprófað.
- Pökkun: einingin er pökkuð MEÐ hverjum leik (sama three-tilvik). `scripts/build-runtime.mjs` forpakkar hana í `dist/runtime-libs/game-render.js` (three utanáliggjandi) því framleiðslumyndin inniheldur bara `dist/` + `node_modules`; `compile.ts` leysir `@amplify/game/render` í frumkóða (dev/próf) eða dist-afrit (framleiðsla). Draco-afkóðari afritaður í `/runtime/draco/` (CORS í `server/_core/index.ts`).
- CSP rammans og útflutnings: `'wasm-unsafe-eval'` (aðeins WebAssembly, ekki eval) og `worker-src blob:` fyrir Draco/Meshopt. Útflutningur tekur Draco-skrár aðeins með ef bundlan notar þær. RUNTIME_VERSION 46.
- Leiðbeiningar: GAME_RUNTIME_ADDENDUM gerir grafíkkjarnann að skyldu í öllum three.js-leikjum; staged-áfangar, FPS-genre, gæðayfirlit og GLB-reglur uppfærð. `requiredGameSystems` krefst `createRenderKit` í 3D/FPS-leikjum og samræmingarpassinn lagar `scene.ts` ef hann vantar.
- Staðfest: 693 próf, typecheck, build; prufusena í raunverulegum WebGL-vafra innan CSP-rammans (himinn, þoka, skuggar, speglanir, bloom, 240 gámar í 4 draw calls).

## Phase 68 — Hreyfing, sigti og veður (`@amplify/game/render`)

- `shared/motionRig.ts` (hreint, prófað): `createSpring` (sub-stepped, stöðug), `createViewmodelRig` — procedural FPS-vopnahreyfing: göngubob, look-sway, recoil-fjaðrir (riffill ≈ 1,6° kikk / 2 cm bakslag, haglabyssa 2,5×, eldflaug 4×; 40 % minna í miði), cameraKick, ADS-blöndun + FOV (72→52), sprint-lækkun, crouch og sjálfvirkt lendingar-dip. `createLocomotion` — idle/walk/run/jump/fall eftir hraða með hysteresis og playback-rate. `weatherCount` agnafjárhagur eftir gæðastigi.
- `render.ts`: `applyViewmodel`, `createRedDotSight` (opin túba + gler + glóandi punktur), `createIronSights` (hak + perla), `aimOffsetFor(sight, mount)` sem reiknar ADS-stöðuna svo sigtið lendi á miðjum skjá; `createWeather` (rigning/úði/snjór sem fylgir myndavél, 1 draw call, eldingar), `createPuddles` (speglandi pollar, 1 draw call), `glowMaterial`.
- Leiðbeiningar: viðauki, FPS-genre og GLB-hreyfiklippur nota nýju föllin; `requiredGameSystems` krefst `createViewmodelRig` (FPS), `createWeather` (rigning/úði/snjór) og `createPuddles` (pollar).
- Staðfest sjónrænt í WebGL innan CSP-rammans: rigning að nóttu með bloom, úði í sólsetri með speglandi pollum, red-dot og járnsigti nákvæmlega á miðju í ADS. 703 próf.

## Phase 69 — Áfangi A: raunverulegur bakendi fyrir mynduð öpp (auth + gagnagrunnur)
- Migration 0026 (Neon): `app_users`, `app_sessions`, `app_records` — notendur hvers verkefnis eru aðskildir frá Amplify-notendum; lykilorð scrypt-hössuð; lotutókar geymdir sem SHA-256.
- Aðgangsreglur á hverju entity (`shared/appAccess.ts`): `public`, `submit-only`, `content`, `member-owned`, `members-shared`; framfylgt á þjóninum. Eldri spec: fyrirspurnir/contact → `submit-only` (eldri `/api/public/entries` lekur þeim ekki lengur).
- `/api/app/:app/auth/{signup,signin,signout,me}` og `/api/app/:app/data/:entity[/:id]` (list með where/sort/search/mine/limit/offset, get, create, update, delete). `:app` = birt slug eða `p<projectId>` (forskoðun, krefst Amplify-aðgangs að verkefninu). Rate limit, CORS fyrir útflutta vefi.
- SDK í `@amplify/sdk`: `auth`, `data`, `useUser`, `useList`, `RequireUser`. Í sandkassanum fer allt um postMessage (`amplify:api`) til hýsilsins sem geymir tókann (rammi sér hann aldrei; leyfislisti á slóðum). Útfluttir vefir kalla beint á Amplify.
- Kóðagerð: SDK skjalað í runtime-samningi; GAGNALÍKAN sýnir aðgangsreglu hvers entity og krefst innskráningarviðmóts þegar þörf er á; arkitektinn velur `access`.
- Innsýn: „Notendur appsins“ — eigandi/ritstjóri breytir hlutverki (notandi/starfsmaður/stjórnandi) eða gerir aðgang óvirkan (lotum lokað strax).
- RUNTIME_VERSION 47.

## Phase 70 — Áfangi B: markvissar breytingar og „Velja hluta“
- **Leita/skipta-breytingar:** `<edit path><search>…</search><replace>…</replace></edit>` í `server/codegen/files.ts` (`applyEditBlocks`). Leitartexti þarf að passa nákvæmlega einu sinni (bil í línulok hunsuð); annars `CodeEditApplyError`. `attempt()` biður þá einu sinni um skrána í heild með `<file>`, og lagfæringarlykkjan gerir það sama. `CODEGEN_EDIT_RULES` gera edit sjálfgefið fyrir núverandi skrár; framvindan (`extractDraftProgress`) sýnir edit-skrár.
- **Velja hluta:** `client/src/runtime/inspect.ts` (valhamur í ramma: útlína, smellur velur án þess að virkja, Esc hættir við) ↔ `amplify:inspect` / `amplify:select` í CodeFrame. Hnappur „Velja hluta“ í BuilderPreview, merki í BuilderChat. `shared/elementSelection.ts` staðfestir ótraust gögn, kóðar valið sem merki + JSON í `project_builds.request`, og `generateAppEdit` raðar líklegum skrám (texti/attribute/klasar) í `VALINN HLUTI` blokk promptsins. RUNTIME_VERSION 48.

## Phase 71 — Áfangi C: gæðayfirferð vefs, næstu skref og PWA
- **Gæðayfirferð vefs (ráðgefandi):** `client/src/runtime/capture.ts` (modern-screenshot, byggt í `/runtime/capture.js`, hlaðið eftir þörfum). Sandkassinn er ógagnsær uppruni og bannar hjálparramma, svo sjálfgefnir stílar eru reiknaðir í `all: initial` shadow root. `vendor.tsx` tekur DOM-mynd þegar enginn ríkjandi canvas er (leikir nota áfram canvas). `reviewSiteVisual` (íslensk atriði, markmál verkefnis) í `server/ai.ts`; `visualReview` tekur `kind: "game"|"site"`. Builder biður um eina yfirferð á hverja nýsmíðaða útgáfu (<60 mín, sessionStorage). Borði í forskoðun með „Laga atriðin · ókeypis“ (fix visual); aldrei sjálfvirkt. RUNTIME_VERSION 49.
- **Næstu skref:** `<next>` í úttakssniði → `parseNextSuggestions` → `progress.next`. BuilderChat sýnir „Næstu skref“ úr síðustu heppnuðu smíð í stað föstu tillagnanna. Ekkert aukakall á líkanið.
- **PWA:** `server/publishedPwa.ts`. `/share/:slug/manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png` og `icon-maskable-512.png` (sharp, letralaust fjalla- og sólarmerki, litur úr slug), og `sw.js` með `Service-Worker-Allowed`: network-first á síður og tRPC-lestur, stale-while-revalidate á assets, runtime og miðla, snertir aldrei mutations. Hausmerki í `publishedHeadMarkup`. Skráning í `PublishedPreview` aðeins í framleiðslu.

## Phase 72 — Listrænn stjórnandi (art director) og stúdíó-viðmið

Markmið: að vefir Amplify jafnist við bestu hönnunarstúdíó. Í stað þess að velja aðeins einn af föstum hönnunarskillum fær hvert verkefni sína eigin **listrænu stefnu** sem er mótuð fyrir það — eins og stofa gerir áður en hönnun hefst.

- `server/artDirector.ts`: skipulagslíkan (planningChat, JSON) skrifar 1–3 gjörólíkar stefnur: hreyfing/stíll, kjarni, persóna, meginreglur, litir (hlutverk → hex), leturpörun úr runtime-safninu, leturkerfi, útlitshugmynd, einkenni, hreyfing, rödd + dæmi, myndstefna, kaflaröð forsíðu með uppbyggingu og „forðastu“. `normalizeArtDirection` endurstaðfestir allt: letur varpað í leyfð letur, litapör leiðrétt í WCAG AA (texti/daufur 4.5, áhersla 3, texti á áherslu 4.5), lengdir takmarkaðar, læstur skill heldur sínum litum/letri. Hraðatakmörkun á notanda; ókeypis.
- `shared/designSkills.ts`: `artDirectionSchema`, valfrjáls `direction` í DesignSpec (eldri gögn óbreytt), `effectiveDesign` með `source: "direction"`, DESIGN.md útflutningur með „## Art Direction“, `restyleRequest` endurbyggir forsíðu eftir stefnu, `GENERIC_AI_TELLS`.
- Smíðaferli (`worker.ts`): þegar notandi velur ekki stefnu keyrir listræni stjórnandinn samhliða arkitektinum (bregðist hann, er sjálfvalinn skill notaður). Myndefni fylgir `imagery` stefnunnar.
- Kóðagerð (`prompt.ts`): `<art-direction>` blokk (hreinsuð af lokamerkjum) sem hönnunarforskrift; QUALITY_BAR fær stúdíó-viðmið (eitt hetjuaugnablik, display clamp 48–128px, breytilegur kaflataktur, ósamhverfar skiptingar) og bann við almennu AI-útliti.
- Routers: `projects.artDirections` (úr composer eftir lýsingu, eða úr hönnunarspjaldi eftir verkefni; eigandi/ritstjóri), `projects.designDirection` (vistar stefnu), `start.direction` (endurstaðfest á þjóni).
- Viðmót: `ArtDirectionPicker` + `ArtDirectionCard` (plakat í raunverulegum litum og letri stefnunnar) í composer („Sjá 3 hönnunarstefnur“) og í hönnunarspjaldi („Listræn stefna“ með meginreglum, einkennum, kaflaröð og rödd + „Endurhanna“).
- Próf: `server/phase72.test.ts` (10). Lifandi prófun: 3 stefnur á ~40 s, ~$0.014.

## Phase 73 — Kaflasafn og stefnumeðvituð gæðayfirferð

- `shared/sectionPatterns.ts`: 18 stúdíó-kaflafyrirmyndir (4 hetjur, verkaskrá, ósamhverft myndanet, lárétt ræma, yfirlýsing, tölugögn, númeruð þjónusta, ferli, teymi, tilvitnun, verðskrá, spurningar, lokahvatning, samband, stór fótur) — hver með nákvæmri Tailwind-teikningu (grid spans, clamp-leturstærðir, bil, hreyfing, aðgengi).
- Listræni stjórnandinn úthlutar `pattern` á hvern kafla (óþekkt id felld niður, laus samsvörun); kóðagerðarpromptið fær AÐEINS úthlutaðar teikningar („KAFLAFYRIRMYNDIR“), hver einu sinni. Hönnunarspjaldið sýnir nafn fyrirmyndar við hvern kafla. Tímamörk stjórnandans: 45 s (1) / 75 s (3).
- Gæðayfirferð vefs (`reviewSiteVisual`) fær stefnuna (`<direction-brief>`, hreinsað) og skilar `designScore` 0–10 + `designNotes` aðskilið frá göllum (`parseSiteReview`).
- `shared/siteReview.ts`: gallar eða einkunn < 7 → EIN ókeypis sjálfvirk lagfæring (fixKind visual) á 10 mín fresti per verkefni; síðan ráðgefandi borði með einkunn og „Laga atriðin“. Lagfæringarbeiðnin aðskilur galla og stefnufrávik og heldur efni/leiðum/gögnum óbreyttum.
- Lifandi prófun: stefna úthlutaði 7 ólíkum fyrirmyndum (~23 s); yfirferð á raunverulegri skjámynd: samsvarandi stefna 7/10 (engin lagfæring), auð síða 3/10.
- Próf: `server/phase73.test.ts` (8).

## Phase 74 — Farsímayfirferð og fyrir/eftir-vörn

- **Villa lagfærð:** `projects.visualReview` fór í gegnum 100 kB JSON-mörkin þó skjámyndir séu allt að 390 kB, svo stórar myndir fengu 413 og yfirferðin féll þegjandi. Nú fær hún 1200 kB (`server/_core/bodyLimits.ts`, `isVisualReviewRequest`).
- **Villa lagfærð:** `rollbackProjectVersion` síaði uppfærsluna á `ownerOpenId` þótt aðgangur væri þegar athugaður, svo ritstjórar gátu ekki endurheimt útgáfu.
- **Farsímayfirferð:** BuilderPreview setur upp falinn 390×844 CodeFrame af sömu útgáfu, innan sjónsviðs með opacity 0 svo vafrinn hægi ekki á honum. Builder bíður í allt að 9 sekúndur eftir mynd hans og sendir `mobileImage` með tölvumyndinni. `reviewSiteVisual` bætir `SITE_MOBILE_RULES` við og merkir farsímaatriði „Farsími: “.
- **Fyrir/eftir-vörn:** Þegar sjálfvirk lagfæring fer af stað er grunnurinn vistaður (`SiteFixBase`: fromVersion, buildId, review). Þegar útgáfan úr *þeirri* smíð (buildId) hefur verið yfirfarin ber `compareSiteReviews` saman gæðin (einkunn − 1,5 × gallar). Ef nýja útgáfan er meira en 0,5 verri er fyrri útgáfa endurheimt sjálfkrafa, án inneignar. Handvirkar breytingar eru aldrei bornar saman.
- Próf: `server/phase74.test.ts`. Staðfest í vafra: falinn rammi skilar 390×844 farsímaskjámynd með farsímaútliti.

## Phase 75 — Tvær tillögur í sjálfvirkri hönnunarlagfæringu (best-of-two)

- **Samhliða tillögur:** Ókeypis sjónræn lagfæring vefsíðu (ekki leikja) keyrir nú tvær ólíkar útgáfur samtímis (`Promise.allSettled`). Tillaga A er hefðbundna lagfæringin og verður niðurstöðuútgáfa smíðarinnar. Tillaga B fær viðbótarfyrirmæli um áræðnari útfærslu samkvæmt listrænu stefnunni og byrjar á næsta líkani í keðjunni (`alternateModelChain`). Ef A mistekst bjargar B smíðinni.
- **Geymsla:** B er vistuð í nýrri töflu `build_candidates` (migration 0027, keyrð á Neon), ein röð á hverja smíð, eytt eftir sólarhring eða við upptöku. `progress.alternate = true` lætur Builder vita.
- **Samanburður:** Builder tekur skjáborðs- (1280×800) og farsímamynd (390×844) af B í földum römmum (`CandidateProbe`) og fer yfir hana með sömu stefnumeðvituðu yfirferð. `pickSiteFixWinner` velur: B ef hún slær A um ≥ 0,3; síðan er grunnútgáfan endurheimt ef sigurvegarinn er > 0,5 verri en útgáfan fyrir lagfæringu.
- **Upptaka:** `projects.adoptCandidate` býr til nýja útgáfu úr B án líkanskalls. Hún er læst með advisory lock, aðeins fyrir ritstjóra, og aðeins ef niðurstöðuútgáfa smíðarinnar er enn núverandi útgáfa (`CandidateStaleError`).
- **Villa lagfærð:** `sanitizeProgress` henti `next`-tillögum (Phase 71), svo tillöguhnappar eftir smíð birtust aldrei. Nú eru þær geymdar (mest 3, 160 stafir).

## Phase 76 — Leikjagrafík: listaplan, yfirborð, persónur og lýsing

Greining á FÚÞARK-smíðinni sýndi að grafíkin var léleg af fjórum ástæðum: (1) textúrugerð féll hljóðlaust (myndaþjónusta skilaði 200 án myndar), (2) leikurinn notaði hrá box/kúlur í stað persóna, (3) ekkert listaplan flutti litapallettu og andrúmsloft promptsins inn í smíðina, (4) aðeins sunset/noon/night ljósasnið voru til.

- **Listaplan (shared/gameArt.ts, server/gameArtPlanner.ts):** litir dregnir úr promptinu (hex), LLM mótar plan (palette, efni, ljósasnið á svæði, persónur, key art) með öruggu varaplani. Fer inn í `designSystem.gameArt` og kóðagerðarprompt.
- **Textúrur:** generateGameTextures notar efni úr planinu, key art fyrir titilskjá og takmarkaða samhliða keyrslu. imageProvider les body af öryggi, styður url-svör og skráir ástæðu.
- **@amplify/game/render:** `loadSurface`, `proceduralSurface` (stone, wet-stone, bark, moss, snow, ice, metal, lava með glóandi sprungum…) og persónusmiðir `createHumanoid`, `createQuadruped`, `createSerpent` með procedural hreyfingu og fresnel-rimljósi svo skuggamyndir lesist í dimmu.
- **Ný ljósasnið:** mist (Niflheim), aurora (snjór/norðurljós), ember (brennandi krúna).
- **Kröfur:** þriðju persónu/návígisleikir verða að nota createHumanoid; RUNTIME_VERSION 50.

## Phase 77 — CC0-eignasafn leikjavélarinnar (@amplify/game/assets)

- **Eignasafn:** 2.375 CC0-eignir (2.149 líkön, 114 rigguð/hreyfð persónur, 76 PBR-áferðasett, 36 HDRI) úr Quaternius, KayKit og Poly Haven. Unnar með gltf-transform (meshopt, webp, quantize), geymdar í verkefnageymslu og afhentar á `/api/game-assets/<id>[/<slot>]` (aðeins auðkenni úr `shared/gameAssetCatalog.json`). Skriftan er `scripts/build-game-assets.ts`.
- **Runtime:** `@amplify/game/assets` inniheldur `loadAsset`, `loadCharacter` (mixer + `play()` með crossfade), `loadEnvironment` (HDRI → PMREM, deyfður bakgrunnur) og `loadSurfaceSet` (PBR).
- **Prompt:** `gameLibraryBlock` velur viðeigandi eignir eftir leikjalýsingu, og leikjareglur leyfa safnslóðir.
- **Villur lagaðar:**
  - (1) `DRACOLoader` í three r186 reiknar `new URL(..., import.meta.url)` við hleðslu. Í IIFE-bundle hrundi allt appið (gilti líka um `createModelLoader`). Nú skilgreinir compile `import.meta.url`.
  - (2) Chrome sækir innfelldar GLB-áferðir með `fetch(blob:)`, en `connect-src` leyfði ekki `blob:`. Því birtust öll GLB-líkön án áferða. Nú er `blob: data:` í CSP rammans og útflutnings.
- RUNTIME_VERSION 51.

## Phase 79 — 2D-braut leikjavélarinnar (@amplify/game/2d)

**Markmið:** einfaldari leikir með samræmda grafík. Notandi velur „Look“ (Auto / 2D Pixel / 2D Painted / 2D Vector / 3D) í leikjaflipanum; Auto greinir 2D úr briefi (platformer, side-scroller, pixel art …).

- **Runtime** `client/src/runtime/twod.ts` → `@amplify/game/2d` (dev: src, prod: `dist/runtime-libs/game-2d.js`, ~45 KB, engin háð). Stage2D með sýndarupplausn og pixel-art buffer, myndavél (follow/look-ahead/shake/punch), brúðu-hreyfing (cut-out puppet) á EINNI mynd per persónu (idle/run/jump/fall/attack/heavy/dodge/hurt/die/cast, biped/quadruped/serpent/float), parallax, flísakort með chunk-cache og dýptar-gradient, platformer-stýring (coyote, buffer, variable jump, one-way), top-down, fx (burst/slash/ring/text), 2D-ljós, veður, þoka, vignette, HUD-hjálparar.
- **List:** `gameArt` plan fær `dimension`, `style2d`, `sprites[]` (hero/enemy/boss/prop/far/mid, max 8). Worker býr til key art + sprites (3 samhliða, fail-soft). Sprites eru teiknaðir á #FF00FF og chroma-keyed í `server/sprites2d.ts` (border-flood, lokaðar holur, despill, trim, pixel-quantize); far-lag er ógegnsætt seamless JPEG, mid-lag keyed PNG. Ný eignategund `kind: "sprite"` (role sprite, templateId game-sprite, spriteKind).
- **Kóðagerð:** `codegenSystemPrompt(game, "2d")` notar GAME_RUNTIME_CORE + 2D-viðbót (ekki three.js-kjarna); `game2dArtBlock` listar sprite-slóðir; GAME_RULES_2D, GAME_QUALITY_CHECKLIST_2D; staged STAGES_2D og `requiredGameSystems(prompt, "2d")` krefst createStage2D.
- RUNTIME_VERSION 52.

## Phase 80 — SEO/GEO fyrir birta leiki
- `projects.listing` (jsonb, migration 0028): ensk leikjalýsing (title ≤60, description ≤158, tagline, about, genres, keywords, features, controls, FAQ, dimension 2d/3d). Búin til með LLM við birtingu (`server/gameListing.ts`, fail-soft fallback, `marketing_copy` usage) — aldrei á hverri heimsókn.
- `/share/:slug` fyrir leiki: `<html lang="en">`, enskur titill/lýsing, `og:locale en_US`, `og:image` = `/share/:slug/og.jpg` (titilmynd, sharp 1200×630; /api/ er lokað í robots), Twitter-kort, JSON-LD `@graph` (VideoGame + BreadcrumbList + FAQPage), og læsilegt efni inni í `#root` (h1, about, features, controls, FAQ) sem createRoot skiptir út.
- Sömu staðreyndir birtast sýnilega undir leiknum (`GameAbout`), enskur haus/fótur fyrir leiki — ekki cloaking.
- Óþekkt `/share/<slug>` skilar raunverulegu 404 + noindex (ekki soft-404). Slóðir umrita þ→th, ð→d, æ→ae.
- `/llms.txt` er kraftmikið: kyrrstæða yfirlitið + listi yfir birta leiki á ensku.

## Phase 81b — 3D → 2D animation atlas í runtime
- `createPuppet(sheet, { atlas })` + `loadPuppetAtlas(url)` í `@amplify/game/2d`: sama viðmót og cut-out puppet (idle/run/jump/fall/attack/heavy/dodge/hurt/die/cast), en spilar raunverulega ramma úr Blender-atlasi; attack skiptist á attack/attack2; tímastýrðar aðgerðir fylgja actionDuration; fallback í cut-out ef atlas vantar.
- `bakeSpriteAtlas` skilar líka WebP (≈5× minna) og `bodyHeight`. `render_sprites.py`: grunnlína = fætur í idle (rise/sink-hreyfingar lyfta ekki persónu).
- FÚÞARK v3 (birt): Seeker, Draugr (skeleton_warrior hreyfingar) og Frost Jötunn (+ Hrímgrímnir/Surtr's Herald) úr Tripo-líkönum → autorig → Blender → atlas.
- Næst: sjálfvirkt í codegen-ferli (T-pose mynd → 3D → autorig → render → atlas) sem valkvætt „Animated 2D" stig.

## Phase 82 — Hreyfðar 2D-persónur (AI 3D → Blender → atlas) í production
- Production-gámur stækkaður í 4 vCPU / 8 GB (ákvörðun notanda: leið A).
- `server/tripo.ts`: Tripo V3 image-to-model biðlari (v3.1 → v3.0 varaleið, polling, GLB-staðfesting). Lykill: `TRIPO_API_KEY`.
- `server/blenderRuntime.ts`: klippt Blender 4.2.3 (≈340 MB gz) sótt úr storage við fyrstu notkun í /tmp, KayKit-gjafar (rogue, skeleton, axe), ein Blender-keyrsla í einu, neitað ef minni < 3,5 GB. Dockerfile afritar `scripts/blender`.
- `server/animatedSprites.ts`: A-pose viðmiðunarmynd → Tripo GLB → autorig.py → render_sprites.py → bakeSpriteAtlas → WebP-sheet + atlas-JSON í storage. Archetypes: armed / unarmed / undead (dýr/ormar halda cut-out brúðu). Mest 3 persónur, 24 mín. heildarfjárhagur, fail-soft.
- Skema: `gameSprite.rig`, `visualAsset.atlasSrc/atlasMeta`; CodegenAsset `atlas`; media-proxy hleypir `-atlas_*.json`.
- Prompt: game2dArtBlock lýsir `loadPuppetAtlas` + `createPuppet(sheet, { atlas })` með cut-out varaleið; games.ts uppfært.
- UI: „Animated characters“ rofi í leikja-composer (sjálfgefið á fyrir 2D) → `start.animated` → lína í brief.
- Mælt í sandkassa (4 kjarnar): Blender sótt+afpakkað 12 s, autorig 20 s, render 71 ramma ≈3 mín.

## Phase 83 — Amplify MCP-þjónn + leikjaútflutningur
- `POST /api/mcp` (Streamable HTTP, stateless JSON, `@modelcontextprotocol/sdk`), auðkenning `Authorization: Bearer amp_…`.
- `api_tokens` (drizzle 0029): aðeins sha256 hash geymt, lykill birtist einu sinni, hámark 10 virkir, gildistími 30/90/365/aldrei, afturköllun.
- Tól (öll read-only): `amplify_list_projects`, `amplify_get_project`, `amplify_export_project` (ZIP-slóð `/api/mcp/download/<expiry>-<random>.zip`, 1 klst), `amplify_read_export_file`, `amplify_get_build_status`.
- Hraðatakmörk: 60 köll/mín og 6 útflutningar/mín á lykil; útflutningur geymdur í 10 mín cache.
- Síða `/tengingar` (íslenska): slóð, tól, búa til/afturkalla lykla, JSON-stillingar fyrir MCP-forrit.
- Útflutningslagfæringar: leikir sem setja saman `BASE + "nafn_hash.png"` fá allar myndir og atlas-JSON með í `assets/`; `lang="en"` fyrir leiki; leturslóðavilla (`fonts/runtime/fonts/`) löguð fyrir alla útflutninga.

## Phase 84 — White-label (samstarfsaðilar selja eigin inneign)
- Töflur `tenants`, `tenant_domains`; `tenantId` á users/credit_purchases (+currency). Notendur samstarfsaðila fá eigið nafnrými (`t<id>:<openId>`) → aðskilin verkefni, inneign og lyklar.
- Leigjandi leystur úr host (eigið lén) eða `x-amplify-tenant` (slóð `/w/<slug>`). Innskráning fer um amplify.is og `/api/wl/claim` flytur lotu yfir á lén samstarfsaðila.
- Valkvæðar vélar per leigjanda: web / app / game (takmarkað af leið). Viðmót á hvaða tungumáli sem er (enska sjálfgefin), vélþýtt úr enskri orðabók (`shared/whiteLabelMessages.ts`), staðgenglar sannreyndir. Leikjaviðmót alltaf enskt.
- Viðskiptamódel: Game Engine 19.900 kr/mán (14 kr/inneign heildsala, 1 lén), Studio 49.900 (12 kr, 3 lén), Agency 149.000 (9 kr, 10 lén). Amplify = merchant of record; mánaðarlegt uppgjör: sala − VSK − greiðslugjöld − heildsala − áskrift = útborgun.
- Viðmót: `/white-label` (íslenskt stjórnborð: vörumerki, litir, vélar, tungumál, pakkar, lén, uppgjör) og `TenantApp` (vörumerkt byggjaraviðmót).
- Sýnis-leigjandi: `futhark` (FÚÞARK Forge, Game Engine, prufa) á amplify.is/w/futhark.

## Phase 85 — Forritarahamur fyrir samstarfsaðila
- `AMPLIFY_DEV_MODE=1` (aldrei í production): `/api/dev/login` (notandi `dev:<nafn>`, 500 prufuinneignir, beta), skrár á disk í `.local-storage/` þjónað á `/manus-storage/*`, Manus-lyklar óþarfir.
- Vörn: ræsing neitar ef `DATABASE_URL` passar við `AMPLIFY_PROD_DB_HOSTS`.
- Neon-verkefnið „Amplify Dev“ (tómt, sama skema) með grein á hvern samstarfsaðila; þeir þurfa ekki eigin Neon-aðgang.
- `CONTRIBUTING.md` + `.env.example`. Samstarfsaðilar gera PR á GitHub; viðhaldsaðili sameinar og birtir.

## Phase 86 — White-label og MCP á vefnum
- Nýjar kyrrstæðar síður `/samstarf` (white-label: eiginleikar, áskriftarleiðir Game/Studio/Agency, ferli) og `/mcp` (5 tól, uppsetning, öryggi), smíðaðar úr landing-sniðmátinu með `scripts/build-landing-pages.py` (canonical, OG, JSON-LD).
- Tenglar í footer forsíðu (Vélin → White-label, MCP-tenging), sitemap.xml + kraftmikið sitemap, llms.txt og manus-routes.json.
- Þjónn: `LANDING_SUBPAGES` í static.ts/vite.ts.

## Phase 87 — SEO/GEO úttekt og lagfæringar
- Úttekt á öllum sitemap-slóðum á production (Googlebot UA, án JS): titill, lýsing, canonical, H1/H2, OG/Twitter, JSON-LD, lang, efnismagn.
- Forsíðulýsing stytt í 160 stafi (var 187) og nefnir 2D- og 3D-leiki.
- Engin soft-404: óþekktar slóðir á amplify.is fá raunverulegt 404 + `noindex` (`isKnownSpaRoute` í `server/_core/static.ts`); lén samstarfsaðila undanskilin.
- Birtar vefsíður (ekki leikir) fá crawler-sýnilegt efni: H1, samantekt, „Um verkefnið“, „Byggt með Amplify“ (`publishedSiteBodyMarkup`).
- Verkefni með sjálfgefnu nafni („Nýtt verkefni“, „Amplify“) fara ekki í sitemap og fá `noindex,follow`.
- Nýtt `/llms-full.txt`: llms.txt + hreinn texti forsíðu, /samstarf og /mcp.

## Phase 88 — Greiðslur í smíðuðum öppum (Stripe Connect)
- `payout_accounts`, `app_products`, `app_orders` (migration 0031). Express Connect-reikningur á eiganda, destination charges með 3% `application_fee_amount`.
- `/api/app/:key/payments/{products,checkout,order/:session,orders}`; verð alltaf úr gagnagrunni, magn 1–20, idempotency `app-order-<id>`, endurkoma `?amplify_paid=` → reconcile.
- SDK: `payments.products()`, `payments.checkout(product, qty)`, `usePaymentReturn()`; CodeFrame leyfir aðeins checkout.stripe.com.
- `/greidslur`: tenging Stripe, vörur (ISK án aura), pantanir og nettó eftir þóknun.

## Phase 89 — Native öpp (Android + iOS) með Capacitor 8
- `server/nativeExport.ts`: Capacitor 8.5-verkefni utan um statíska útflutninginn (`www/`), `capacitor.config.json`, táknmynd/upphafsskjár úr PWA-mynd, `scripts/native-setup.mjs` (bætir við android/ios, snúningur, útgáfa, `cap sync`), GitHub Actions fyrir Android APK og iOS (macOS).
- `GET /api/export/:projectId/native?orientation=any|portrait|landscape` (leikir sjálfgefið lárétt og á ensku). Spjald í Útflutningi. MCP `amplify_export_project` fær `target: "web" | "native"`.
- Sannað: FÚÞARK 2D → `is.amplify.futhark2d` debug APK (11 MB, targetSdk 36, sensorLandscape) smíðað í sandkassa.
- **89b — undirrituð útgáfa fyrir Google Play:** `server/nativeSigning.ts`. `npm run android:keystore` býr til `upload.jks` (PKCS12, RSA 4096) + `android-signing.properties` + `github-secrets.txt` (allt gitignorað). `native:setup` setur idempotent `signingConfigs.release` í Gradle (umhverfisbreytur fyrst, svo properties-skrá; án lykils er smíðin óundirrituð en brestur ekki). CI smíðar undirritaða `.aab` + útgáfu-APK og hleður valkvætt upp á Play *internal testing* (PLAY_SERVICE_ACCOUNT_JSON). Sannað: FÚÞARK AAB/APK undirrituð, fingrafar = lykill, CI-leið og leið án lykils virka.

## Phase 89c — iOS útgáfa í TestFlight
- `scripts/ios-release.mjs` (npm run ios:release): xcodebuild archive + export með App Store Connect API-lykli (-allowProvisioningUpdates), hleður beint í TestFlight eða skilar undirrituðu .ipa.
- Setup lagar Info.plist (ITSAppUsesNonExemptEncryption=false, útgáfa/byggingarnúmer) og fjarlægir alfa úr iOS-táknmyndum (ITMS-90717).
- iOS workflow keyrir líka á `v*` tögum; forathugun á secrets (APPLE_TEAM_ID, APPSTORE_API_KEY_ID, APPSTORE_API_ISSUER_ID, APPSTORE_API_KEY_P8) — vantar alla → sleppir upphleðslu, vantar suma → villa.

## Phase 90 — 2D genres + 3D elements in 2D (step 6)
- `@amplify/game/2d` gains genre helpers: tweens/easing/timeline; top-down `findPath` (A*), `createFlowField` (BFS hordes), `sortByY`; shmup `createBulletPool` (pooled, glow, turn/accel, owner hit tests), `bulletPatterns` (aimed/spread/ring/spiral), `createStarfield`; puzzle `createGrid`, `findMatches`, `collapseGrid`, `fitGrid`.
- 3D inside 2D: `drawMode7` (perspective floor from one top-down texture + `project()` for billboards, respects the stage DPR transform) and `createThreeLayer(THREE)` (live transparent three.js scene drawn as a sprite).
- `gameGenres.ts`: new `topdown` genre and `guidance2d` for every genre (2D shmup, runner, platformer, match-3 puzzle, mode-7 racing, flow-field tower defense, twin-stick for FPS briefs); 2D create prompts use `genreGuidance(prompt, "2d")` (fixes 3D camera advice leaking into 2D games).
- 2D-GRAFÍKKJARNI documents every new API; GAME_RULES_2D maps arena/dungeon briefs to top-down and racing to mode-7. RUNTIME_VERSION 55.
- Tests: server/phase90.test.ts (18). Visual probe: shmup + 3D boss layer, rune match-3, mode-7 track — all render.

## Phase 91 — FÚÞARK: animated characters for every foe and boss (step 7)
- Hel-hound, Níðhöggr, Hrímgrímnir and Surtr's Herald: reference image (generate_image) → generate_3d_model (face_limit 40000) → rig → Blender render (512 cells) → graded WebP atlas + JSON in visual-kit storage.
- `scripts/blender/autorig_fit.py` (new): non-humanoid auto-rig by weight transfer from an animated donor (Quaternius wolf for the hound, snake for the serpent): box-fit to the donor's idle pose, inverse-skinned rest coordinates, exact weight renormalisation, init-pose keys for unkeyed bones, and IK/foot-roll control bones (IK*, FF., FFB., Pole, Target, Ctrl) excluded from weights.
- `render_sprites.py`: bounds from deformed vertices (bound_box was stale), `fitWidth` jobs skip the humanoid width clamp, action lookup prefers animated clips over `*_Pose`, weapon emission option.
- FÚÞARK v9 (project 51): `AtlasKey` union with 7 atlases; every enemy uses its own atlas (boss fallback: the recoloured Jötunn atlas, then cut-out puppets); phase tints halved and the hound's orange tint removed on dedicated art. Republished at /share/futhark-2d.

## Phase 92 — Valhöll leaderboard + save data (step 8)
- Root cause: games only got the platform `leikstig` leaderboard when the architect planned no other entities; FÚÞARK (runes/enemies/runs) silently lost it, so Valhöll never saved. Fixed with `withGameLeaderboard()` in design.ts + architect.ts; game prompt now prefers `leikstig` over entities[0].
- New SDK primitive `device.id()` (@amplify/sdk): anonymous, stable per-app/per-browser id. The sandboxed frame has no storage, so the host (CodeFrame) keeps it in localStorage under `amplify:device:<appKey>`; exports use their own localStorage. Documented in leaderboardRules.
- FÚÞARK v11 (project 51): entity `einherjar` (public; name, score, kills, night, runes, rank, victory, seconds, player, listed) + owner table page /valholl. `src/game/valholl.ts`: topEinherjar (listed, sort -score), chronicleRun (every run auto-saved to the player's saga), carveName (public entry), mySaga (climbs, best, deepest night, kills, ascensions). Menu Valhöll panel shows The Einherjar + Your Saga.
- RUNTIME_VERSION 56. Tests: server/phase92.test.ts.

## Phase 93 — MCP security hardening (external audit)
- Audit of /api/mcp against a 7-point review + live attack run (traversal/encoding/prototype paths, IDOR, download-route traversal, rate limits, invalid-token flood).
- Already sound: sha256-only storage + timingSafeEqual, `amp_` + 32 random bytes, tokens only valid on /api/mcp (session auth is JWT, so a token is never a login), no header logging, 1 h TTL + 192-bit random download names, IDOR blocked by requireProjectAccess, in-memory exports (no filesystem traversal).
- Fixed: (1) rate limits were per-process in memory and did not hold across instances → shared Postgres fixed-window limiter `rate_windows` (server/sharedRateLimit.ts, atomic upsert, memory fallback); (2) no pre-auth limit → 240 req/min per client IP + lockout after 10 failed auths/min; client IP from CF-Connecting-IP / right-most X-Forwarded-For (left-most is client-spoofable); (3) `__proto__`/`constructor` paths hit prototype keys → Object.hasOwn + strict manifest path check; (4) export cache served before the access check → access verified on every call; (5) download links survived token revocation for up to 1 h → name embeds token id and the download route re-checks the token is active.
- Tests: server/phase93.test.ts (+ phase83 updated). Migration 0032 (rate_windows).

## Phase 95 — FÚÞARK graphics upgrade with Tripo + Blender (2D with 3D elements)
- Re-meshed all 7 characters with Tripo v3 (detailed textures), auto-rigged, re-rendered in Blender with brighter key/rim lighting → new p95 atlases.
- 8 Tripo-modelled set pieces rendered in Blender: 3 cap strips (moss root / snow ledge / ember bark, made horizontally seamless) and 5 props (runestone, longship, root arch, ice pillar, brazier) + 3 seamless bark textures.
- Runtime (@amplify/game/2d): TileStyle texture/textureScale/depthShade/cap/capHeight/capOffset, drawLightRays, drawGroundMist, drawPropLayer, puppet rim glow. Documented in the 2D graphics block; RUNTIME_VERSION 57.
- FÚÞARK: camera zoom 1.3, taller hero, per-zone ZONE_DRESS (textures, caps, props with brazier lights, god rays, ground mist, low foreground silhouettes), zone rim glow on all characters.

## Phase 96 — mobile responsiveness (2D runtime low-power tier + FÚÞARK phone layout)
- Runtime: isLowPowerDevice(), Stage2DOptions.quality ("auto"|"high"|"low") + maxDprLow, stage.lowPower; low mode caps DPR at 1 and swaps shadowBlur rims for offset silhouettes; zero-amount tint blits skipped. Documented for the game model; RUNTIME_VERSION 58.
- FÚÞARK: props darkened once (no per-frame ctx.filter), shadowBlur off on phones, 2 light rays on phones, camera zoom 1.55 on touch; landscape-phone CSS (compact HUD, runes top-centre, translucent larger thumb buttons below the play line).
- Measured (mobile emulation 844×390 @3x, CPU 4× throttle, software raster): 2.8 fps → ~19–20 fps; canvas 1688×780 → 844×390.

## Phase 97 — Game QA gate (playtest bot + rubric review)
- `server/gameQa/chrome.ts`: minimal CDP client + headless Chromium launcher (fresh profile per run, killed after). Production installs Debian `chromium` (Dockerfile); `GAME_QA_CHROME` overrides, `GAME_QA=off` disables.
- `server/gameQa/playtest.ts`: the game document is served from memory via CDP `Fetch.requestPaused` at `<origin>/__amplify_qa__/<random>` (same origin as the share page → runtime, CSP and /manus-storage behave identically; nothing exposed over HTTP). Bot: title shot → presses Play/Enter/Space/click → plays ~14 s (WASD/arrows/space/mouse) → gameplay shot → throttled 844×390 touch pass. Measures runtime errors, failed assets, blank screen, screen change, fps. One run at a time (queue).
- `ai.ts reviewGamePlaytest`: one vision call with TITLE/GAMEPLAY/PHONE + measurements → `{phase, score 0–10, ok, issues}` with fixed anchors (~$0.003).
- `gameQa/index.ts`: `runGameQa` → summary; `needsRepair` only for hard failures (crash, blank, stuck on title, unplayable fps); `qaRepairRequest` (English); `qaBetter` picks the better attempt.
- Worker: game builds get stage `testing` → one repair round via generateAppEdit if hard failures → re-test → keep the better version; result stored in `progress.qa` (sanitised). Builder reuses the server verdict instead of the single-shot visual review; BuilderChat shows a QA card (score, fps, findings, "Setja í skipun").
- `scripts/game-bench.mts`: 5 fixed 2D genre briefs (platformer, top-down, shmup, match-3, mode-7 racer) through the real pipeline + QA → `.bench-tmp/game-bench/<date>/report.json` (pass rate, mean score).

## Phase 97b — Engine hardening from benchmark #1
Baseline (5 genres): pass 0.4, mean score 3.8. Root causes fixed in the runtime, not per game:
- `stage.begin()` now leaves the ctx in screen space (virtual px) → no more offset/cropped canvases (racer 4→5).
- Untouched camera is screen-anchored, so screen-space layouts drawn in `world()` line up (match-3 3→6).
- `forgiving()` proxy on stage/fx/tweens/bullets: unknown methods are no-ops + one `[amplify/2d]` warning; `fx.flash()` added (platformer crash → 6).
- Error boundary is English for games; React-caught crashes (`__AMPLIFY_CRASH__`) and API misses are hard QA failures → repair round.
- `wantsGame` detects shmup/bullet-hell/match-3/kart/roguelike/metroidvania.
- Staged codegen: per-stage size budget + length-specific half-size retry (runaway 40k-token answers cost ~10 min each).
- `scripts/game-bench.mts` mirrors the worker (game design + QA + one repair round) and reports first→final score.
- Root cause of the 33–40 min builds: reasoning is mandatory on Claude via OpenRouter and counts against max_tokens, so long stages ended with finish_reason "length". Codegen now sends `reasoning: { max_tokens: 6000 }` for anthropic/google models and max_tokens 48k.
- Benchmark #2 (2026-10-14-23-32, design + one repair round): mean 3.8 → 5.8; pass 0.4 → 0.6, and 1.0 with the corrected fps gate (headless desktop is fill-rate bound — hard fps failure now needs the phone pass < 10 fps too). Scores: platformer 6, topdown 5→6 (auto-repaired crash), shmup 6, match-3 6, racer 5.
- Open: staged builds still take 25–37 min (platformer/topdown/shmup) vs 2–3 min single-shot (match-3/racer) because world/combat stages still hit length stops and 6-min stream timeouts. Length stops now log completion/reasoning tokens + chars for the next pass.

## Phase 98 / 98b — quality loop toward 10/10
- Bench now runs the real 2D art pass (buildGame2dArt, shared with the worker).
- improveWithQa: repair (hard issues) → polish (score < 8) rounds, keeps the best version, max 2 rounds; used by worker and bench.
- Staged games: core → world | combat | audio in parallel → gameplay (STAGED_PARALLEL=0 disables).
- Bench #3 (2026-10-15-00-44): platformer 6, topdown 3→7, match3 3→6, shmup 8, racer 3 (OpenRouter credit cut-off mid-run). Mean ≈ 6.0 vs 3.8 in bench #2.
- 98b root cause of slow/length-stopped stages: OpenRouter ignores `reasoning.max_tokens` on claude-sonnet-5.5 (2k budget → 11.7k thinking, finish "length"); `effort: "low"` → ~0 thinking tokens, 3× faster, 3× cheaper. Codegen now sends `{ effort: "low", exclude: true }`.

## Phase 99 — polish pass sees the game + genre surfaces
- QA polish/repair edits now receive the reviewer's screenshots (play, mobile, title) as image parts (vision models only: Claude/Gemini/GPT; text-only for others).
- 2D art pass generates one genre-aware tileable surface (track / board / floor / ground) in the sprite style; the 2D prompt makes it mandatory (no flat playfield fills) plus clarity (rim/outline + shadow) and full-frame rules.
- Benchmark bug found: game-bench used the generic chain (gemini-3.8-flash first) instead of the production game chain (Sonnet 5.5 first). Bench #5 match3/racer + every bench polish round were therefore flash-built and not representative; fixed (GAME_DEPS = resolveModelsForChoice(null, env, true)).

## Phase 100 — fast mode-7 + honest QA frame rates
- drawMode7 is now a software pixel buffer: floor texels cached per image (WeakMap), capped at 1024 px with a scale factor, rendered into a 400 px (256 lowPower) buffer and blitted once; pattern fallback + English warning when the texture is tainted. New drawMode7Sky (rotating horizon strip).
- Root cause of the 13–16 fps racer readings: QA Chromium rasterised 2D canvas through SwiftShader. QA browser now uses --disable-accelerated-2d-canvas (CPU Skia for 2D, SwiftShader kept for WebGL). Racer: 15.8 → 60 fps desktop / 60 mobile.
- RUNTIME_VERSION 60. server/phase100.test.ts.

## Phase 101 — phone title screens + mode-7 scenery
- QA phone pass now taps with Input.synthesizeTapGesture (touch + synthesized click), records mobileStarted, and flags mobileStartOffscreen when the Start button sits outside 844×390 (then scrolls it into view so the run continues). Found in racer + match3: the hero title overflows a landscape phone.
- Game rules: menu/game-over screens must fit 844×390 without scrolling (clamp() type, @media (max-height: 500px)).
- Runtime: drawMode7Billboards (project, cull, far→near sort, bottom-anchored, distance fade) + mode7Scatter (seeded roadside scenery along a track polyline). 2D racing guidance makes sky + scenery mandatory; the 2D art planner reserves two roadside "prop" sprites for racing games.
- RUNTIME_VERSION 61; server/phase101.test.ts; server/zz-* ignored.

## Phase 101b — QA phone tap fix + seamless mode-7 sky (runtime v62)
- Root cause of "tap on the title did not start the game" false negatives: in headless Chrome `Input.synthesizeTapGesture`
  delivers pointer/touch events but never the follow-up click (verified on a bare `<button onclick>`). Phone taps now use
  `Input.dispatchTouchEvent` (touchstart → 80 ms → touchend), which produces the click like a real phone.
  Bench #8 racer re-QA: hard 0, mobileStarted true, 60/60 fps.
- `drawMode7Sky` mirrors alternate panorama copies by default (`mirror: false` to opt out): AI skies are rarely seamless.
- Dev note: after editing server files wait ~20 s before running QA (tsx watch restart raced the page load and produced
  bogus "reading 'react'" errors).

## Phase 102 — engine fixes from bench #9 (runtime v63)
- Parallax: mirrored seamless tiles + feathered top edge; new drawParallaxV (vertical shmup/runner backgrounds).
- Atlas puppets get a default dark outline (outline/outlineAlpha, false = off) so characters separate from busy backgrounds.
- drawMode7: horizonBlend/horizonColor haze band (default colour = texture average).
- hudInsets(stage, elements) + fitGrid({ avoid, left, right }): boards never sit under HTML HUD/touch buttons.
- Bullet pool draws from cached glow sprites (no per-bullet gradients).
- Adaptive resolution in createStage2D: CPU profile showed JS 99 % idle, raster-bound; below ~45 fps the internal resolution steps down (min 0.6) and stage.lowPower turns on (now a live getter). Shmup QA 30/28 fps → 55/42; FÚÞARK unchanged (46/43).

## Phase 103 — engine polish from bench #10 (runtime v64)
- Canvas safety net: arc/ellipse/arcTo/roundRect radii, radial gradients, addColorStop and drawImage are clamped instead of throwing IndexSizeError (one warning per call type).
- Procedural puppets get the same default contrast outline as atlas puppets.
- drawTilemap: colour-only tiles get a cached seamless grain (soft-light) + soft bevel on exposed edges; `procedural: false` opts out. Cost only at chunk bake.
- drawMode7 horizon band defaults to the bottom colour of the sky drawn by drawMode7Sky (wider band), so floor/sky meet as haze, not a cut line.
- Re-QA of bench #10 games: racer 58.6/58.9 fps, platformer 54/56 fps, no hard failures; remaining reviewer notes are game-level (track contrast, player contrast).

## Phase 104 — 3D backdrops behind 2D + legibility rules (runtime v65)
- `createThreeBackdrop(THREE, stage, { preset, view, speed, palette, dim, coverage })` in `@amplify/game/2d`: a real low-res three.js scene drawn full-screen behind 2D gameplay. Presets: mountains, forest, ocean, cave, space, aurora; views "side" (true depth parallax with stage.camera.x, seamless wrap) and "up" (top-down flight, height-coloured terrain/sea). Low-power: 0.35 res + every 2nd frame; no WebGL → gradient.
- GAME_RULES_2D: LÆSILEIKI rule (track lighter than surroundings, player always clearest, racers have colliding walls, enemy colours distinct, HUD on dark panel).
- gameGenres: BACKDROP_HINTS_2D appended to 2D guidance per genre.

## Phase 105 — PayPal credit checkout (Stripe does not onboard Iceland-registered businesses)
- server/paypal.ts: Orders v2 create (server-priced EUR, custom_id = buyer) → approve on paypal.com → return `/inneign?pp=1&token=<order>` → capture with idempotent PayPal-Request-Id → amount/currency/buyer check → markPaid + ledger grant (`paypal:<order>`) in one transaction.
- Webhook `/api/paypal/webhook` (raw body, verify-webhook-signature, webhook id from PAYPAL_WEBHOOK_ID or auto-lookup), events recorded `paypal:<event>`; refunds/reversals logged for manual review.
- Packs carry `priceEurCents` (34,90 / 99,00 / 239,00 €) because PayPal does not settle ISK; ISK list price kept for history.
- billing.packs shows PayPal only when PayPal accepts the keys (`isPaypalUsable`, 5-min cache). Credits page: PayPal primary, Stripe card button only when Stripe is configured.
- Secrets: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_ENV (live|sandbox).

## Phase 105b — On-page PayPal checkout, Stripe removed from UI
- PayPal JS SDK Smart Buttons on /inneign: PayPal wallet (overlay) + Debit/Credit Card inline guest form (no PayPal login).
- Embedded orders: no payment_source; server-priced EUR; capture via paypalConfirm; INSTRUMENT_DECLINED -> declined + actions.restart, fresh capture PayPal-Request-Id per retry.
- billing.packs exposes public paypalClientId; redirect checkout kept as fallback when SDK fails.
- Stripe removed from UI: Credits PayPal-only (EUR first, ISK approx), /greidslur shows 'moving to PayPal' (sidebar link hidden), samstarf.html, Economics labels + PayPal fee defaults 3.4% + 50 kr.
- Still on Stripe server-side: app payments (Stripe Connect) and white-label tenant credit sales — next phase: PayPal for those.

## Phase 106 — Telegram Mini Apps + Telegram Stars (runtime v66)
- Every published game is playable in Telegram: t.me/Amplifygamebot?start=<slug> → bot replies with a web_app button → /tg/<slug> (full-screen player, noindex).
- `telegram` in @amplify/sdk: ready/available/user/haptic/shop/buy/owned/share/close; safe no-ops outside Telegram.
- Prices only from the published version's `src/shop.json` (only JSON file allowed in projects). Invoices in XTR via createInvoiceLink; pre_checkout validated (row, user, amount, currency); successful_payment marks paid once (unique charge id); refunds tracked. Table telegram_purchases (migration 0033).
- initData HMAC verification (timing-safe, 24 h max age); webhook authenticated by secret_token derived from the bot token.
- Prompt: TELEGRAM_GAME_RULES added to 2D and 3D game prompts. Tests: server/phase106.test.ts.

## Phase 107 — Live Telegram Stars demo in Rune Cascade + bench leaderboard fix
- Rune Cascade v2 (project 57): src/shop.json with "+5 Moves" (10 Stars, consumable, offered on a loss, max 3 per attempt) and "Gilded Runes" (25 Stars, cosmetic gold board frame, restored via telegram.owned()). Haptics on swap/win/loss and "Share score" inside Telegram; outside Telegram the game is unchanged.
- Verified on production with a simulated, correctly signed Telegram WebApp: context → shop → buy → server-created XTR invoice link → openInvoice.
- Fixed: the five bench games (53–57) had specs whose pages referenced FÚÞARK entities, so appSpecSchema failed and leaderboards/score saving never worked. All versions now have overview + "Stigatafla" (leikstig) pages; publicList and sharedSubmit verified.

## Phase 108 — Amplify Game Studio in Telegram (English, 2D, Stars credits)
- /tg/studio Mini App: sign in with Telegram (verified initData → `tg_<id>` account, no free credits), composer with genres/ideas, your games, build progress, play, free auto-fix, paid changes, publish + share.
- Credits via Telegram Stars (payload `tc:<id>`; granted once on successful_payment, revoked on refund). Packs in shared/telegramStudio.ts.
- Bot: menu button "Studio", /studio, /start studio, "Build your own game" under /games.
- Admin: Telegram Game Studio card on the economics page (Stars revenue vs AI cost) to validate pricing.

## Phase 109 — per-build AI cost cap
- `UsageMeter(limitUsd)` enforces a cap before every model call (stops when spent ≥ cap or spent + average call > cap × 1.1); `BuildBudgetError` is a non-retryable CodegenModelError tagged `[budget-cap]`, so fallback/retry loops end without new spend and the build is refunded.
- Caps (`shared/telegramStudio.ts`): Telegram Studio create $1.50, edit $0.60, fix $0.40; all other builds $8 safety cap. QA polish rounds are skipped after 70 % of the cap.
- Studio shows an English "idea too big — refunded, try a smaller version" message for capped builds.
- Measured 21 d: capped create avg $0.32 (was $0.67, max $4.37). Expected cost per Studio game ≈ $0.72 incl. fixes/failures/fees; worst case ≈ $2.87.

## Phase 110 — Telegram growth loops + revenue for our own games
- Studio Stars packs repriced to 250 / 600 / 1750 Stars (single / creator / studio).
- `telegram_referrals` (migration 0035): first touch wins; inviter earns `TELEGRAM_REFERRAL_BONUS` (3) credits once, when the friend's first Studio pack is paid (idempotent ledger key `tg-ref:<id>`). Self-invites and existing users are ignored.
- Start payloads `<slug|studio>__r<telegramId>__s<score>` (≤64 chars) — bot `/start` opens the game with `?ref=&beat=` and a "Build your own game" button.
- `/api/telegram/share` → Bot API `savePreparedInlineMessage` → `WebApp.shareMessage` rich card (og.jpg + "Beat this score"); falls back to t.me/share/url. `/api/telegram/referral` records game referrals. Per-IP limiter 30/10 min.
- Runtime `telegram.share(text, { score })`, `story()`, `challenge()`, `adsAvailable()`, `rewardedAd()` (AdsGram, only when `ADSGRAM_BLOCK_ID` is set), `addToHomeScreen()`.
- Studio: "Invite friends, earn credits" card with counts. Codegen rules tell games to add Challenge friends / Post to story / opt-in rewarded ads.

## Phase 111 — Telegram chat leaderboards + Main Mini App launch (runtime v67)
- telegram_chat_scores (slug, chat_instance, user) keeps best score + plays; /api/telegram/chat-board and /chat-score (signed initData, chat_type sender = no board).
- Runtime: telegram.chatBoard(), telegram.submitChatScore(score) → { inChat, entries, players, myRank, passed[] }.
- /tg/launch = Main Mini App entry (t.me/Amplifygamebot?startapp=<slug>__r<ref>__s<beat>) → routes client-side to /tg/:slug or /tg/studio.
- botLinkMode(): share links use startapp when getMe.has_main_web_app, else ?start=.
- Codegen rule (TELEGRAM_GAME_RULES 'Spjallkeppni'); 5 bench games get a 'This chat' panel on game over.

## Phase 112 — Telegram inline mode + Mini App Store assets
- server/telegramInline.ts: inline_query → photo cards (og.jpg) with referral Play links (Direct Link app) + Build-your-own Studio card; is_personal, cache 120s, max 20.
- Webhook allowed_updates += inline_query; configureTelegramBot re-run after deploy.
- 5 portrait 1080x1920 preview cards from real prod gameplay (tg-assets/previews), 640x360 bot/app photo at /telegram-amplify-games.jpg.
- User: BotFather /setinline (placeholder 'Search games…'), set Main Mini App (URL https://amplify.is/tg/launch), upload previews.

## Phase 113 — gameplay playtest bot (runtime v68)
- `qaReport({ state, score, player, alive, onPath })` in @amplify/game/2d writes telemetry to window.__AMPLIFY_QA_STATE__ (sampled every 100 ms).
- GAME_RULES_2D: SPILUNARMÆLING (SKYLDA) — games call qaReport every frame.
- server/gameQa/gameplay.ts analyzeGameplay(): idle baseline + hold Right/Left/Up probes + 8–14 s scripted play.
  - hard: movement keys do not move the player; off track/path >= 35% of the run.
  - polish issues: game over < 8 s, score never changes, off-track drift 15–35%, missing qaReport.
  - screenshot diffs are a reviewer fact only (too coarse for small sprites).
- Validated live on 3 probe games (good / frozen / offtrack): all classified correctly.
- Bench #11 (21:29): pass 5/5 (was 4/5), mean 6.4 (was 6.0); bot caught topdown frozen movement + racer 38% off-track, both repaired. Fix: no 'score never changed' issue for puzzle games without player position.

## Phase 114 — Tripo cost metering + animated bench
- tripoImageToModelUsd(): 30 credits = $0.30 per textured mesh (Tripo list price).
- UsageMeter.externalUsd: Tripo spend counts toward the per-build cap; meshes get 40% of the cap (Studio create → 2 characters, web → 3).
- Tripo rows logged in ai_usage_events (category visual, provider tripo).
- game-bench: BENCH_ANIMATED=1 adds animated characters and records animated/tripoUsd/artSec.

## Phase 115 — playtest bot: start detection + reset-loop diagnosis
- FIND_START: [data-start], wider words (engage/launch/deploy/sortie…), lone primary button only in the first round (FIND_START_STRICT afterwards).
- gameplay.ts diagnoses WHY input fails: stuck in menu / gated / snapping back to spawn (reset useEffect re-running because of inline callbacks in deps).
- Rules: <button data-start>, start never waits on audio/assets, reset effects depend on [runId] only (callbacks in a ref).
- Verified on bench #12 shmup: original → diagnosis; deps fixed → moved 396, score 963, no hard issues.

## Phase 117 — FÚÞARK 2D Survivors (runtime v69)
- Project: 51 (`futhark-2d`) — replaces 5-page story app with playable survivors-like game
- Local co-op (2 players, 1 keyboard); online co-op deferred to Phase 130 (server + WebSocket)
- Save mid-run via "Checkpoint Raven" power-up (Hrímgrímnir phase 2 drop); LocalStorage + IndexedDB
- Runtime additions (close doc/impl gap): createPlayerStats, createStyleMeter, createAugmentDeck, createOverdrive, createWeaponRig, createRoomSession(local), createRunSave
- F-U-Þ-A-R-K rune unlocks (ᚠᚢᚦᚨᚱᚲᚺᛁᛏ); 3 multi-phase bosses (Níðhöggr, Hrímgrímnir, Surtr's Herald)
- ÓÐR meter (Þræll → Karl → Drengr → Berserkr → Einherji)
- Steam export stretch: npm run export:steam with greenworks stub + SteamworksAppId 2631460
- Shop items fixed-price runes ("Second Wind" / "ÓÐR Surge"); no loot boxes
- Rewarded continue web-only (AdsGram gated by `!window.Telegram?.WebApp`)
- Phase 130 (deferred): online co-op, cloud saves

## Phase 117-B — FÚÞARK 2D survivors game (runtime v69)
- Project 51 (`futhark-2d`) replaces 5-page sequence with single page: survivors-like game
- 9 escalating nights on Yggdrasil; survivor fights endlessly until dawn timer or death
- 9 Elder Futhark runes (F-U-Þ-A-R-K-H-I-T) cast on hotkeys 1–9 with cooldowns
- 3 enemy types (draugr/helhound/jötunn) and 3 multi-phase bosses (N3 Níðhöggr / N6 Hrímgrímnir / N9 Surtr's Herald)
- Local co-op (P1 WASD, P2 Arrows+Enter), Checkpoint Raven (save mid-run), Berserkergangr Overdrive
- Style rank meter ÓÐR (Þræll → Karl → Drengr → Berserkr → Einherji), augments deck, weapon rig, run save (localStorage)
- Shop: fixed-price currency packs, no loot boxes, no real-money RNG, no ads (Telegram rules)
- Critical bug found & fixed: App.tsx drew on `stage.world.ctx` (undefined — Proxy no-op) → all gameplay rendered blank. Now uses `stage.begin()` + `stage.world(draw => ...)` pattern
- /share/futhark-2d live, version+1 published

## Phase 118 — FÚÞARK 2D mobile playability (runtime v70)
- Touch detection fallback: show controls whenever viewport is phone-sized, not just `(pointer: coarse)` (headless browsers report coarse=false).
- Joystick + ATTACK + JUMP + BERSERK + 9 RUNE quick-bar visible on portrait and landscape phones.
- Local co-op share canvas (WASD + Arrows + Space) — touch shows player-1 controls only.
- RUNTIME_VERSION bumped to 70.
- Published as project 51 v21.
