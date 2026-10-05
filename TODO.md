# Amplify frumgerð

- [x] Amplify dashboard sýnir íslenskt UI með premium editorial/dark motion yfirbragði, án Ethan Vale efnis, vörumerkis eða ljósmynda.
- [x] Stór prompt composer leyfir notanda að lýsa appi eða vef á íslensku og prompt-flýtival fyllir composer sjálfkrafa.
- [x] Template-grid, project cards, credits copy og responsive mobile navigation eru tilbúin.
- [x] `/manus-routes.json` lýsir `/`, `/projects/:id` og `/projects/:id/preview` routes.
- [x] Server-side Smiðsgreind sendir prompt í Manus LLM, skilar structured íslenskri tillögu og sýnir localized villur.

## Project Workspace — outcome

- [x] Þegar authenticated notandi vistar Smiðsgreindartillögu er hann færður á `/projects/:id` og fær protected workspace-view fyrir nýja project-ið.
- [x] Workspace sækir project úr Neon eftir project ID og authenticated owner; notandi fær ekki aðgang að project annars notanda.
- [x] Workspace sýnir project-nafn, upprunalegt prompt, server-staðfesta tillögu, draft-stöðu, vistunardagsetningu og credits-stöðu.
- [x] Workspace sýnir næstu byggingarskref og responsive mobile navigation í Amplify editorial dark motion stíl.
- [x] Home sýnir raunveruleg recent projects úr Neon og opnar rétt workspace þegar project-kort er valið.
- [x] End-to-end browser-próf tókst: íslenskt prompt var keyrt, Smiðsgreindartillaga birtist, project #1 vistaðist í Neon, credits breyttust úr 72 í 66 og redirect opnaði `/projects/1`.

## First Generated App Preview — lokið

- [x] Protected route `/projects/:id/preview` les eigandabundið project úr Neon og sýnir ekki project annars notanda.
- [x] „Samþykkja og byrja“ í Workspace opnar generated preview fyrir rétta project ID.
- [x] Booking-prompts sýna keyranlegt íslenskt bókunarapp með yfirliti, stundatöflu, viðskiptavinum og navigation tabs.
- [x] Bókunarappið hefur virkan „Bóka“ interaction sem breytir stöðu í „Bókað“.
- [x] Preview hefur responsive desktop/mobile layout, eigin toolbar og mobile navigation.
- [x] Önnur prompt fá generic generated preview með promptinu, byggingarplani og næsta CTA.
- [x] Authenticated browser-próf staðfesti `/projects/1/preview`, booking dashboard og virka breytingu úr „Bóka“ í „Bókað“.

## Persisted Generated Versions — outcome

- [x] `project_versions` migration geymir `projectId`, authenticated owner, version númer, prompt, suggestion, appType og JSONB app-spec með foreign keys og unique `(projectId, version)`.
- [x] Ný project fá generated version 1 í sömu transaction og project save og credit ledger; eldri project fá version 1 lazy-created í protected query.
- [x] Protected `projects.versions` sía alltaf á authenticated owner og protected `projects.createVersion` sannreynir user-bound AI suggestion token.
- [x] Ný version er atomic: credit balance er athugað, project snapshot uppfært, version skrifuð og 6 credits dregnar frá í sömu Neon transaction.
- [x] Generated preview sýnir útgáfustiku, leyfir að velja fyrri version og opnar „Breyta með prompti“ editor með skýrri 6-credit tilkynningu.
- [x] Rollback uppfærir aðeins `projects.currentVersion`, prompt og suggestion í atomic transaction; eldri `project_versions` eru immutable og engin inneign er notuð.
- [ ] Framkvæma eitt fullkomið live version-2 save-próf eftir að notandi samþykkir að eyða 6 credits í runtime-prófið.

## Phase 2 — App-spec contract

- [x] `shared/appSpec.ts` skilgreinir versioned Zod contract fyrir pages, navigation, entities, fields, actions, permissions og theme.
- [x] Contractið sannreynir cross-references: navigation verður að vísa í þekkta page ID og page `entityId` verður að vísa í þekkt entity.
- [x] `createGeneratedAppSpec` býr til valid booking/generic specs sem eru vistaðar í JSONB `project_versions.spec` við nýja project/version.
- [x] Unit tests staðfesta valid booking spec og rejection á óþekktum references.
- [x] Dynamic renderer les app-spec og teiknar navigation, dashboard, entity tables, forms og actions; legacy version spec er backfill-að án credits.

## Phase 3 — Dynamic renderer

- [x] `GeneratedAppRenderer` les validated `project_versions.spec` og skiptir á milli pages úr contractinu.
- [x] Navigation, dashboard cards, entity tables, forms og actions eru generated úr spec, með responsive mobile layout.
- [x] Preview notar legacy booking/generic renderer aðeins þegar version er með eldra eða ógilt spec-form.
- [x] Authenticated browser-próf staðfesti dynamic Yfirlit og Tímar entity table fyrir project #1.
- [ ] Tengja generated entities við raunverulegt Neon CRUD í næsta áfanga.

## Sannprófun

- `pnpm check` — passed
- `pnpm test -- --run` — 12 tests passed
- `pnpm build` — passed; CSS bundle 127.50 KB eftir dynamic renderer UI
- `pnpm db:migrate` — currentVersion rollback migration applied successfully with secure Neon runtime value
- `GET /api/health` — 200 OK locally
- Route manifest JSON — valid and includes `/projects/:id/preview`
- Authenticated browser preview — passed; version 1 rendered and rollback UI is visible when applicable
- Neon schema, foreign keys, indexes og Drizzle migration ledger staðfest með Neon MCP.

## Neon staða

- [x] PostgreSQL/Drizzle schema fyrir `users`, `projects`, `project_versions` og `credits_ledger` er tilbúið.
- [x] Amplify Neon project er í Frankfurt með `amplify` database.
- [x] `drizzle/0000_neon_baseline.sql`, `drizzle/0001_p0_hardening.sql`, `drizzle/0002_project_versions.sql` og `drizzle/0003_current_version_rollback.sql` eru í repository.
- [x] P0 migration history og schema-hardening hafa verið apply-uð í Neon.
- [x] Gilt `DATABASE_URL` er vistað í secure Development/Preview runtime og lesið sem `amplify_owner` með raunverulegu Neon hosti.

> Ekki setja database credential í Git eða spjall. Password sem var límt í spjall þarf að resetta í Neon.

## P0 hardening — lokið

- [x] AI og draft endpoints eru `protectedProcedure` og AI-köll hafa 5/min rate limit á hvern notanda.
- [x] AI suggestion er undirrituð server-side með tímabundnum token; browser getur ekki falsað suggestion.
- [x] Project save er idempotent með unique request key.
- [x] Credit balance, project insert og frádráttur fara í eina Neon transaction.
- [x] Nýr notandi fær 72 upphafsinneignir; bygging kostar 6 og talan kemur úr `BUILD_COST`.
- [x] Villuboð eru localized, DATABASE_URL er validate-að við server startup og body limit er 1MB.
