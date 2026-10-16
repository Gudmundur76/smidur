
## Phase 13 — Design Engine v1

- [x] `appSpec` inniheldur backward-compatible `designSystem` contract með íslensku locale og leyfðu component registry.
- [x] Theme contract styður `Amplify Nordic`, `Warm Ember` og `Editorial Ink` með tokens fyrir background, surface, text, accent, border, radius og shadow.
- [x] Generated renderer les aðeins theme tokens og registry úr Design Engine; óþekkt theme/component gildi hafnað af Zod.
- [x] Generated preview hefur theme switcher án þess að breyta persisted version eða Neon data.
- [x] Legacy app-specs fá sjálfgefið `amplify-nordic` og íslenskt locale við parse.
- [x] Component registry sýnir hvaða byggingareiningar generated app má nota.
- [x] UX Planner og Injector nota prompt-aware theme/component val við draft og version persistence.
- [x] Typecheck, 21 tests, build, health/routes og browser preview staðfest eftir implementation; Warm Ember var valið í authenticated preview.

## Phase 14 — LLM-powered UX Planner og Design System Injector

- [x] `ai.suggest` skilar deterministic plan strax og reynir síðan structured Manus LLM refinement með Zod validation, `gpt-5-mini` sjálfgefnu modeli og deterministic fallback ef planner svarar ekki.
- [x] `designPlan` er bundið við signed suggestion token með prompt-, suggestion- og owner-hash; `createDraft` og `createVersion` hafna breyttu eða ósamræmdu planner payload.
- [x] Home og ProjectPreview senda `designPlan` áfram í draft/version persistence.
- [x] Server-side persistence notar sannreynt LLM plan þegar það er til og legacy flows nota áfram deterministic fallback.
- [x] Full validation staðfest: `pnpm check`, 22 tests og `pnpm build`.

## Phase 15 — Amplify Visual Kit MVP

- [x] `visualKit` er backward-compatible hluti af `appSpec` með allowlisted asset roles, template IDs, crop contract og default empty state.
- [x] Design Engine injection býr til deterministic visual-kit plan úr sama `DesignPlan` og varðveitir íslenskt locale, theme og palette constraints.
- [x] Workspace sýnir íslenska Visual Kit yfirsýn með fyrstu sex template directions, asset roles og skýru „Koma fljótlega“ ástandi þar til generation endpoint er tilbúið.
- [x] Engin gallery-mynd eða einkagögn eru notuð í production; næsta generation-skref verður server-side Manus Service API með storage, rate limit og credit gate.
- [x] `pnpm check`, 22 tests, build og routes manifest staðfest.

## Phase 15.1 — Server-side Visual Asset Generation

- [x] Protected `visualAssets.generate` mutation sannreynir project access og leyfir aðeins allowlisted template IDs.
- [x] Myndagerð keyrir server-side í gegnum Manus ImageService og notar current model catalog; browser fær aldrei Manus API key eða temporary URL.
- [x] 8 credits eru reserve-uð atomically áður en external generation hefst; failed generation/storage fær refund og skýrt íslenskt villuboð.
- [x] Generated image bytes eru vistuð í managed storage og stable `/manus-storage/...` slóð vistuð í current `project_versions.spec.visualKit.assets`.
- [x] Workspace getur ræst generation fyrir valið template, sýnir pending/error state og birtir vistaðar thumbnails eftir success.
- [x] Sérstakt Visual Kit rate limit leyfir að hámarki 3 generation köll á user á mínútu.

## Phase 15.2 — Visual Asset Gallery

- [x] Workspace sýnir virk generated assets í gallery með íslensku role label og valdi asset.
- [x] Valda assetið sýnir desktop og mobile crop preview ásamt variation budget og text-safe contract.
- [x] Protected archive mutation setur `archived: true` í persisted appSpec án þess að eyða storage object eða endurgreiða credits.
- [x] Eldri Visual Kit specs parse-a áfram með `archived: false` default og archived assets eru ekki sýnd í virkri gallery.

## Phase 16 — Production Build authentication fix

- [x] Production Build-flæði greint: `ai.suggest` er protected og óinnskráðir notendur fengu almennt villuboð; production logs sýndu `Missing session cookie`.
- [x] Global tRPC auth redirect styður bæði `UNAUTHORIZED` error code og eldri exact message.
- [x] Home sýnir skýrt íslenskt skilaboð um að innskráning sé nauðsynleg þegar Build er ræst án session.
- [x] `pnpm check`, `pnpm build` og `git diff --check` staðfest.

## Phase 17 — Kóðayfirferð: security, production og viðhald

- [x] AI/provider-köll nota safe JSON parsing, model binding, timeout handling og server-side logs án provider error leakage.
- [x] Credit ledger notar gagnagrunns-idempotency, non-zero CHECK constraint og owner-scoped PostgreSQL advisory lock í build/version transaction.
- [x] `DATABASE_URL` er staðfest við startup; `db:generate` og `db:migrate` eru aðskilin og ledger migration er varðveitt sem `0009`.
- [x] Express felur `x-powered-by`, takmarkar JSON body við 100 KB, setur MIME/referrer headers og hafnar óleyfilegum browser origins á state-changing tRPC requests án þess að brjóta Cloud Preview iframe.
- [x] Production Docker image er multi-stage, non-root, production-only dependencies og healthcheck; Vite source-location plugin er serve-only.
- [x] ErrorBoundary sýnir íslenskt notendaskilaboð og stack aðeins í development; Google Fonts voru fjarlægð fyrir self-hosted Fraunces/Manrope.
- [x] Ónotaðar AWS/mysql2/template dependencies voru fjarlægðar, runtime dependencies uppfærðar og Node engine skilgreint.
- [x] Home copy er íslenskari, málfræðivilla leiðrétt og gervi-forskoðun óvirk þar til raunveruleg preview-aðgerð er tilbúin.
- [x] Home notar raunverulegan dag, auth-notanda og credit query, prompt hámark, `aria-live`, `aria-busy`, `aria-pressed`, Escape fyrir mobile drawer og test-skrár eru nú með í TypeScript check.
- [ ] Eftir er að klára fulla dependency-audit remediation fyrir transitive Better Auth/Recharts advisory warnings og endurskipuleggja Home í smærri component-skrár; það er skráð sem næsti viðhaldsáfangi vegna þess að það breytir ekki öryggiscontractinu.

## Phase 18 — Production deployment recovery

- [x] Production bundle var skoðað eftir container error og `@builder.io/vite-plugin-jsx-loc` fannst í dist vegna static-analyzable dev-only Vite import.
- [x] Dev-only Vite import er nú variable dynamic import; production `dist/index.js` inniheldur hvorki plugin package né jsx-loc.
- [x] Ónotaður JSX source-location pakki og direct `pnpm` dev dependency voru fjarlægð; Drizzle ORM uppfært í 0.45.3.
- [x] `proxy-addr` critical advisory er pinned í 2.0.8 í `pnpm-workspace.yaml` án Express major upgrade.
- [ ] Production `DATABASE_URL` þarf að vera samþykkt í secure secret-korti áður en serverinn getur ræst í deployment.

## Phase 19 — Private Beta Readiness

- [x] Production `DATABASE_URL` samþykkt í secure korti; deployment `cb36a54` birt og `/api/health` + `/` skila 200.
- [x] Ónotaður template-kóði fjarlægður (ComponentShowcase, AIChatBox, Map, ManusDialog, DashboardLayout(+Skeleton), ui/chart) ásamt `streamdown`, `recharts`, `@types/google.maps`.
- [x] Vitest 4.1.11, Vite 7.3.7, drizzle-kit 0.31.11; overrides `proxy-addr 2.0.8`, `mysql2 ^3.24.5`, `@esbuild-kit/core-utils>esbuild ^0.25.4`; `pnpm security:audit` skilar 0 veikleikum (áður 4 critical / 8 high / 38 moderate / 7 low).
- [x] `/api/health/ready` staðfestir Neon tengingu með `select 1` og 3 sek timeout; skilar 503 án innri villuupplýsinga ef DB svarar ekki. (Staðfest: `{"status":"ready","database":"ok"}` application/json, no-store.)
- [x] Beta-ábendingar: `beta_feedback` tafla (flokkur bug/idea/question/other, skilaboð 5–2000 stafir, pagePath, valfrjálst projectId með aðgangsathugun, status new/reviewed), protected `feedback.submit` með rate limit 5 á 10 mín, owner notification best-effort, `admin.feedback` listi.
- [x] Home brotin í smærri componenta (`components/home/*`, `FeedbackDialog`); óinnskráðir gestir sjá landing með „Skrá inn“ í stað sjálfvirkrar redirect; gervihnappar (Innsýn, Stillingar, bjalla) fjarlægðir; feedback-dialog aðgengilegur úr Home og Workspace.
- [x] Migration `0010_bored_salo` búin til með drizzle-kit og keyrð á Neon (11 migrations skráðar; FK, indexar og `beta_feedback_message_length` check staðfest).
- [x] Credit-kostnaður kemur úr `shared/const` (`BUILD_COST_CREDITS`, `VISUAL_ASSET_COST_CREDITS`) í server, Home, Workspace og ProjectPreview.
- [x] Vistun tillögu notar promptið sem tillagan var undirrituð með (ekki breyttan texta í reitnum), svo token-staðfesting bregst ekki eftir breytingu.
- [x] Feedback regression-próf (validation, protocol-relative pagePath hafnað, rate limit, tilkynning, UNAUTHORIZED/FORBIDDEN mörk); `pnpm check`, 32/32 próf og `pnpm build` standast.
- [x] Production smoke test (innskráður eigandi á `smidur-ontgpr4b.manus.space`): Byggja → Smiðsgreind tillaga með UX skipuleggjara „Amplify Norðurljós“ → „Nota þessa tillögu“ → verkefni `/projects/5` vistað í Neon („Staðfest af þjóni“), inneignir 40 → 34 (6 dregnar einu sinni).
- [x] Óháð lesyfirferð: innskráning úr FeedbackDialog varðveitir nú prompt (sama `login` og Home); `notifyOwner` fær 5 sek `AbortSignal.timeout` svo hangandi tilkynning stöðvar ekki feedback-svar (regression-próf `server/notification.test.ts`); síðasti harðkóðaði `{6}` í Workspace notar `BUILD_COST_CREDITS`.
- [x] Workspace íslenskað (Vinnusvæði, Sniðmát, Uppkast, Atvikaskrá/Virkni, Teymi/Samstarfsfólk, hlutverk Eigandi/Ritstjóri/Lesandi, boðskóði, Auðkenni, Neon-aðgangur); `pnpm check`, 34/34 próf og `pnpm build` standast.
- [ ] Sérsniðið lén `amplify.is` (krefst DNS-færslna hjá lénaskráningaraðila notanda).

## BUG-020 — `ai.suggest` mutation skilaði „Smiðsgreind skilaði engu svari“
- [x] Greining: `gpt-5-mini` er reasoning-líkan; `max_tokens: 900` lét reasoning éta allt rýmið (live proxy: `finish_reason=length`, 896/896 reasoning tokens, 0 stafir). UX-skipuleggjarinn (`max_tokens: 500`) féll sama hátt hljóðlaust í deterministic fallback.
- [x] Lagfæring: bæði köll nota `max_completion_tokens` (4000 / 2000) og `reasoning: { effort: "low" }`; `finish_reason` er skráð þegar svar er tómt.
- [x] RED → GREEN: 2 ný regression-próf í `server/ai.test.ts` brugðust fyrir lagfæringu og standast eftir; 36/36 próf, typecheck og build standast; live `generateBuildSuggestion` skilaði 2121 og 1851 stöfum.

## BUG-021 — „Skoða tillögu“ og fleiri hnappar í forskoðun gerðu ekkert
- **Orsök:** Hnappar fyrir spec-aðgerðir í `GeneratedAppRenderer` (`dynamic-action` og haus-hnappur) voru teiknaðir án `onClick`. Sjálfgefna spec-ið (`server/design.ts`) gefur öllum verkefnum sem eru ekki bókunarkerfi aðgerðina `review` / „Skoða tillögu“, svo villan hitti flest verkefni. Sama gilti um „Aðstoð“, „Skoða tillögu“/„Breyta prompti“ í GenericApp og ýmsa hnappa í bókunar-sýnidæminu.
- [x] `shared/appActions.ts`: hreinn resolver sem varpar spec-aðgerð á navigate / openCreate / viewSuggestion / describe, með 7 regression-prófum (`server/app-actions.test.ts`).
- [x] Allar spec-aðgerðir í GeneratedAppRenderer keyrðar í gegnum resolverinn; „create“ opnar nýja-færslu-formið á réttri gagnasíðu; óþekktar aðgerðir sýna íslenska tilkynningu með „Lýsa aðgerðinni“ í stað þess að gera ekkert.
- [x] ProjectPreview: tillögugluggi (Radix Dialog) sem sýnir alla AI-tillöguna með „Fínstilla með prompti“; „Aðstoð“ opnar FeedbackDialog; hnappar í bókunar-sýnidæminu (Nýr tími, dagaflakk, Skoða greiningu, Stofna nýjan tíma) virka.
- [x] Sýnilegur enskur texti í forskoðun íslenskaður; fölsk „Færslur“-tala (fjöldi reita + 2) leyst af hólmi með raunverulegum fjölda síðna og aðgerða.
- [x] Staðfest: engir `<button>` án `onClick` í ProjectPreview/GeneratedAppRenderer; `pnpm check`, 43/43 próf og `pnpm build` standast; Cloud Preview á verkefni 6 opnar tillöguna og prompt-ritilinn.

## BUG-022 — Innskráning hafnað: „redirect_uri domain 'smidur-ontgpr4b.manus.space.' not allowed“
- **Orsök:** Síðan var opnuð á host með punkti aftast (`manus.space.` — punkturinn fylgdi slóð í spjallskilaboðum). `startLogin` bjó til `redirect_uri` beint úr `window.location.origin`, svo OAuth hafnaði léninu. Slíkur host er líka sérstakur origin fyrir cookies.
- [x] `shared/canonicalHost.ts`: `canonicalUrlFor` / `canonicalOrigin` fjarlægja punkt(a) aftast í hostname og halda slóð, query, hash og port; 6 regression-próf í `server/canonical-host.test.ts`.
- [x] `client/src/main.tsx`: skiptir yfir á réttan host (`location.replace`) áður en appið teiknast, svo engin fyrirspurn eða innskráning hefst á röngum host.
- [x] `startLogin`: skiptir fyrst um host ef þarf og notar alltaf `canonicalOrigin` í `redirect_uri`; opinberi hlekkurinn í ProjectPreview notar líka host án punkts.
- [x] `pnpm check`, 49/49 próf og `pnpm build` standast.
- [x] Staðfest í production: `https://smidur-ontgpr4b.manus.space./` flyst sjálfkrafa á `https://smidur-ontgpr4b.manus.space/` og núverandi session þekkist strax.

## BUG-023 — Dagsetningar birtust á ensku („October 6, 2026“, „Oct 6“)
- **Orsök:** Kóðinn notaði `Intl.DateTimeFormat("is-IS")`, en vafrar án íslenskra ICU-gagna (t.d. sumir Chromium-buildar og Android WebView) falla hljóðlaust aftur í `en-US` (`supportedLocalesOf(["is-IS"])` skilaði `[]`).
- [x] `shared/icelandicDate.ts`: föst íslensk snið (`6. október 2026`, `6. okt.`, `þriðjudagur, 6. október`, `6. okt. 2026, kl. 09:05`) óháð staðargögnum vafrans; 6 regression-próf í `server/icelandic-date.test.ts`.
- [x] Öllum 6 `Intl.DateTimeFormat`-sniðum í client skipt út (Home, Workspace, ProjectPreview, GeneratedAppRenderer); `pnpm check`, 55/55 próf og `pnpm build` standast.

## Phase 20 — Raunveruleg bygging: tillaga → síður, kaflar og gögn
- **Greining (BUG-024):** „Vefsíða fyrir íslenska arkitektastofu“ (verkefni 7) vistaðist með `spec.appType: generic`, einni „Yfirlit“-síðu og `entities: []` (DB-dálkurinn `appType` sagði samt „booking“ því „tíma“ passaði við regex). `createGeneratedAppSpec` skilar föstu sniðmáti og les aldrei innihald AI-tillögunnar, svo engin síða var byggð. Notandi skrifaði „Ánægður með tillögu“ í prompt-ritilinn, sem bjó til útgáfu 2 um ótengt kerfi (vantar skýrt byggja-skref).
- [x] AppSpec (afturvirkt): `appType` fær `website`; síða fær layout `landing` + valfrjálsa `sections` (hero, features, gallery, team, stats, text, cta, contact→entity); `designPlanSchema.appType` líka.
- [x] `server/architect.ts`: LLM „App Architect“ (JSON, Zod-staðfest) breytir sannreyndu prompt + tillögu í síður/kafla/entities/navigation/actions + stutt verkefnisheiti; deterministic fallback byggir alvöru vefsíðu (Forsíða, Verkefni, Þjónusta, Um okkur, Samband) eða gagnaapp.
- [x] Kallað server-side í `createDraft`/`createVersion` eftir token-staðfestingu og inneignar-forathugun, utan DB-færslu; DB notar tilbúið spec; „Nýtt verkefni“ víkur fyrir heiti frá arkitekt.
- [x] `projects.rebuild`: endurbyggir úr vistuðu prompt + tillögu; gjaldfrjálst fyrir eldri spec án kafla (villan var okkar).
- [x] Renderer: vefsíðu-skel (toppvalmynd, kaflar, fótur); contact-kafli vistar fyrirspurn sem entity record; „Byggja síðuna“ hnappur á eldri spec.
- [x] Próf + check/test/build + production-prófun á verkefni 7.
- [x] Evidence (Cloud Preview, verkefni 7): „Byggja síðurnar“ bjó til útgáfu 3 með 6 síðum (Forsíða, Verkefni, Þjónusta, Um okkur, Fréttir, Hafa samband), hero/þjónustu/verkefnasafn/tölfræði/CTA og fót; heiti varð „Arkitektastofan Íslands“; engin inneign dregin.
- [x] Evidence: fyrirspurnarform á „Hafa samband“ vistaði færslu í `project_entity_records` (projectId 7, entity `inquiry`) og sýndi „Takk fyrir!“. Prófunarfærslan er merkt „Prófun frá Amplify“ og má eyða.
- [x] Breytingabeiðnir í ritlinum eru settar saman við upprunalegu hugmyndina (`shared/changeRequest.ts`) svo stutt „já/samþykkt“ eyði ekki lýsingunni.
- [x] Vefsíðu-renderer notar container queries (`.site-root`), svo valmynd og kaflar aðlagast breidd forskoðunarrammans en ekki skjásins; valmyndarhnappar brotna ekki.
- [x] Validation: `pnpm check`, 14 prófaskrár / 67 próf, `pnpm build`, bundle án dev-plugins, `git diff --check`.

## Phase 21 — Kóðagerð (raunverulegur React-kóði)
- [x] Migration 0011 keyrð á Neon: `project_builds` (partial unique index: ein bygging í gangi á verkefni) + `project_versions.kind/files/bundle/css`.
- [x] `server/codegen/llm.ts` (claude-sonnet-4-6 → gemini-3-flash-preview varalíkan, 200 s timeout, `finish_reason=length` hafnað), `generate.ts` (create/edit, ein sjálfvirk compile-lagfæring), `worker.ts` (semaphore 3, villur skráðar + endurgreiddar).
- [x] db.ts: `startProjectBuild` (advisory lock, inneign í sömu færslu, stale > 10 mín fellt + endurgreitt, hámark 3 lagfæringar á útgáfu), `completeProjectBuild` (ný `kind='code'` útgáfa), `failProjectBuild` (endurgreiðsla einu sinni), `getLatestProjectBuild`, `getProjectCodeVersion`, `getProjectCodeFiles` (editor), `createPublicEntityRecord`; `listProjectVersions` skilar ekki files/bundle/css; opinber útgáfa skilar aldrei `files`.
- [x] Router: `buildStatus`, `codeBundle`, `codeSource`, `codeBuild` (6 inneignir), `codeEdit` (edit 6 / fix 0), `sharedSubmit` (public, rate limit 5/10 mín á gest+app, 60/10 mín á app); `createDraft` ræsir fyrstu kóðabygginguna (innifalin).
- [x] `client/src/components/code/CodeFrame.tsx` — sandbox iframe + postMessage brú.
- [ ] ProjectPreview: framvinda byggingar, CodeFrame fyrir kóðaútgáfur, „Laga villu“, „Byggja sem kóða“, breytingar með prompti → `codeEdit`, frumkóðasýn.
- [ ] Opinber síða (`/share/:slug`) keyrir kóðaútgáfu með `sharedSubmit`.
- [ ] Próf (startProjectBuild/fail/refund mörk, generate með mock-líkani, publicSubmit rate limit), validation, checkpoint, live prófun.
- [x] Client: `CodeBuildBanner` (framvinda/villa/CTA/keyrsluvilla), `CodeSourceDialog` (frumkóði, aðeins ritstjórar), `CodeFrame` tengdur í ProjectPreview; prompt-ritill notar `codeEdit` þegar núverandi útgáfa er kóði; „Laga villu · ókeypis“ sendir keyrsluvillu í `mode:"fix"`.
- [x] PublishedPreview keyrir kóðaútgáfur í sama ramma og sendir form í `projects.sharedSubmit` (rate limit á gest + app).
- [x] Öryggi: opinbera `projects.shared` skilar nú aðeins `{project:{name,publicSlug}, version:{version,kind,spec,bundle,css}}` — ekki `ownerOpenId`, prompt eða frumkóða.
- [x] `server/codegen.test.ts` (15 próf): þáttun/slóðavörn, esbuild allowlist og tree-shaking, CSP/sandbox/script-escape, ein lagfæringarumferð, varalíkan, non-retryable villur, formgagnahreinsun, opinbert rate limit. Alls 82/82 próf, typecheck og build standast; `dist/public/runtime/{vendor,tailwind}.js` fylgja build.
- [ ] Vafraprófun í Cloud Preview: Byggja sem kóða á verkefni 7 → keyrsla í ramma → form → Skoða kóða.

### Phase 21 — staða 2026-10-07 00:14
- [x] Fyrsta kóðabygging í Cloud Preview (build #1, verkefni 7) féll: Manus Service API svarar ÖLLUM líkönum `HTTP 412 {"code":9,"message":"your account has hit a usage exhausted"}` (kvóti appsins uppurinn; einnig `gpt-5-mini` sem Smiðsgreind notar). Endurgreiðsla staðfest í `credits_ledger` (`codebuild:1` −6, `codebuild-refund:1` +6).
- [x] `server/aiQuota.ts`: 412/"usage exhausted" → skýr íslensk skilaboð (`AI_QUOTA_MESSAGE`), kóðagerð reynir ekki varalíkan, Smiðsgreind skilar `PRECONDITION_FAILED`, eigandi látinn vita mest 1×/klst. Próf: codegen.test (+2), ai.test (+1).
- [x] Staðbundin sannprófun (`.tmp/run-build.mts`, sandbox-LLM í stað Service API, sömu DB-föll/prompt/þáttari/þýðandi): build #2 → **v4 kóðaútgáfa**, 10 skrár, þýddist í fyrstu umferð, 112 s. Teiknast í einangraða rammanum með Tailwind; leiðsögn „Hefja samtal“ → Hafa samband virkar.
- [ ] Production kóðagerð bíður þess að gervigreindarkvóti Manus-reikningsins verði endurnýjaður (reikningsmál — help.manus.im).
- [x] BUG-023: SPA fallback skilaði `index.html` með 200 fyrir týndar skrár (t.d. `/runtime/vendor.js`), svo ramminn hefði keyrt HTML sem JS. `isSpaRoute` sendir nú 404 fyrir slóðir með skráarendingu, `/api`, `/assets`, `/runtime`; `/assets` fær immutable cache. Próf: `server/static.test.ts`.

## Phase 22 — Inneignakaup með Stripe Checkout
- [x] Stripe sandbox virkjað (`integrations/stripe/enable`, revision 20); test-webhook = `<preview>/api/stripe/webhook`, `matches_current_preview: true`. Lyklar hlaðast í nýjar skeljar (Preview þarf endurræsingu).
- [x] `stripe@23.0.0` (API `2026-09-30.endive`) sem production dependency.
- [x] `shared/creditPacks.ts`: Grunnur 100/4.900 kr., Vöxtur 500/14.900 kr., Stofa 1.500/34.900 kr.; ISK sent sem krónur × 100.
- [x] Migration `0012_stiff_apocalypse`: `credit_purchases` (unique checkoutSessionId, status pending|paid|failed|expired) + `stripe_events` (PK eventId).
- [x] `server/billing.ts`: Checkout Session, webhook með hráum bytes, idempotent fulfillment (event-ID + ledger `stripe:<sessionId>`), server-side reconcile af eigin kaupum. Geymsla á bak við `BillingStore` (Drizzle í keyrslu, minni í prófum); `markPaid` = `UPDATE … WHERE status <> 'paid' RETURNING` í sömu færslu og ledger-innsetning.
- [x] tRPC `billing.packs/checkout/confirm/purchases`; webhook-route á undan `express.json`. Preview: ógild/engin undirritun → 400, óinnskráð checkout → 401, `packs.configured: true`.
- [x] `/inneign` síða: pakkar, staða eftir skil, kaupsaga; tenglar úr hliðarstiku og við ónóga inneign (miðlægur toast „Kaupa inneign“ á `PRECONDITION_FAILED` + inneign). Innskráning skilar notanda aftur á upphaflega slóð (`returnPath`, aðeins innri slóðir).
- [x] Próf + raunveruleg test-greiðsla með 4242-korti í Preview. `server/billing.test.ts` (17) + `return-path.test.ts` (2); alls 106 próf. E2E 2026-10-07: sérstakur prófnotandi, Grunnur 4.900 kr. → Stripe webhook → kaup `paid`, inneign nákvæmlega 100, ein ledger-færsla; endursending sama undirritaða atburðar → 200, inneign óbreytt. Prófgögn fjarlægð á eftir.
- [x] Óháð öryggisrýni: einn galli fannst (skilauppruni samþykkti alla `*.manus.space`/`*.manus.computer`) og var lagaður með nákvæmum upprunalista + prófum (19 billing-próf).
- [x] Framlegðarleki lagaður: „Laga villu“ (ókeypis, texti frá vafra) mátti keðja endalaust því hver lagfæring bjó til nýja útgáfu og hámarkið var á útgáfu. Nú: hámark 3 ókeypis lagfæringartilraunir eftir hverja vel heppnaða create/edit-smíði verkefnis (staðfest með lesfyrirspurn á Neon).
- [ ] Live-greiðslur: eigandi gerir tilkall til Stripe sandbox (claim) og setur inn live-lykla í Dashboard → Settings → Payment; KYC hjá Stripe.

## Phase 23 — OpenRouter og raunkostnaður

- [x] Tveir þjónustuaðilar í codegen (Manus + OpenRouter) með líkanakeðju úr umhverfi (`CODEGEN_MODELS`); OpenRouter fyrst þegar lykill er til, Manus sem varaleið.
- [x] Villuflokkun: OpenRouter 401/402/403 og Manus-kvóti sleppa þjónustuaðilanum og halda áfram á næsta; engar upplýsingar frá þjónustuaðila til notanda.
- [x] Persónuvernd: `data_collection: deny` á öllum OpenRouter-köllum, valfrjálst `OPENROUTER_ZDR=true`.
- [x] Raunkostnaður á hverja smíði vistaður í `project_builds` (migration 0013 keyrð á Neon og dálkar staðfestir); 17 ný próf, alls 125 próf standast.
- [x] `OPENROUTER_API_KEY` vistaður fyrir öll umhverfi; lykill staðfestur ($20 hámark á lyklinum) og Preview endurræstur með honum.
- [x] Samanburður á fjórum líkönum á sömu smíði (verkefni 7), með skjámyndum: Gemini 3.8 Flash og DeepSeek V4.1 Flash þýddust í fyrstu tilraun með heila síðu; Sonnet 5.5 og Qwen 3.8 Max féllu á þaki. Sjálfgefin röð: Gemini 3.8 Flash → DeepSeek V4.1 Flash → Manus.
- [x] Streymi (SSE) fyrir OpenRouter með þagnar- og heildarmörkum; tímarof flokkast rétt; kostnaður misheppnaðra kalla talinn; stærðarviðmið í prompti.

## Phase 24 — Kostnaður og framlegð (stjórnborð)
- [x] `/kostnadur` aðeins fyrir stjórnendur; `admin.economics` (7/30/90 dagar) hafnar nafnlausum og venjulegum notendum með FORBIDDEN (prófað + 403 í Preview).
- [x] Kostnaður á smíð: OpenRouter-kostnaður + 5,5% gjald; Manus-köll áætluð af listaverði og merkt; ómældar eldri smíðar taldar sér.
- [x] Tekjur aðeins af heppnuðum, gjaldfærðum smíðum; virði inneignar = meðalverð greiddra kaupa án vsk (annars listaverð Grunns).
- [x] Lykiltölur, tafla eftir líkani, nýjustu 50 smíðar, OpenRouter-staða (lykill aldrei sendur í vafra), greidd kaup og forsendur; ákveðið íslenskt talnasnið.
- [x] Stjórnendahlekkur í hliðarvalmynd; `/kostnadur` í manus-routes.json.
- [x] Eigandaaðgangur (notandi 1) fékk `admin` í Neon; staðfest að innskráning yfirskrifar ekki hlutverk.
- [x] 18 ný próf (útreikningar, snið, gengi, OpenRouter-staða/skyndiminni, aðgangur); 150/150 próf, typecheck og build standast; skýrslan keyrð á raunverulegum gögnum í Neon.
- [ ] Mæla einnig kostnað AI-tillagna, arkitekts og Visual Kit-mynda.
## Phase 25 — Áreiðanlegt skipulag og E2E-staðfesting kóðagerðar
- [x] Tillaga, hönnunarplan og arkitekt nota `planningLlm` (OpenRouter Gemini 3.8 Flash → Manus gpt-5-mini), með staðfestingu í keðjunni, tímamörkum á tilraun og óbreyttum íslenskum villuboðum.
- [x] 10 ný próf (keðja, beiðnalögun, fallback, ógild svör, tímamörk, villuflokkun); eldri AI/arkitekta-próf einangruð frá OpenRouter-lyklinum; 26/26 standast og typecheck hreint.
- [x] Live mæling á OpenRouter: tillaga 9,7 s, plan 4,0 s, arkitekt 19,6 s; ≈ 1,7 kr á nýtt verkefni.
- [x] E2E í Preview (Playwright, einangraður context, tímabundinn prófnotandi): prompt → tillaga (~20 s) → vistun + arkitekt (~33 s, 72→66 inneignir) → sjálfvirk kóðasmíð (134 s, Gemini 3.8 Flash, $0,078) → keyrandi bakarísvefur → formsendingar vistaðar → breyting með prompti (141 s, $0,089, 66→60) → prófnotanda eytt.
- [x] VILLA fundin í E2E og löguð: smíðuð form sendu merkingu („Tertupöntun“, „Almenn fyrirspurn“) í select-reit í stað gildis → þjónn hafnaði og pöntun glataðist. Prompt sýnir nú leyfð gildi; `server/codegen/contract.ts` ber `submit()`-köll saman við gagnalíkanið og sendir frávik í lagfæringarumferðina (næsta líkan ef enn rangt); þjónn varpar merkingu á gildi. Staðfest live: lagfæringarumferð keyrði, útgáfa 3 án frávika, tertupöntun vistuð með `type: "cake"`.
- [x] VILLA löguð: `history.replaceState` í srcdoc-ramma kastaði SecurityError (ógagnsær uppruni) svo upphafsslóð var alltaf „/“; upphafsslóð er nú sett sem gögn (`__AMPLIFY_INITIAL_ROUTE__`, `<` táknað) og lesin í runtime.
- [x] Tvöfaldur punktur í smíðaborða („3 sek.. Tekur“) lagaður.
- [x] 12 ný próf (samningsathugun, repair-flæði, fallback, vörpun merkinga, upphafsslóð); 172/172 próf, typecheck og build standast. Skönnun á vistuðum kóða: verkefni 7 án frávika.
## Phase 26 — Val notanda á gervigreindarlíkani
- [x] Notandi velur líkan fyrir kóðasmíð: Sjálfvirkt (mælt með), Gemini 3.8 Flash, GPT-5.6 Terra, DeepSeek V4.1 Flash og Claude Sonnet 5.5 (vandað); val sést á forsíðu, í „Byggja sem kóða“ og í prompt-ritlinum, og er munað í vafranum.
- [x] Verð fylgir vali: staðlað 6 inneignir, vandað 12; þjónninn reiknar verðið (aldrei vafrinn) og hafnar óþekktu eða óaðgengilegu líkani með íslenskri villu áður en rukkað er.
- [x] Valið líkan fer fyrst í keðjuna og sjálfgefna keðjan (með Manus) er varaleið; ef varaleið klárar vandaða smíð er 6 inneigna álaginu skilað einu sinni; ókeypis lagfæringar nota alltaf sjálfvirka keðju.
- [x] Migration 0014 (`project_builds.model_choice`) keyrð á Neon; smíðaborði sýnir líkanið.
- [x] 13 ný einingapróf (verð, katalógur, endurgreiðsla, aðgengi, keðja, router-staðfesting); 185/185 próf, typecheck og build standast.
- [x] Bókhaldspróf á raunverulegum Neon (tímabundinn notandi, eytt á eftir): 10/10 — vandað 12, endurgreiðsla 6 við varaleið, engin tvöföld endurgreiðsla, full endurgreiðsla við villu, 8 inneignir duga ekki fyrir 12.
- [x] E2E í Preview (Playwright, einangraður context, tímabundinn prófnotandi, eytt á eftir): 5 líkön í valglugga, Sjálfvirkt valið sjálfgefið, Claude merkt „Vandað“ á 12; verð 6→12→6 við val; val munað eftir endurhleðslu; raunveruleg smíð með DeepSeek V4.1 Flash (83 s, 72→66 inneignir, borði „Skrifar kóðann með DeepSeek V4.1 Flash“); prompt-ritill sýnir val og 6/12 inneignir.
- [x] VILLA fundin í E2E og löguð: valglugginn klipptist efst þegar hann opnaðist upp á við; hæðin fylgir nú lausu plássi (`--radix-popover-content-available-height`).
- [x] VILLA fundin í E2E og löguð: hver tRPC-beiðni beið eftir Neon Auth `/auth/token`, sem svarar notanda án Neon-lotu með 401 eftir ~5,3 s, svo innskráður notandi sá „Skrá inn“ í ~6 s. Token er nú í skyndiminni (fram að `exp` − 30 s, hámark 5 mín.; „engin lota“ 30 s; samtímaköll sameinuð; ógilt við Neon-innskráningu), bið er takmörkuð (1,5 s óþekkt, 0 s ef síðast engin lota, 4 s ef lota) og svarið klárast í bakgrunni. Mælt: fyrsta hleðsla 6,3 s → 2,5 s, næstu 0,6 s.
- [x] VILLA löguð: `auth.identity` skilaði `undefined` án tengds Neon-auðkennis (React Query villa á vinnusvæði); skilar nú `null`.
- [x] VILLA löguð: tilraunatímamark skipulagskalla notaði `AbortSignal.timeout()` inni í `AbortSignal.any()`, sem heldur uppsprettum veikt, svo tímamarkið gat horfið við ruslasöfnun og hægur aðili étið allan tímann (óstöðugt próf). Nú `AbortController` sem tímamælir heldur lifandi.
- [x] 10 ný próf fyrir Neon-token skyndiminnið; 195/195 próf, typecheck og build standast.

## Phase 27 — Markaðsefni tilbúið til birtingar
- [x] Markaðsstúdíó á `/projects/:id/markadsefni` (route, manifest, hlekkur í vinnusvæði): herferðir með skilaboðum, íslenskum auglýsingatexta, grunnmyndum, vörumerki og sniðum.
- [x] 15 nákvæm snið (Meta, Stories/Reels, X, hlekkur, 8 Google Display ≤150 KB, vefur, fréttabréf) með örugg svæði og textamörk miðla.
- [x] Gervigreind býr aðeins til textalausar grunnmyndir (OpenRouter gpt-image-2 / seedream-4.5 / flux.2-pro, Manus til vara); íslenskur texti, merki og CTA teiknuð á þjóni með réttum stöfum og ≥4,5:1 birtuhlutfalli.
- [x] Eigin myndir og merki: upphleðsla með innskráningu, sérhaus, upprunavörn, stærðarmörkum og hraðatakmörkun.
- [x] Gjöld: texti 2, mynd 8 inneignir, forskoðun/niðurhal ókeypis; idempotent gjald og sjálfvirk endurgreiðsla við villu eða úreldingu.
- [x] Zip-útflutningur (möppur á miðil, texti.txt, LESTU-MIG.txt) og stakt JPG.
- [x] Visual Kit notar nýja myndalagið og varanlega geymslu (lagar quota-villu Manus Image).
- [x] Upprunavörn þrengd í nákvæman lista fyrir tRPC, upphleðslu og Stripe (engin `*.manus.space` viðskeytis-samsvörun í production).
- [x] Migration 0015 keyrð á Neon; 144 ný próf (snið, útlit innan öruggra svæða 15×4×2, ≤150 KB, birtuhlutfall, texti, myndakeðja, uppruni, upphleðsla, zip); 339/339 próf, typecheck og build standast.
- [x] E2E í Preview (bakarí, prófnotandi eytt á eftir): herferð → gervigreindartexti á 10 s innan stafamarka → gpt-image-2 grunnmynd á 69 s → upphlaðið merki → 5 forskoðanir → zip 1,37 MB (5 JPG í nákvæmum stærðum + texti.txt + LESTU-MIG.txt) og stakt JPG 1080×1350 (300 KB); ekkert lárétt yfirflæði á 390 px; bókhald 72 → 62 (texti −2, mynd −8, eitt gjald hvort).
- [x] Lagað eftir E2E: jöfn línubrot (engin stök orð/tölustafir í síðustu línu, t.d. „klukkan / 7“ á X), skuggi bak við upphlaðið merki reiknaður út frá birtu merkisins (≥3:1, WCAG 1.4.11), ein skýr hlutfallsábending í stað tveggja; 343/343 próf.

## Phase 28 — Innsýn í hliðarvalmynd vinnusvæðis (villa: hnappurinn svaraði ekki)
- [x] „Innsýn“, „Sniðmát“ og „Inneignir“ í hliðarvalmynd vinnusvæðis leiða nú á raunverulegar síður (`/projects/:id/innsyn`, `/#templates` með skruni, `/inneign`).
- [x] Ný síða `/projects/:id/innsyn` (aðeins fyrir notendur með aðgang að verkefninu): heimsóknir á birtu síðuna, innsendingar úr formum, umbreyting, smíðar, inneignir notaðar, dagleg þróun (7/30/90 dagar með samanburði við fyrra tímabil), nýjustu innsendingar með íslenskum reitaheitum, útgáfur, markaðsefni og nýleg virkni.
- [x] Heimsóknir taldar án persónugagna: aðeins dagleg heildartala á verkefni (`project_daily_views`, migration 0016); einu sinni á vafralotu, auk þjónsmarka (gestur/síða 30 mín., 1.200/klst. á síðu, 3.000/mín. alls, takmarkað minni). Talning brýtur aldrei birtu síðuna.
- [x] 21 ný próf (dagaraðir í UTC, umbreyting, snið, samantekt færslna, öll atburðaheiti þjónsins á íslensku, takmarkanir, aðgangsvörn); 364/364 próf, typecheck, build og routes-manifest standast.
- [x] E2E í Preview (prófnotandi eytt á eftir): hliðarvalmynd → Innsýn, 120 heimsóknir / 4 innsendingar / 3,3% / +300%, 30 og 7 daga súlurit, farsími án yfirflæðis, birt síða talin einu sinni og ekki aftur við endurhleðslu, útskráður gestur sér aðeins innskráningarvegg.

## Phase 29 — Amplify-inneign vs. OpenRouter-inneign (villuboð og áfylling)
- [x] Greining: villan „inneign dugar ekki“ kom frá Amplify-bókhaldinu (eigandi átti 2 inneignir, kóðasmíð kostar 6), ekki frá OpenRouter (lykill virkur, $20/mán þak, ~$16 eftir). Auto top-up á OpenRouter hefur engin áhrif á Amplify-inneign.
- [x] Villuboð nefna Amplify-inneignina, aðgerðina og kostnaðinn með réttri beygingu („kostar 6 inneignir“ / „1 inneign“) og taka fram að þetta sé ekki inneign hjá gervigreindarþjónustunni.
- [x] Þjónninn merkir inneignaskort sérstaklega (`data.creditShortfall { cost, canGrant }` í tRPC-villusniði); viðmótið treystir ekki lengur á textaleit, svo endurgreiðsluvillur sem nefna „inneign“ fá ekki rangan kaup-hnapp.
- [x] Stjórnendur fá „Bæta við inneign“ (→ /kostnadur#inneignir), venjulegir notendur „Kaupa inneign“ (→ /inneign).
- [x] Áfylling stjórnenda á /kostnadur: listi yfir aðganga og stöðu, val á notanda, 1–10.000 inneignir, fljótval 100/500/1.000; idempotent (`admin-grant:<uuid>`, tvísmellur/endurtekning gefur aðeins einu sinni), aðeins `adminProcedure`, skráð í bókhald sem `admin_grant` (ekki greiðsla).
- [x] Próf: server/creditShortfall.test.ts 9/9 (beyging, merki, villusnið í raunverulegu JSON-svari, aðgangsvörn og inntaksmörk). Neon: sama beiðni tvisvar → ein færsla; óþekktur notandi hafnað.
- [x] E2E í Preview (stjórnandi með 2 inneignir): toast með réttum texta → „Bæta við inneign“ → /kostnadur#inneignir með eigin aðgang valinn → tvísmellur á 500 → staða 502, nákvæmlega ein færsla; venjulegur notandi fær „Kaupa inneign“ og kemst ekki á áfyllingu; ekkert lárétt yfirflæði í farsíma; engar síðuvillur. Prófnotanda eytt.
- [x] Eigandi (Eyberg) fékk 500 inneignir í gegnum sama fall (staða 2 → 502).
## Phase 30 — Kóðasmiðja eins og Lovable (beiðni: „byggir enn eins og Squarespace en ekki í kóðaham“)
- [x] Ein lýsing á forsíðu hefur kóðasmíð strax (`projects.start`) og opnar `/projects/:id/smidja` á ~7 s; ekkert tillöguspjald eða skipulagsskref á milli. Sami idempotency-lykill rukkar aldrei tvisvar, líka þótt fyrsta smíðin hafi klárað inneignina; smell meðan innskráning hleðst er keyrt sjálfkrafa.
- [x] Lifandi framvinda í samtali: Skipulag → Kóði → Þýðing → Tilbúið, skipulagstexti, hver skrá sem verður til (skrifar…/tilbúin/eytt, stærð), samantekt, líkan, inneignir, tími og villa með „Reyna aftur“. Framvinda vistuð í `project_builds.progress` (migration 0017) með hreinsun og hjartslætti.
- [x] Smiðjan: samtal vinstra megin (breytingar með prompti → `codeEdit`, tillögur, líkanaval með verði), Forskoðun/Kóði hægra megin, útgáfuval, „Gera þessa virka“, Birta/afrita tengil, tenglar í vinnusvæði/markaðsefni/innsýn; farsími með flipum Samtal/Forskoðun/Kóði.
- [x] Forskoðun í óbreyttum sandkassa `CodeFrame` (allow-scripts allow-forms, engin same-origin), tækjastærðir, slóð og endurhleðsla; keyrsluvilla → ókeypis „Laga villu“; form í appinu vistast (`entities.create`).
- [x] Kóðaritill: skráatré, litaður kóði með línunúmerum (aðeins React-textahnútar, ekkert `dangerouslySetInnerHTML`), ný/eydd/endurheimt skrá, breytingatalning; óvistaðar breytingar haldast milli flipa og varað er við brottför. Aðeins eigandi/ritstjóri sér og breytir kóða.
- [x] Handvirk vistun (`projects.codeSave`): allar skrár staðfestar og þýddar á þjóni, ný kóðaútgáfa + `manual`-smíð án gjalds (12/mín.); þýðingarvilla vistar ekkert og sýnir línu/dálk; úrelt útgáfa eða keyrandi smíð → árekstur.
- [x] Lagað eftir óháða yfirferð: smíðaræsing, handvirk vistun og rollback deila einni læsingu á verkefni; rollback hafnað meðan smíð keyrir; smíð án hjartsláttar felld og endurgreidd þegar samtalið er lesið (aldrei endalaus „í smíðum“); endurspilun `start` athuguð á undan inneignaathugun; lokin smíð sem fyrst sést eftir endurhleðslu sækir nýju útgáfuna.
- [x] Eldri leiðir óbreyttar (vinnusvæði, forskoðun, markaðsefni, innsýn, renderer); aðalhnappar vísa í smiðjuna og hún er í hliðarvalmynd. `manual`-smíðar utan framlegðar, innsýnar og lagfæringartalningar.
- [x] Próf: server/codeHighlight.test.ts 17, server/builderPhase30.test.ts 16 (straumgreining, hreinsun, inngjöf, breyttar skrár, vistun, hraðatakmörk, skipulagstexti); allt 406/406, typecheck, build og routes-manifest standast. Neon: endurspilun án gjalds, rollback-vörn, úrelding með einni endurgreiðslu 8/8.
- [x] E2E í Preview (prófnotandi eytt á eftir) 19/19: lýsing → smiðja → skrár streymast → útgáfa 2 í forskoðun (6 inneignir, einu sinni) → form vistað → breyting í samtali → útgáfa 3 (6 inneignir) → handvirk breyting heldur sér milli flipa og vistast sem útgáfa 4 án gjalds → þýðingarvilla vistar ekkert → farsímaflipar → engar síðuvillur.

## Phase 31 — Hönnunarskill tengd Visual Kit (beiðni: „visual kit þarf að vera tengt við verkefnið … skills fyrir hönnun … þeim þarf að fylgja visual kits“)
- [x] Rannsókn á opnum hönnunar-skills (Google DESIGN.md Apache-2.0, awesome-design-md MIT, UI/UX Pro Max MIT, Anthropic frontend-design, 21st.dev Magic / Magic Patterns): enginn fylgir Visual Kit → Amplify skill = DESIGN.md hönnunarkerfi + Visual Kit (stefna, efni, lýsing, forðast + 4 myndauppskriftir með crop/text-safe).
- [x] 8 íslensk hönnunarskill (Norræn ritstjórn, Hraun og ljós, Hlýtt handverk, Svissneskt grid, Mjúk ró, Plakat, Skýr vara, Leikandi samfélag) með WCAG AA-táknum, leturpari, formi, íhlutareglum, hreyfingu og gera/forðast; sjálfvirkt val eftir lýsingu.
- [x] Hönnun er hluti af útgáfu verkefnisins (`spec.design`) og samstillir renderer-þema og Visual Kit stefnu; kóðagerð (smíð, breyting, lagfæring) fær HÖNNUNARSKILL-blokk og VISUAL KIT MYNDIR með nákvæmum slóðum.
- [x] 15 OFL-letur (17 woff2, íslenskir stafir staðfestir) sjálfhýst og rakin í `client/runtime-fonts`, hlaðin í sandkassanum án ytri letra; CSP óbreytt.
- [x] Forsíða: skill-flögur (Sjálfvirkt + 8) og „Hetjumynd úr Visual Kit í sama stíl +8 inneignir“; byrjunarsmíð býr til hetjumyndina áður en kóðinn er skrifaður (hámark 200 s, endurgreitt ef mistekst) og samtalið sýnir skill og myndastöðu.
- [x] Hönnun-flipi í smiðjunni (skjáborð + farsími): núverandi skill með lifandi sýnishorni, ókeypis skipting, „Endurhanna appið í þessum stíl“, myndauppskriftir skillsins, myndasafn verkefnisins með „Setja inn í appið“, tengill í Markaðsefni, DESIGN.md út- og innflutningur (YAML-takmörk, hex-litir, leturvörpun með athugasemdum, WCAG-leiðrétting).
- [x] Myndir birtast í sandkassanum gegnum `/api/media/visual-kit/` (sama uppruna; `/manus-storage` 307 á CDN sem CSP lokar á); kóði og spec halda kanónískum slóðum.
- [x] Óháð öryggisyfirferð lagfærð: myndgjald/endurgreiðsla idempotent á `requestId`/smíð, tímamörk myndgerðar á þjóni, stöðugt myndauðkenni, aðeins `/manus-storage/` `src`, verkefnislæsing + sameining eigna við lok smíðar.
- [x] Próf: designSkills.test.ts 19, mediaProxy.test.ts 4 + öll eldri; Neon-sannprófun 4/4 (eitt gjald við endurspilun og samtímis köll, ein endurgreiðsla, engin mynd tapast við samtímis lok smíðar).
- [x] E2E í Preview (prófnotandi eytt á eftir): skill + hetjumynd → smíð (6 + 8 inneignir, einu sinni) → letur skillsins í forskoðun → Hönnun-flipi (8 skill, skipting ókeypis) → endurhönnun (Fraunces) → nærmynd úr uppskrift → sett inn í „Um stofuna“ og birtist → DESIGN.md út/inn með leturvörpun → farsími án lárétts yfirflæðis → engar síðuvillur (23/25 + markviss endurkeyrsla 5/5 eftir proxy-lagfæringu).

## Phase 32 — Fínvinnsla í anda Apple (beiðni: „Claude skill … sem byggir á hönnun Apple“)
- [x] Umtalaða skillið greint: `apple-design` eftir Emil Kowalski (MIT, unnið úr WWDC-fyrirlestrum Apple) lýsir hegðun og fínvinnslu, ekki litum, og því fylgir ekkert Visual Kit; SwiftUI/HIG-skill henta ekki vefkóðagerð.
- [x] Fínvinnslureglur (`shared/craft.ts`) aðlagaðar að React + Tailwind keyrslunni og settar í kerfisprompt kóðagerðar: gilda um smíð, breytingar og lagfæringar í öllum skillum (þrýstiviðbragð, transform/opacity, sama leið til baka, leturbil eftir stærð, gegnsæ efni, endurgjöf, `aria-current`, minni hreyfing/gegnsæi/meiri skerpa, 3:1 rammar, 44px).
- [x] Níunda hönnunarskillið „Tært gler“ með WCAG AA-táknum, Inter (OFL, `wght` + `opsz`, íslenskir stafir) og eigin Visual Kit (stúdíóvörumyndir; engin merki eða Apple-vörur); sjálfvirkt val fyrir „í anda Apple“, vörukynningar og forsölur.
- [x] Hönnun-flipi: Fínvinnslu-kort með sex atriðum, heimild og „Rýna og fínpússa“ (föst beiðni gegnum `projects.codeEdit`; verð og líkan á þjóni, ný útgáfa).
- [x] Leyfi: `THIRD_PARTY_NOTICES.md` (MIT-texti), `client/runtime-fonts/OFL.txt` og `LICENSE-Inter.txt`; Apple aðeins nefnt lýsandi, engin merki, letur eða myndefni.
- [x] Óháð yfirferð: engin alvarleg atriði; fjögur lágstig lagfærð (ekkert notendaheiti í beiðni, almennt varaletur, `focus-visible`, OFL-texti) og jafnteflispróf bætt við.
- [x] Próf: `server/craft.test.ts` (9) + uppfært `designSkills.test.ts`; E2E í Preview 18/18 (prófnotanda eytt): Tært gler + hetjumynd → smíð (6 + 8 inneignir einu sinni) → Inter, neikvætt leturbil, `backdrop-filter`, `active:scale`, minni hreyfing/gegnsæi, `aria-current`, hetjumynd → 9 skill og Fínvinnslu-kort → fínpússun (6 inneignir einu sinni, útgáfa 3) → farsími án yfirflæðis, engar síðuvillur.

## Phase 33 — Kvikmyndahamur (beiðni: „getum við gert cinematic vefsíður“)
- [x] Eigið hreyfisafn `@amplify/motion` í keyrsluumhverfinu (vendor-pakki, engin ytri net eða aukapakkar): Reveal/RevealText, KenBurns, Parallax, ScrollScene, HorizontalScroll, Letterbox, FilmGrain, Vignette, CountUp, Marquee, ScrollProgress, Timecode + krókar; transform/opacity/`--progress`, ein sameiginleg rAF-lykkja sem er óvirk í kyrrstöðu, minni-hreyfingar-útgáfa á öllu; þýðandinn leyfir `@amplify/motion` eins og `@amplify/sdk`; `RUNTIME_VERSION` á `/runtime/*.js`.
- [x] Kvikmyndareglur í kóðagerð (`shared/cinematic.ts`): senubygging, ein ríkjandi hreyfing á senu, yfirlag undir texta, farsími og aðgengi — aðeins fyrir kvikmyndaleg skill, beiðnir sem biðja um það eða „Gera kvikmyndalegt“.
- [x] Tíunda hönnunarskillið „Kvikmyndasaga“ (`cinema-story`, merki `cinematic`, AA-skerpa, Cormorant/Archivo/IBM Plex Mono) með Visual Kit senuuppskriftum; „Hraunbjarmi“ fær líka merkið; sjálfvirkt val fyrir kvikmyndir, ferðaþjónustu, upplifanir og hátíðir.
- [x] Kvikmyndapakki: skrifarinn býður Engar myndir / Hetjumynd / Kvikmyndapakki (3 senur, +24) sem aðgengilegt `radiogroup`; `projects.start` tekur `visualPack`, þjónninn reiknar verð og athugar inneign; worker býr til hero/atmosphere/detail í sama heimi (`sequenceLine`), hver mynd gjaldfærð idempotent og endurgreidd ef hún bregst; senuræma í samtalinu í rauntíma.
- [x] Hönnun-flipi: Kvikmyndahamur-kort (sex atriði, staða senanna, „Búa til“ fyrir vantandi senur, „Gera kvikmyndalegt“/„Endurbyggja senurnar“ sem föst beiðni gegnum `projects.codeEdit`); hnappar læstir meðan smíð keyrir.
- [x] Óháð yfirferð: tvö há atriði lagfærð — sweeper sem endurgreiðir munaðarlaus myndgjöld (Neon-sannprófun 7/7: samtímis keyrslur endurgreiða einu sinni, afhentar myndir og raunverulegar smíðamyndir aldrei; dry-run á raungögnum: 5 skönnuð, 0 endurgreidd) og raunveruleg stöðvun myndgerðar við tímamörk (`AbortSignal`, engin næsta tilraun, endurgreiðsla eftir uppgjör). Miðlungs atriði lagfærð: aftenging rAF-lykkju, minni hreyfing í skrunkrókum/ScrollProgress/Timecode, radiogroup-lyklaborð, læsing senuhnappa.
- [x] Próf: `server/cinematic.test.ts` (16) + uppfært `designSkills.test.ts` (21); E2E í Preview 22/22 (Kvikmyndasaga + kvikmyndapakki → smíð 6 + 24 inneignir einu sinni → 3 festar senur, Ken Burns, myndir um proxy, Cormorant, skrun knýr senur, minni hreyfing → endurbygging senna sem breyting 6 inneignir → farsími án yfirflæðis) og endurprófun eftir lagfæringar 10/10 + kyrrstöðumæling (0 rAF á 1,5 s); prófnotanda eytt.

## Phase 34 — Endurgera vef úr slóð (t.d. haf-afl.is)
- [x] Notandi getur slegið inn slóð að núverandi vef og fengið ókeypis skoðun: síður, orð, tengiliðir, form, myndir, litir og athugasemdir (`siteImport.inspect`, tafla `site_imports`, migration 0018 keyrð á Neon). Sönnun: E2E á haf-afl.is — 4 síður, 1.013 orð, 7 myndir + merki, 37,6 s, 0 inneignir.
- [x] Örugg sókn: aðeins opinberar IP-tölur, föst DNS-uppfletting, endurathugaðar tilvísanir, stærðar- og tímamörk, robots.txt virt, staðfesting á heimild krafist á þjóni, hraða- og samtímatakmörk. Sönnun: `server/siteImport.test.ts` (SSRF, robots, takmörk).
- [x] „Endurgera vef“ ræsir venjulega smíð (`projects.start` með `importId`) sem notar raunverulega textann orðrétt, sömu síður, tengiliði og virk form með nýju hönnunarskilli; endursmíð erfir upprunann. Sönnun: kóðaútgáfa með „VIRKJUM ORKU HAFSINS.“, haf-afl@haf-afl.is, Faxastíg 35 og 5 síðna valmynd; 6 inneignir dregnar einu sinni.
- [x] Myndir af vefnum eru afritaðar (aldrei tengdar beint), endurkóðaðar í WebP án lýsigagna og vistaðar í Visual Kit; Wix-útgáfa með varaleið; afritun stöðvuð ef skipulag bregst. Sönnun: 6/7 myndir haf-afl.is afritaðar, birtar um `/api/media/`, smámyndir hlaðast í samtali.
- [x] Prompt-innspýting: allt efni vefsins er rammað inn sem gögn; slóðir og öll gildi hreinsuð svo ramminn verður ekki brotinn. Sönnun: aðhvarfspróf með `%3C/upprunalegur-vefur%3E%0A` slóðum.
- [x] Viðmót á íslensku: flipar „Ný hugmynd / Endurgera vef“, slóðavísbending í hugmyndareit, `/?endurgera=` tengill sem lifir innskráningu, `SourceRow` í samtali smiðjunnar; virkar á farsíma. Staðfesting: `pnpm check`, 475 próf, build, `git diff --check`.

## Phase 35 — Deila úr Visual Kit á samfélagsmiðla (Postiz)
- [x] Hver notandi tengir sinn eigin Postiz-aðgang (API-lykill staðfestur áður en hann er vistaður; OAuth 2.0 tilbúið og virkjast með `POSTIZ_CLIENT_ID`/`POSTIZ_CLIENT_SECRET`). Postiz (AGPL-3.0) er notað sem ytri API — enginn Postiz-kóði í Amplify. Sönnun: ógildur lykill → íslensk villa og engin tenging vistuð (E2E gegn raunverulegu Postiz API).
- [x] „Deila á miðla“ á hverri Visual Kit mynd (Hönnun-flipi) og hverri herferð (Snið og niðurhal): velja rásir, texti með stafamörkum á rás, Instagram færsla/saga, birta núna / tímasetja (5 mín.–1 ár) / vista sem drög, nýlegar færslur með stöðu og afturköllun. Deiling kostar engar inneignir. Sönnun: E2E 18/18 (inneign óbreytt 20).
- [x] Gögn: `social_connections`, `social_oauth_states`, `social_media`, `social_shares` (migrations 0019 + 0020 keyrðar á Neon); idempotent deiling á notanda; sama mynd hlaðin upp einu sinni á rás (efnisfingrafar).
- [x] Öryggi: tókar innsiglaðir með AES-256-GCM (HKDF-lykill, notandi sem AAD), OAuth state einnota og aðeins hash geymt, lokuð CSRF-vörn á OAuth-ræsingu, callback á sama trausta hýsli, `redirect_uri` í báðum skrefum, örugg heimkomuslóð, aðeins eigandi/ritstjóri og aðeins myndir verkefnisins sjálfs, bætamörk á myndalestri, hraðatakmörk á notanda, svör/tókar Postiz aldrei skráð. Sönnun: `server/social.test.ts` (28) + óháð yfirferð, ábendingar lagaðar.
- [x] Myndir lagaðar að hverjum miðli (Instagram-hlutföll, JPEG ≤ 950 KB, ≤ 2048 px, án lýsigagna).
- [x] Íslensk villuboð í stað hrás Zod-JSON í öllum tRPC-svörum (`server/_core/zodMessages.ts`). Sönnun: `server/reviewFixes35.test.ts` (5).
- [x] Aðgengi: allir gluggar skila fókus á hnappinn sem opnaði þá (`components/ui/dialog.tsx`); Escape lokar; farsímagluggi innan skjás. Sönnun: E2E fókusathugun á báðum Deila-hnöppum.
- [x] Staðfesting: `pnpm check`, 508/508 próf, build, `git diff --check`, leiðir = manifest (10).

## Phase 36 — Útflutningur og Netlify undir eigin léni

- [x] Static ZIP export er í boði fyrir eiganda/ritstjóra núverandi þýddrar kóðaútgáfu. ZIP-ið inniheldur `index.html`, runtime-skrár, sjálfhýst letur, afritaðar Visual Kit-myndir og README með uppsetningarleiðbeiningum; slóðir eru relative og hægt er að setja möppuna á Netlify, Cloudflare Pages eða eigin netþjón undir eigin léni.
- [x] Útflutt app keyrir án Amplify-sandkassans: runtime vendor/tailwind eru innifalin, CSP takmarkar auðlindir, inline JavaScript/CSS er escape-að og `__AMPLIFY_EXPORT_SUBMIT_URL__` vísar aðeins í gilt HTTPS Amplify-origin.
- [x] Form í útfluttu appi senda gögn á `POST /api/public/submit`; endpointið hefur CORS/preflight, íslensk villuboð, sama formstaðfestingarskema og birt app og hraðatakmörkun á gesti og birtu appi. Aðeins útgefið app og gilt entity/form fær gögnin.
- [x] Notandi getur tengt eigin Netlify token. Token er staðfest hjá Netlify áður en hann er vistaður, geymdur innsiglaður server-side með AES-256-GCM og notanda sem AAD, og birtist aldrei í client, ZIP eða loggum. Ógildur token er merktur invalid og birtur með íslenskri villu.
- [x] Amplify getur búið til Netlify-site við fyrstu útsetningu og sett ZIP-ið út. Síðari útsetning endurnýtir skráða Netlify-site í stað þess að reyna að búa til nýja síðu; deploy, connect og domain aðgerðir hafa user-scoped rate limits og safe Netlify API villukóðun.
- [x] Notandi getur tengt eigið custom domain eftir að hann hefur ritstjóraaðgang að verkefninu. Lénið er staðfest sem gilt ASCII/punycode-lén, Netlify fær lénið og UI sýnir CNAME-markmið ásamt leiðbeiningu fyrir rótarlén. Stöðuleit er aðeins í boði fyrir notanda með verkefnisheimild.
- [x] Builder sýnir nýjan „Útflutningur“-flip á skjáborði og farsíma með ZIP, Netlify-tengingu, útsetningu, stöðusókn, aftengingu, custom-domain reit, disabled/busy stöðum, `role="alert"` villum og íslenskum texta.
- [x] Migration `0021_smiling_dark_phoenix.sql` er til og keyrð á Neon fyrir `deploy_connections` og `site_deployments`, með foreign keys, cascade-eyðingu og indexum.
- [x] Staðfesting: `server/exportStatic.test.ts`, `pnpm check`, 522/522 próf, `pnpm build`, `git diff --check` og Playwright E2E 14/14 fyrir export-panel, ZIP-innihald, relative assets, submit URL, CSP/escaping, ógildan Netlify token, farsíma og engar síðuvillur.
- [x] Production fix 2026-10-09: `readRuntimeFiles` leitar nú fyrst í `dist/public/runtime` (sem fylgir production container) og fellur aftur í `client/public/runtime`/`client/runtime-fonts` í dev. Lagar villuna „Keyrsluskrár runtime vantar í útflutning“ sem kom fram á amplify.is þegar notandi sótti ZIP.

## Phase 37 — GitHub Sync eins og Vercel

- [x] Notandi getur tengt eigin GitHub-reikning með GitHub App/OAuth. OAuth state er einnota og hash-aður í Neon með atomic claim, callback er bundinn við traustan Amplify-origin og access token er innsiglaður server-side með notanda sem AAD; token birtist aldrei í browser, ZIP, logs eða client bundle. GitHub client ID/secret er enn protected configuration sem þarf að setja áður en tengingin verður virk í production.
- [x] Notandi getur séð sína GitHub-repositories og branches og tengt eitt repository/branch við verkefni sem hann hefur editor-aðgang að. Viewer má lesa stöðu en ekki breyta tengingu eða push-a; status metadata er bundið við project viewer-aðgang.
- [x] Builder sýnir nýjan „GitHub“ flipa með tengingarstöðu, repo/branch selector, síðasta commit SHA, sync-stöðu, sync-sögu, diff preview og íslenskum states fyrir synced, changes, conflict, rate-limit og ekki-stillta tengingu.
- [x] Push frá Amplify notar source files úr valinni kóðaútgáfu, leyfir aðeins öruggar relative paths, býr til atomic commit í valinni branch með íslensku commit-message og sýnir commit-link/SHA. Idempotency-key stöðvar endurtekna aðgerð og branch SHA mismatch stöðvar silent overwrite.
- [x] Pull les GitHub tree/blob og sýnir diff gegn núverandi Amplify source áður en nokkuð er vistað. Pull skrifar ekki yfir verkefni án skýrs samþykkis notanda og `saveManualCode` sér um path/size/entry validation, compile/typecheck og nýja manual útgáfu; base SHA er athugað aftur rétt fyrir vistun.
- [x] Branch SHA mismatch verður sýnilegur conflict sem stöðvar push/pull; kerfið má ekki hljóðlaust yfirskrifa GitHub-breytingar eða Amplify-breytingar.
- [x] Nýjar Neon-töflur (`github_connections`, `github_oauth_states`, `github_project_links`, `github_sync_events`) hafa foreign keys, cascade-eyðingu, tenant/index-vörn og unique constraints; migration `0022_worthless_doctor_strange.sql` er mynduð og keyrð á Neon.
- [ ] Markviss release-próf eftir að GitHub OAuth secrets eru sett: unit/E2E fyrir callback-state, host/CSRF, connected panel, diff-before-pull, SHA-conflict, authorization boundaries og secret-leak checks. Nú þegar: 7 GitHub unit-próf, `pnpm check`, `pnpm test` 529/529, `pnpm build` og `git diff --check`.
- [ ] Phase 37.3: webhook previews og sjálfvirkt GitHub → Netlify flæði eru eftir; þau eiga ekki að virkjast með þessum push/pull foundation.
- [x] Villuleit eftir production-atvik: OpenRouter account-inneign og per-key `monthly limit` eru aðskilin. HTTP 403 frá OpenRouter er nú greind sérstaklega og fær íslenskt skýrt boð í Smiðsgreind, kóðagerð og myndagerð; Manus 412 fallback má ekki lengur fela raunverulegu OpenRouter-orsökina eða senda ranga owner-kvótatilkynningu.

## Phase 38 — Framlegðarvél v2 og AI usage ledger
- [x] Framlegðarreikningur notar ekki lengur eitt „líkan + heildarkostnað“ per smíð þegar nýjar færslur eru til: `ai_usage_events` geymir per-köll provider, líkan, tákn, kostnað, áætlun og build/verkefni/eiganda án prompts eða svara; migration `0023_jazzy_steve_rogers.sql` er keyrð á Neon.
- [x] Smiðsgreind, hönnunaráætlun, App Architect, kóðagerð (hver einstök model-tilraun), Visual Kit í smíð og handvirkri myndagerð, og markaðstexti eru mæld með réttum eiganda og verkefni. Accounting er fail-soft og má ekki stöðva smíð eða myndagerð.
- [x] Mixed-provider build kostar rétt: OpenRouter provider-reported cost + áætluð OpenRouter kaupgjaldsúthlutun + Manus listaverðsáætlun per líkan; Visual Kit Manus-myndir nota stillanlega `MANUS_IMAGE_ESTIMATED_COST_USD` (sjálfgefið $0,13) og eru merktar „Áætlað“.
- [x] Nettótekjur eru reiknaðar út frá raunverulegri inneignanotkun í `creditsLedger`: gjaldfærslur mínus endurgreiðslur, án vsk og eftir áætluð Stripe-gjöld. Stripe-gjöld eru ENV-stillanleg (`STRIPE_FEE_RATE`, `STRIPE_FIXED_FEE_ISK`) og merkt sem áætlun.
- [x] Economics síðan sýnir nettótekjur af notkun, heildar-AI-kostnað, framlegð eftir áætluðum gjöldum, notaðar/endurgreiddar inneignir, AI-notkun eftir tegund og provider, kaup, forsendur, Mælt/Áætlað/Ómælt stöður og viðvörun ef köll vantar kostnaðargrunn.
- [x] Marketing image jobs eru tekin með í heildarkostnaði; OpenRouter-kostnaður er mældur, Manus er áætlaður eða ómældur skýrt í stað þess að líkjast 0 kr.
- [x] OpenRouter-gjaldið er skýrt rétt sem kaupgjald (5,5%, $0,80 lágmark) og ekki per-request markup; heimild er skráð í plan.md og `.bench-tmp/openrouter-fee-source.md`.
- [x] Staðfesting: `pnpm check`, 538/538 Vitest próf (23 economics), `pnpm build`, `git diff --check`, secret scan, Neon query á `ai_usage_events` og raunkeyrð economics-report á 30 daga gögnum (20 legacy builds, 372 gjaldfærðar, 126 endurgreiddar, report hleðst án villu).
- [ ] Production E2E eftir deployment: opna admin Economics á amplify.is, staðfesta að nýja „AI-notkun eftir tegund“ taflan birtist án undefined-villu og að næsta nýja smíð/Visual Kit mynd búi til `ai_usage_events` færslur.

## Phase 39 — Opinber sölusíða og innskráð Amplify Studio
- [x] `amplify.is/` og `amplify.is/beta` sýna sérstaka, statíska, SEO-væna sölusíðu á íslensku með raunverulegum H1/H2, description, canonical, OG/Twitter metadata og OG-mynd án þess að þurfa JavaScript.
- [x] Sölusíðan selur Amplify Studio sem þjónustu: vefur, Visual Kit, markaðsefni og lén/hýsing. Hún sýnir ekki credits, AI-model, kóða, admin-gögn eða innri framlegð.
- [x] Sýnishorn/portfolio sýnir þrjú raunveruleg verkefni úr vinnu stofunnar: `opnum.xyz` (kosningavefur og heimildavinnsla), `novus.is` (rekjanleg réttarheimildaleit og MCP) og `vidskiptastofan.is` (skrifstofuaðstoð fyrir lítil fyrirtæki). Hlekkir opnast í nýjum glugga með `rel="noopener noreferrer"` og lýsingar eru á íslensku.
- [x] Núverandi Builder-vinnusvæði er á `/stofa` með sama prompt-composer, verkefnum, sniðmátum, inneign, GitHub, útflutning og öðrum núverandi virkni; allir innri „Til baka“- og yfirlitshlekkir vísa á `/stofa`.
- [x] Óinnskráður notandi á `/stofa` sér öruggt innskráningarhlið, ekki opinberan Builder-composer; login ferlið snýr aftur á `/stofa` og gamalt `/?endurgera=...` deep-link virkar áfram sem `/stofa?endurgera=...`.
- [x] Route manifest er uppfært með `/`, `/beta` og `/stofa`, og production/dev routing þjónar landing-skránni áður en SPA fallback nær henni.
- [x] Staðfesting: `pnpm check`, öll próf, `pnpm build`, `git diff --check`, leyndarlykjaleit, dev og production response checks fyrir `/`, `/beta`, `/stofa` og `/?endurgera=haf-afl.is`. Dev og build sannprófuð: 543/543 próf, `pnpm build`, raw SEO-HTML á `/` og `/beta`, SPA á `/stofa` og legacy deep-link.

- [x] Staðfesting nú þegar: `pnpm check`, 543/543 Vitest próf (39 test files), `pnpm build`, `git diff --check`, dev-response fyrir `/`, `/beta`, `/stofa`, `/?endurgera=haf-afl.is`, landing CSS/OG/font assets 200, route-manifest 200, desktop og mobile screenshots af landing og studio gate.
- [x] Portfolio-sönnun: landing regression-próf læsir `opnum.xyz`, `novus.is` og `vidskiptastofan.is` og full-page screenshot sýnir nýja sýnishornskaflann á skjáborði; endurkeyrð heildarstaðfesting eftir portfolio er 543/543 próf og `pnpm build`.
- [x] Production-staðfesting eftir checkpoint `fac58be`: sjálfvirk útsetning á `amplify.is` er komin; raw HTML á `/` inniheldur nýja titiltextann og öll þrjú portfolio-lén, `/beta` er sömu landing-síða, `/stofa` skilar SPA-shell, `/?endurgera=haf-afl.is` heldur SPA deep-link, `/landing/landing.css`, `/landing/og.png`, `/manus-routes.json` og `/api/health` svara öll 200.

## Phase 40 — Ný Amplify landing úr hönnunarnýju ZIP-útgáfu
- [x] Notanda sendir nýja Amplify-export (`Amplify-amplify.zip`) sem á að vera opinber forsíða. Hún er sett inn sem `client/public/landing/index.html` með öllu runtime-, asset- og font-innihaldi undir `client/public/landing/v2/` svo hún rekist ekki á app/runtime slóðir eða Vite `assets/`.
- [x] Nýja forsíðan fær íslenskt SEO: title, description, canonical, OG/Twitter metadata, preload á hero asset, falið H1 og `<noscript>` fallback. `/beta` notar sömu síðu.
- [x] Client-side leiðsögn úr export-appinu getur ekki tekið yfir `/stofa`: route-guard í landing sendir alla `/stofa` navigation á fullan reload svo raunverulega Amplify Studio appið haldist óbreytt.
- [x] Form í nýjum landing halda áfram að senda á `https://amplify.is/api/public/submit`; engir API-lyklar, OpenRouter, GitHub eða Netlify gildi eru í HTML eða assets.
- [x] Staðfesting: `pnpm check`, 544/544 Vitest próf, `pnpm build`, `git diff --check`, dev curl fyrir `/landing/v2/runtime/vendor.js`, `/landing/v2/runtime/tailwind.js`, hero asset, font og `/stofa` (öll 200), og cache-busted dev screenshot af nýrri hönnun.

## Phase 41 — Marktungumál og markhópur
- [x] Notandi getur valið tungumál og markað í forsíðu-skrifaranum og í endurgerðar-flæðinu áður en ný smíð hefst; íslenska/Ísland eru sjálfgefin gildi og markhópurinn fylgir tungumálinu nema hann hafi verið sérstaklega valinn.
- [x] Stuðningur er bundinn í `shared/locales.ts`: `is-IS`, `en-US`, `da-DK`, `nb-NO`, `sv-SE`, `de-DE` og markaðirnir `iceland`, `nordics`, `europe`, `north-america`, `global`.
- [x] `projects.start` staðfestir locale/market með Zod; `projects` geymir þau (migration `0024_thin_cargill.sql`, keyrð á Neon) og ný spec fá `designSystem.locale`, `designSystem.market` og `visualKit.locale` með backward-compatible sjálfgefnum gildum fyrir eldri gögn.
- [x] Smiðja, Smiðsgreind, hönnunaráætlun, App Architect, kóðagerð og Visual Kit nota valið marktungumál og markað; allur gestasnúinn texti, heiti, form, staðgenglar og alt-textar fylgja target-reglunni, en Amplify UI og skipulagstexti eru áfram á íslensku.
- [x] Regression-próf: `server/locales.test.ts` læsir stuðningssett/hafnanir, sjálfgefin gildi, market-inference, prompt-guidance, design-plan injection, Visual Kit direction og create-prompt með alt-texta-reglu.
- [x] Staðfesting: `pnpm check`, 552/552 Vitest próf (40 test files) og `pnpm build` standast eftir lokabreytingar.
- [x] Dropdown-fínpússun: `TargetSelect` sérsniðin dark-theme listbox í bæði composer-flæðunum (í stað óstýlanlegs native select) með mono kóða-merkjum, portal-valmynd, flip-við-skja-brún, lime hover/active í síðustíl og fullu lyklabordsaðgengi (listbox roles, örvar, Home/End, Enter/Space, Escape, click-outside). Staðfest: `pnpm check`, 552/552 próf, `pnpm build` og sjónræn harness-skoðun.
- [x] Líkanaviðbót: GPT-5.2 (OpenAI) og Kimi K3 (Moonshot) bætt í „Gervigreind“-valmyndina sem premium-þrep (sama álagslógík og Claude Sonnet; álag skilað ef varalíkan klárar smíð). OpenRouter-auðkenni sannreind gegn lífanum líkanaskránni; raunkostnaður flæðir í gegnum ai_usage_events eins og hjá hinum OpenRouter-líkönunum. Staðfest: `pnpm check`, 552/552 próf, `pnpm build`.
- [x] Phase 42 — Leikur/3D Áfangi A: wantsGame-greining (orðamörk; engar leikskóli-fals positives), `designPlan.game` → `spec.designSystem.game`, `@amplify/game` runtime (useGameLoop/useKeys/usePointer/sfx/useBestScore) í vendor + RUNTIME_VERSION bump, `three` boundlað per-leik í compile.ts (named imports), leikja-system-prompt (stöðuvél, HUD, lyklabord+snerti, WebAudio sfx, engin submit-kröfur), stærðarleiðbeining ~2.500 línur/20 skrár, game-hugmynd í PROMPT_IDEAS, próf (wantsGame, planDesign.game, compile af three-leik, prompt-innihald), pnpm check+test+build, commit+push og production-staðfesting. Staðfest: 566/566 próf (þ.m.t. 14 ný í server/games.test.ts með raun-þýðingu á three-leik), `pnpm check` + `pnpm build` hrein, vendor.js v35 inniheldur @amplify/game. End-to-end sönnun: raunsmíð í gegnum pípuna (Gemini 3.8 Flash, 76s, 6 skrár, 549 KB bundle) sem ræsist og birtir menu/HUD rétt í sandbox-ramma (skjámynd).
- [x] Phase 43 — Tölvuleikjavél Áfangi B: `leikstig` stigatöflu-fyrirlag í leikjaspec, sdk `list()` + CodeFrame amplify:list + entities.publicList (publicProcedure, 25 færslur, skilgreindir reitir) + GET /api/public/entries með read-rate-limit, export fær slug+list-url (og lagar export-submit sem vantaði slug), gameGenres-tegundavél í prompt, „Leikur / 3D“ togg í composer sem geymist í spec, RUNTIME_VERSION 36, próf, check+test+build, push og production-staðfesting. Staðfest: 581/581 próf (þ.m.t. 15 ný í server/gameMachine.test.ts + 14 í games.test.ts), `pnpm check` + `pnpm build` hrein, git diff --check hreinn. Endapunktur /api/public/entries og entities.publicList skráð; export-skjal ber slug + list-url.
- [x] Phase 44 — Áfangi C: visualKit `kind: model` + `game-3d-model` templateId, CSP `connect-src <origin>`, GLTFLoader-import í compile, `music` tónlistarvél í @amplify/game, 3D-MÓDEL prompt-blokk með fallback-reglu, scripts/add-game-model.mts, RUNTIME_VERSION 37, próf, check+test+build, push, production-staðfesting. Staðfest: 592/592 próf (11 ný: gameAssets.test.ts 9 + mediaProxy GLB 2), `tsc` + `pnpm build` hrein. END-TO-END sannað með raun-GLB: generate_3d_model → storagePut → /api/media (gltf-binary, ACAO:*) → CSP connect-src 'self'+origin → fetch(credentials:omit) → GLTFLoader.parse → geimskip birtist snúið í ramma (skjámynd). Lagfæringar í leiðinni: media-proxy leyfði aðeins image/* (nú +.glb), vantar ACAO fyrir opaque-origin fetch, loadAsync bilaði vegna credentials → fetch+parse mynstur í prompti.
- [x] Phase 45 — FPS: tegund `fps` með pointer-lock/hitscan/bylgju-leiðbeiningum, `allow-pointer-lock` í CODE_FRAME_SANDBOX, E2E FPS-smíði með gáma- og krana-GLB, próf, check+test+build, push, production-staðfesting. Staðfest: 595/595 próf (3 ný FPS í gameMachine), tsc+build hrein. E2E: test-fps-gen.mts byggði „Gámahöfnin“ (5 bylgjur, stjóri, skjöldur 150, höfuðskot x2, drops, stigatafla) með Gemini 3.8 Flash á 104s; bundle 633 KB; GLB-líkön (gamur_61b0e61e, krani_fa969029) í kóða með fetch+parse; pointer-lock virkt; menu-skjár staðfestur með skjámynd.
- [x] Phase 46 — Leikjavél Áfangi D: createFX (burst/shake/hitStop/flash), createPool, getGamepad, 6 ný bardaga-SFX (noise-synthesis), addendum-skjölun, RUNTIME_VERSION 38, próf, check+test+build, push, production-staðfesting. Staðfest: 596 próf græn (1 nýtt Phase 46 API-próf + exports-listar uppfærðir), tsc+build hrein, vendor.js inniheldur createFX, RUNTIME_VERSION 38.
- [x] Phase 47 — Áfangi E (staged builds): isComplexGameBuild heuristic, 3-áfanga planGameStages, buildStagePrompt með contract-file inline, mergeStageFiles earlier-wins, compileAndFix útdráttur, generateStagedGame, staged.test.ts (6 próf), E2E FPS í gegnum áfanga, check+test+build, push, production-staðfesting. Staðfest: 602/602 próf (6 ný staged), tsc+build hrein. E2E RAUNKEYRSLA: Gámahöfnin byggð í 3 áföngum (deepseek-v4.1-flash kjarni eftir tengingarbilun gemini → gemini heimur+hermún; model-chain fallback per áfangi virkaði), 88KB source / 811KB bundle á 308s, þýðing í fyrstu tilraun (engin fix-umferð), menu með lifandi stigatöflu (list() á menu-skjá) og Hafnarstjóra-boss — sýnileg gæðahækkun m.v. eitt kall.
- [x] Phase 48 — Áfangi F (hreyfð GLB): parseGlbClips + clips á asset, „HREYFT“ prompt-blokk með klippunöfnum, createAnimator í vendor, SkeletonUtils-leyfi í compile, RUNTIME_VERSION 39, próf, E2E með Soldier.glb (Idle/Run/TPose/Walk), check+test+build, push, production. Staðfest: 28/28 gameAssets+games próf (5 ný Phase 48), tsc hreint. E2E RAUNKEYRSLA: Soldier.glb (2,1 MB) parsað → klippur Idle/Run/TPose/Walk, hlaðið í storage, leikur byggður með raunpípu — prompt hlaut „HREYFT — klippur: Idle, Run, TPose, Walk“, myndaði kóða með AnimationMixer, gltf.animations.forEach og play("Run")/play("Idle") clip-nöfnum, rammaræsing + menu boot staðfest með skjámynd.
- [x] Phase 49 — Áfangi G (sjálfskoðun): decideAutoFix vél (45s gluggi, 2 tilraunir/útgáfu, canFix), tóms-skjá varðhundur í vendor, handleRuntimeError í Builder + ProjectPreview með sjálfvirkri lagfæringu og íslenskri stöðutilkynningu, RUNTIME_VERSION 40, 7 próf, harness-E2E með vísvitandi hruni (amplify:error berst), check+test+build, push, production-staðfesting.
- [x] Phase 50 — enskur leikjatexti + playtest-rás: GAME_RULES/leaderboard á ENSKU (yfirskrifa marktungumál fyrir leikjaefni), vendor playtest-probe (hermd WASD/pointer inntak, villusöfnun, ramma-teljari, durationMs 3–10s), CodeFrame autoPlaytest + onPlaytest, Builder tengir í decideAutoFix, RUNTIME_VERSION 41, 9 próf, harness-E2E, check+test+build, push, production.
- [x] Phase 51 — aðskildir skipunarrammar: mode-tabs (Vefsíður & öpp / Leikjavél) efst í composer; vef-rammi óbreyttur með markhópaval; leikja-rammi með leikja-placeholder, GAME_PROMPT_IDEAS og ensku-upplýsinganótu án markhópastýringa; game-flagg leiðir úr composerMode; toggle-hnappur fjarlægður; pill-tab CSS; 623/623 próf, build, push, production.
- [x] Phase 52 — sjónræn endurgjöf: in-loop skjámyndargripa í game.tsx (WebGL-örug), amplify:screenshot rás í vendor, reviewGameVisual vision-kall (planningChat image_url), projects.visualReview mutation, Builder autoReview með einni bundinni úrbætu per útgáfu, RUNTIME_VERSION 42, 8 próf, harness-E2E sannað með mynd, check+test+build, push, production.
- [x] Phase 53 — eðlisfræðivél: cannon-es leyfður og bundinn per-app í compile.ts (eins og three), EÐLISFRÆÐI-blokk með API-stub og perf-reglum í GAME_RUNTIME_ADDENDUM, 5 próf, E2E hoppkúla sönnuð (ball.y=0.50 á plani), check+test+build, push, production.
- [x] Phase 54 — ítranardýpt: sjónræn úrbæta breytt úr charged sendEdit í ókeypis mode fix + fixKind visual (inneignargalli úr Phase 52 lagað), buildVisualFixRequest með deviation-framing, keðju-ítrun max 2 í röð síðan notice til notanda, MAX_FIXES_PER_VERSION=3 deilt, 9 próf, check+test+build, push, production.
- [x] Phase 55 — 5-áfanga pípa: combat.ts og audio.ts sín eigin áfangar milli world og gameplay, CombatSystem/AudioDirector samningar í types.ts, per-áfanga stærðarmarkmið í promptum, staged.test.ts uppfært (6/6), check+test+build, FPS E2E með 5 raun líkanköllum, push, production.
- [x] Phase 56 — GLB-upload í app: raw route fyrir JSON-parser, auth (Neon+sdk), glTF-magic validation, parseGlbClips → storagePut → persistVisualAssets, ókeypis+rate-limited, Workspace „Leikjalíkön (GLB)“ hluti með upload-hnappi og klippulista, 5 próf, E2E 401 með raun GLB, check+test+build, push, production.
- [x] Phase 57 — Gameplay-kerfisvél: 6 endurnýtanleg kerfi í @amplify/game (createPlayerStats með hleðjanlegu armor, createWeaponRig með Q quick-swap, createWaveManager með intermission/boss, createStyleMeter D→SSS, createAugmentDeck stackable, createOverdrive), game-prompt leiðbeiningar (survival/FPS skuldbundin notkun), runtime v43. Sönnun: 10 ný próf í gameSystems.test.ts græn (armor absorbtion/recharge, reload/quick-swap, spawn-röð/all-clear, rank ladder/decay, stack caps, cooldown), compileProject þýðir kerfisnotkun, 652/652 græn, build + build:runtime í gegn.
- [x] Phase 58 — FPS-dýpt: createBossPhases (þríf-fasa boss með onPhaseEnter/onBossDefeated), createTouchControls (landscape mobile move-stick/look-pad/buttons), createDamageNumbers (floating hit-numbers), fx.vignette (hött lág-heitja-vignetta, aldrei blur), FPS-genre-reglur (raunverulegt optical-element, hleðsluröð, hitStop/shake), runtime v44. Sönnun: 3 ný próf græn (boss-þrep/defeat, no-DOM safety, damage-numbers), exports-listar uppfærðir, 655/655 græn, build:runtime + build í gegn.
- [x] Phase 59 — Kerfis-framþvingun: requiredGameSystems + systemsCompliance í staged.ts, combat/gameplay áfanga-promptar krefjast kerfisnotkunar (banna eigin bylgjastjórnun), eitt afmarkað samræmis-kall í generate.ts þegar kerfi vantar. Sönnun: E2E með draumapromptinu — áður 0/10 kerfi, eftir framþvingun 9/10 græn í bundle (createAnimator eftirstandandi), titillskjár sýnir prompt-tölurnar nákvæmlega; 4 ný próf, 659/659 græn, build í gegn.
- [x] Phase 60 — Villumeðferð: óvarið fix-kall í compileAndFix fær endurtekningu (raw netvilla endurtekin einu sinni), userFacingFailure skýrer óþekktar villur í villutexta build-röðar. Sönnun: 2 ný próf; 661/661 græn, build í gegn.
- [x] Phase 60.1 — model-dálkur-overflow: clampBuildModelColumn klampar sameinaðan líkanalist áfangasmiða fyrir varchar(128) í projectBuilds.model, svo vistun bili ekki eftir dýra smíði. Sönnun: 1 nýtt próf; 662/662 græn, build í gegn.
- [x] Phase 61 — Gæðastökk: leikjasmíðir fara á sterkasta codegen-líkan (claude-sonnet fremst, fljót röð sem varaþjónusta), mælanleg gæðastig í áfanga-promptum, ein afmarkuð gæðapússun gegn GAME_QUALITY_CHECKLIST með fail-soft sameiningu. Sönnun: 4 ný próf + E2E (828 KB bundle, 5/5 kerfi); 666/666 græn.
- [x] Phase 62 — AI-texture-pakki: leikjasmíðir fá sjálfvirka 4-efna texture-pakka úr grafík-líkönum (Seedream/GPT-Image/Flux) sem smíðaði heimurinn bindur á MeshStandardMaterial. Sönnun: raun-E2E texture í gegnum proxy + 3 próf; 669/669 græn.
- [x] Phase 63 — Farsíma + SEO: aðgerðarún beygjast og snertimörk 44px; /sitemap.xml dynamic með birtingum og /share/:slug fær eigið title/canonical/OG/JSON-LD. Sönnun: 4 próf + dev-E2E; 673/673 græn.
- [x] Phase 64 — Beta: signup-form á landing + /api/beta/signup; gallery með birtum verkefnum (/api/public/gallery); beta_codes/​beta_signups töflur (0025); kóða-vörn á stofu (admin sleppur); scripts/make-beta-codes.mts. Sönnun: 3 próf + dev-E2E; 676/676 græn.

## Phase 65
- [x] /share í dev renderar án Vite-preamble villu; stale-chunk reload-vörn í framleiðslu
- [x] Endurhönnuð statísk forsíða með öllu efni í HTML og raunverulegum tenglum
- [x] JSON-LD (Organization, WebSite, SoftwareApplication, Service, ItemList, FAQPage), llms.txt, sitemap án /stofa, hreinar meta-lýsingar á /share
- [x] pnpm check + 680 próf græn

## Phase 66
- [x] Heildaryfirferð kóða (4 svæði) — 30 staðfestar villur lagaðar; pnpm check + 680 próf græn

## Phase 67 — Grafíkkjarni (`@amplify/game/render`)
- [x] createRenderKit: tone mapping, raunhiminn + IBL, sól með skugga sem fylgir leikmanni, þoka, hamið bloom, GTAO (desktop), FXAA/SMAA, sjálfvirk gæðastig
- [x] scatterInstances / makeLOD / pbr / createModelLoader (Draco + Meshopt)
- [x] Pökkun per leik með einu three-tilviki; forpakkað í dist fyrir framleiðslu; Draco-afkóðari með CORS
- [x] CSP: wasm-unsafe-eval + worker-src blob: (rammi og útflutningur)
- [x] Leiðbeiningar + compliance krefjast createRenderKit í 3D-leikjum
- [x] Próf (renderKit.test.ts), build og sjónræn staðfesting í WebGL-vafra

## Phase 68 — Hreyfing, sigti og veður
- [x] createViewmodelRig (bob, sway, recoil-fjaðrir, ADS + FOV, sprint, crouch, lendingar-dip) + applyViewmodel
- [x] createRedDotSight / createIronSights / aimOffsetFor — raunveruleg gegnsæ sigti á miðjum skjá
- [x] createLocomotion (hraðaháð klippuval með hysteresis)
- [x] createWeather (rigning/úði/snjór, eldingar) + createPuddles
- [x] Leiðbeiningar + compliance; próf; sjónræn staðfesting

## Phase 69 — Áfangi A (bakendi myndaðra appa)
- [x] Migration 0026 keyrð á Neon (app_users, app_sessions, app_records)
- [x] Auth + CRUD API með aðgangsreglum framfylgt á þjóni; E2E staðfest gegn Neon (signup/me/signout, 401/403, skyldureitir, CORS)
- [x] SDK auth/data/useUser/useList/RequireUser; tóki aðeins hjá hýsli; slóðaleyfislisti
- [x] Kóðagerð og arkitekt þekkja aðgangsreglur og byggja innskráningarviðmót þegar þarf
- [x] Notendur appsins í Innsýn (hlutverk, óvirkja)
- [x] pnpm check + 718 próf + build

## Phase 70 (Áfangi B)
- [x] Markvissar <edit> leita/skipta-breytingar með endurtilraun á heila skrá ef leitarblokk passar ekki.
- [x] „Velja hluta“: smellt á hluta í forskoðun, merki í spjalli, valið og líklegasta skrá fylgja breytingarbeiðni.
- [x] Próf: server/phase70.test.ts (11), öll 729 standast; valhamur staðfestur í vafra.

## Phase 71 (Áfangi C)
- [x] Ráðgefandi gæðayfirferð vefsíðna með DOM-skjámynd úr sandkassa og „Laga atriðin · ókeypis“. Skjámyndataka staðfest í vafra í raunverulegum sandkassaramma.
- [x] Verkefnatengdar tillögur að næstu skrefum eftir hverja smíði.
- [x] Birt verkefni eru uppsetjanleg PWA (manifest, tákn, service worker, iOS-merki).
- [x] Próf: server/phase71.test.ts; öll próf standast.

## Phase 72 — Listrænn stjórnandi
- [x] Listræni stjórnandinn mótar 3 ólíkar stefnur fyrir verkefnið (litir, letur, uppbygging, einkenni, rödd, myndstefna, kaflaröð)
- [x] Litapör leiðrétt sjálfkrafa í WCAG AA; letur aðeins úr runtime-safni; læstur skill heldur litum/letri
- [x] Stefna sjálfvirkt mótuð samhliða arkitekt við nýja smíð; myndefni fylgir stefnunni
- [x] Kóðagerð fær stefnuna sem hönnunarforskrift + stúdíó-viðmið + bann við almennu AI-útliti
- [x] Composer: „Sjá 3 hönnunarstefnur“; Hönnunarspjald: „Listræn stefna“ + endurhönnun
- [x] Próf (10) og lifandi prófun gegn líkani

## Phase 73 — Kaflasafn og stefnumeðvituð yfirferð
- [x] 18 stúdíó-kaflafyrirmyndir; stjórnandinn úthlutar þeim á kafla; aðeins úthlutaðar teikningar í prompti
- [x] Yfirferð metur fylgni við stefnu (0–10) og skilar frávikum aðskilið frá göllum
- [x] Ein ókeypis sjálfvirk lagfæring við galla/einkunn < 7, síðan ráðgefandi borði með einkunn
- [x] Próf (8) og lifandi prófun gegn líkani og raunverulegri skjámynd

## Phase 74
- [x] visualReview body-mörk 1200 kB (áður 413 á stórum skjámyndum)
- [x] Ritstjórar geta endurheimt útgáfu (rollback-sía)
- [x] Farsímaskjámynd (390 px) send með í vefyfirferð + farsímareglur
- [x] Sjálfvirk lagfæring borin saman fyrir/eftir og endurheimt ef hún er verri

## Phase 75 — Best-of-two sjálfvirk hönnunarlagfæring
- [x] Sjónræn vef-lagfæring býr til tvær ólíkar tillögur samhliða; A verður niðurstaða, B vistuð í build_candidates (migration 0027 á Neon).
- [x] Builder tekur skjáborðs- og farsímamynd af B í földum römmum, yfirfer hana og tekur hana upp ef hún er betri (≥ 0,3); annars heldur A sér eða grunnútgáfa endurheimt.
- [x] Upptaka ókeypis, læst, ritstjóra-aðeins og hafnar ef verkefninu var breytt á meðan (staðfest á Neon).
- [x] Lagað: `next`-tillögur týndust í sanitizeProgress.
- [x] 14 ný próf; 776/776 standast; typecheck og build hrein.

## Phase 76 — Leikjagrafík
- [x] Listaplan úr prompti (litir, efni, svæðaljós, persónur, key art) í designSystem.gameArt
- [x] Traustari myndagerð (body-lestur, url-svör, villuskráning)
- [x] Procedural PBR-yfirborð og persónusmiðir með rimljósi; mist/aurora/ember ljósasnið
- [x] Sjónræn prufa á öllum þremur sviðum Yggdrasils; 786 próf græn

- [x] Phase 77: CC0-eignasafn (2.375 eignir), @amplify/game/assets, import.meta-hrun og blob:-áferðavilla lagaðar.
- [x] Phase 79: 2D-braut — @amplify/game/2d runtime, Look-val (Auto/2D Pixel/2D Painted/2D Vector/3D), AI-sprites með chroma-key í gegnsætt PNG, parallax-lög, 2D-prompt/áfangar/samræmi; raunprufa (painted Yggdrasil-sena) og 835 próf græn.
- [x] Phase 79b: FÚÞARK í 2D Painted (42 mín, 7/7 myndir, 5 áfangar). Lagað: mid-lag með magenta-himni (borderKey velur magenta-pixla, skyggð magenta-þoka lykluð í parallax, sannprófun + 1 endurtilraun), hetjulýsing úr „the player is …“, 2D-look gengur framar „3D/third-person“ orðalagi; 819 próf græn.
- [x] Phase 79c: FÚÞARK 2D fluttur inn á aðgang notanda (verkefni 51, https://amplify.is/share/futhark-2d, engin inneign). Snertistýringar: ◀ ▶ (haldhnappar) duttu út á raunsímum (pointer-capture/pointercancel). Nýtt `bindTouchButtons` í @amplify/game/2d (per-finger touch, passive:false, rennt milli ◀ ▶, multi-touch, blur/visibility release); 2D-reglur skylda það og banna setPointerCapture á haldhnappa; hnappar ≥1.5rem frá brún. Leikur endurþýddur → útgáfa 2 birt. RUNTIME_VERSION 53. Próf 821/821.
- [x] Phase 80: SEO/GEO fyrir birta leiki — ensk LLM-leikjalýsing geymd á projects.listing (migration 0028), VideoGame/FAQPage/Breadcrumb JSON-LD, lang=en, og.jpg úr titilmynd, crawler-HTML í #root + sýnilegur GameAbout-hluti, raunverulegt 404 fyrir óþekktar share-slóðir, kraftmikið /llms.txt með leikjum, íslensk umritun í slóðum. FÚÞARK 2D lýsing búin til. Próf 830/830.
- [x] Phase 81b: 3D-teiknuð hreyfi-atlös í FÚÞARK (hetja, draugr, jötunn + 2 bossar), createPuppet({atlas}), v3 birt.
- [x] Phase 82: hreyfðar 2D-persónur í production (Tripo → Blender autorig/render → atlas), 4 vCPU/8 GB, Animated characters rofi. 839 próf.
- [x] Phase 83: Amplify MCP-þjónn (/api/mcp, 5 tól, persónulegir lyklar, /tengingar). FÚÞARK 2D flyst út sjálfstætt (35 skrár, 6,1 MB) og keyrir utan amplify.is.
- [x] Phase 84: White-label (tenants, vélaval, hvaða tungumál sem er, eigin inneignasala, uppgjör, /white-label + /w/<slug>). 858 próf.
- [x] Phase 85: forritarahamur, Amplify Dev Neon-greinar (2), CONTRIBUTING.md, 6 próf (864 alls).
- [x] Phase 86: /samstarf + /mcp síður, footer-tenglar, sitemap, llms.txt (próf: server/phase86.test.ts).
- [x] Phase 87: SEO/GEO úttekt — lýsing, raunverulegt 404, efni á share-síðum, placeholder-noindex, llms-full.txt.
- [x] Phase 88: greiðslur í öppum (Connect, vörur, checkout, pantanir, /greidslur). 882/882 próf.
- [x] Phase 89: native app export (Capacitor 8, Android APK sannreynt, iOS workflow, MCP target native). 891 próf.
- [x] Phase 89b: signed Play release (keystore script, Gradle signing, CI .aab + internal track upload). 893 próf.
- [x] Phase 89c: iOS TestFlight-útgáfa (ios-release.mjs, plist/icon-lagfæringar, gated CI). Prófað: plist idempotent á Capacitor-sniðmáti, tákn RGB, YAML gilt.

## Phase 90 — 2D genres (done)
- [x] Top-down (findPath, flow field, sortByY), shmup (bullet pool, patterns, starfield), puzzle (grid, matches, collapse, fitGrid), tweens/timeline
- [x] 3D elements in 2D: drawMode7 + createThreeLayer
- [x] 2D genre guidance (guidance2d + topdown) wired into the 2D create prompt; API docs; RUNTIME_VERSION 55; phase90 tests
## Phase 91 — FÚÞARK animated enemies/bosses (next)
- [ ] Hel-hound, Níðhöggr, Hrímgrímnir, Surtr's Herald atlases (generate_3d_model → autorig → Blender → atlas), wired into project 51 and republished
## Phase 92 — Valhöll leaderboard + saves
- [ ] Real leaderboard ("The Einherjar", score = kills × ÓÐR multiplier + time bonus) and save data via @amplify/sdk in FÚÞARK

## Phase 91 — FÚÞARK animated foes and bosses
- [x] Hel-hound, Níðhöggr, Hrímgrímnir and Surtr's Herald each have their own animated 3D-rendered atlas (idle/run/attack/jump/hurt/die where the donor has them)
- [x] Quadruped/serpent auto-rig (autorig_fit.py) without flying vertices; render bounds and clip selection fixed
- [x] FÚÞARK v9 saved and republished; atlases load (probe) and the game runs without console errors

## Phase 92 — Valhöll (step 8)
- [x] Every game spec keeps the persistent leaderboard (`withGameLeaderboard`), prompt prefers `leikstig`
- [x] `device.id()` in @amplify/sdk with host-side per-app storage (CodeFrame) and export fallback
- [x] FÚÞARK v11: real Valhöll leaderboard "The Einherjar" + auto-saved "Your Saga" via app database entities

## Phase 93 — MCP security hardening
- [x] Shared (cross-instance) rate limits for MCP calls/exports, per-IP pre-auth limit, failed-auth lockout
- [x] read_export_file: own-property lookup and strict manifest paths
- [x] Access checked before export cache; download links die when the token is revoked
- [ ] (follow-up) move app-backend appRateLimit and public submit limits to the shared limiter

## Phase 94 — Tripo live
- [x] TRIPO_API_KEY configured (all environments); v3 base + image-to-model params verified against docs
- [x] End-to-end run in sandbox: reference → Tripo v3.1 mesh (5.3 MB) → autorig → Blender render → atlas (7 clips, 54 frames) in 267 s, 30 credits ($0.30)
- [ ] `undead` die/rise clips stretch the cloak mesh horizontally (weights) — fix in autorig weight smoothing

## Phase 95 — FÚÞARK graphics upgrade
- [x] Tripo v3 re-mesh + Blender re-render of all 7 characters (p95 atlases)
- [x] Tripo set pieces → cap strips, props, seamless textures (Blender render)
- [x] Runtime: textured tiles + caps, light rays, ground mist, prop layers, puppet rim; docs + RUNTIME_VERSION 57; phase95 tests
- [x] FÚÞARK wired (zoom, zone dressing, rim) — saved as new version of project 51 and republished

## Phase 96 — mobile responsiveness
- [x] Low-power tier in @amplify/game/2d (DPR cap, cheap rim, stage.lowPower) + docs + tests
- [x] FÚÞARK: no per-frame filter/shadowBlur on phones, closer camera, landscape-phone HUD/controls layout; saved + republished

## Phase 97 — Game QA gate
- [x] Headless Chromium playtest bot (title → start → play → phone), in-memory document via CDP Fetch
- [x] Rubric vision review (score 0–10 + issues) and verdict/repair/compare helpers
- [x] Worker stage "testing" + one automatic repair round for hard failures; progress.qa
- [x] Builder uses server verdict; QA card in chat; banner label
- [x] Dockerfile installs chromium; phase97 tests (13); full suite 946 passing
- [ ] Benchmark baseline (5 genres) recorded
- [ ] Verify the QA gate on production with a real build

## Phase 97b — engine hardening
- [x] begin() screen-space transform, screen-anchored default camera, forgiving runtime API + fx.flash
- [x] React crash + API-miss capture as hard QA failures; English game error screen
- [x] shmup/match-3/kart game detection; staged size budget + length retry
- [x] Benchmark #2: mean 3.8→5.8, all 5 pass with corrected fps gate
- [ ] Staged builds still 25–37 min (length stops / stream timeouts in world+combat stages) — diagnose with new length-stop log

## Phase 98 / 98b
- [x] Bench uses real 2D art; QA repair+polish loop (target 8/10, keep best)
- [x] Parallel world/combat/audio stages
- [x] Reasoning effort "low" instead of ignored max_tokens budget
- [ ] Bench #4 confirming build time and score with effort low

## Phase 99
- [x] Screenshots to QA polish/repair edits (vision models)
- [x] Genre surface texture for 2D (surface2dFor) + prompt usage rules
- [x] Bench uses the production game model chain

## Phase 100
- [x] Software mode-7 + drawMode7Sky, QA CPU 2D raster (racer 60/60 fps), runtime v60

## Phase 101
- [x] Phone start detection + off-screen Start flag, menu-fit rule, mode-7 billboards/scatter, racing props in art plan (runtime v61)

## Phase 102
- [x] Seamless/feathered parallax, drawParallaxV, puppet outline, mode-7 horizon haze, hudInsets/fitGrid avoid, cached bullet sprites, adaptive resolution (runtime v63, 983 tests)

## Phase 103
- [x] Canvas clamps, procedural-puppet outline, tile grain+bevel, sky-matched mode-7 horizon (runtime v64, 988 tests)
- [x] Phase 104: createThreeBackdrop (6 presets, side/up views) + legibility rules + per-genre backdrop hints; RUNTIME_VERSION 65; server/phase104.test.ts

## Phase 105 — PayPal
- [x] PayPal Orders v2 credit checkout, capture, reconcile, signed webhook, EUR pricing, Credits UI, tests (server/phase105.test.ts)
- [x] Valid PayPal Live REST keys stored (2026-10-15, OAuth 200)
- [x] Webhook registered at PayPal for https://amplify.is/api/paypal/webhook
- [ ] Owner runs one real 34,90 € purchase on amplify.is/inneign to confirm end-to-end
- [x] Phase 105b: on-page PayPal checkout (wallet + card), Stripe removed from credits UI
- [ ] PayPal for app payments (replaces Stripe Connect) — needs PayPal partner/multiparty approval
- [ ] PayPal for white-label tenant credit sales

## Phase 106 — Telegram
- [x] Bot @Amplifygamebot, token stored, /tg/:slug player, sdk.telegram, Stars purchases, webhook, tests
- [ ] User: set bot profile picture / Mini App in BotFather (optional), add TON wallet in Fragment for Stars payouts (min 1000 Stars, 21-day hold)
- [x] Add a shop.json + Stars purchases to one bench game as a live demo (Rune Cascade v2)
- [ ] User: test a real 10-Star purchase in Telegram (t.me/Amplifygamebot?start=rune-cascade)
- [x] Phase 108: Telegram Game Studio (English, 2D, Stars credits)
- [ ] Validate Studio pack prices against real build costs (admin economics card)

- [x] Phase 109: per-build AI cost cap (Telegram Studio $1.50/$0.60/$0.40, others $8), QA polish skipped at 70 %, Studio message, tests.
- [ ] User decision: Studio Stars prices (recommendation Single 250⭐, Creator 600⭐, Studio 1500⭐ → 1750⭐).

## Phase 110 — Telegram growth
- [x] Referrals, challenge links, rich share cards, stories, home screen, rewarded-ad bridge, Studio invite card
- [ ] User: create an AdsGram publisher account (partner.adsgram.ai), add the Mini App, then set ADSGRAM_BLOCK_ID
- [x] All 5 bench games use share(score) + story + challenge (53–56 v2, 57 v3; rewarded-ad continue in Rune Cascade)
- [x] Phase 111: per-chat leaderboards, /tg/launch Main Mini App, runtime v67
- [x] User created Direct Link Mini App t.me/Amplifygamebot/Play (/newapp → https://amplify.is/tg/launch); share links now use it
- [ ] Optional: Main Mini App (Bot Settings → Configure Mini App) with the same URL
- [ ] User: BotFather /setinline + Main Mini App + upload 5 preview images
- [x] Fjord Rally: track walls on the kerbs (HALF-2) + steering assist along the racing line (project 53 v5)
- [x] Phase 113: gameplay playtest bot (qaReport telemetry, movement/off-track/early-death checks)
- [x] Bench #11: pass 5/5, mean 6.4 (was 4/5, 6.0)
- [x] Phase 114: meter Tripo cost, cap meshes, bench with animated characters
- [x] Phase 115: playtest bot start detection + reset-loop diagnosis (bench #12 shmup root cause: callbacks in effect deps)
- [x] Phase 117: FÚÞARK 2D survivors helpers (createPlayerStats, createStyleMeter/ÓÐR, createAugmentDeck, createOverdrive, createWeaponRig, createRoomSession, createRunSave) + 26 unit tests + runtime v69
- [x] Phase 117-B: FÚÞARK 2D game core — 9 nights, 3 bosses, 9 runes, co-op, save, Overdrive, shop. Live on /share/futhark-2d (version+1)
- [ ] Phase 118: Polish — bigger hero sprite, weapon projectiles visible during play, kill XP orb physics, balance wave spawn counts per night
- [ ] Phase 119: Steam export (.exe via web bundle + Electron wrapper), playtest script (50+ waves) for grading
- [x] Phase 118: FÚÞARK 2D mobile playability (touch joystick/attack/jump/berserk/runes, v70, project 51 v21 on amplify.is)
