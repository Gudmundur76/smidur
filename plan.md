# Amplify — samþykkt frumgerð

## Markmið
Byggja fyrstu Manus-stýrðu, sjónrænu frumgerðina af íslenskum AI app- og vef-byggjara. Lausnin sýnir SaaS + þjónustu + pay-as-you-go credits vörumódelið á íslensku og er nú með server-side AI, auth-required routes og Neon persistence.

## Hönnunarstefna
- **Design movement:** editorial dark motion / cinematic product studio.
- **Kjarni:** rólegt svart svið, stór serif-titill, skýr sans-microcopy og hreyfing sem leiðir athygli að promptinum.
- **Litir:** svört kolagrunnur með beinvítum texta, þögguðum steingráum línum og einum einkennislit: rafrænn lime-grænn sem táknar „build-ready“ ástand og credits.
- **Layout:** asymmetrískt workspace með mjóu navigation rail, stórum composer í miðju og overlapandi project/template panels.
- **Signature elements:** lime status-punktur, hárfínar hairline borders, grain/aurora bakgrunnur og letrið Fraunces + Manrope.
- **Interaction:** prompt chips fylla composer, template filters sía kort, create/preview sýna feedback state, mobile menu opnast sem overlay.
- **Animation:** staggered reveal, hæg ambient aurora, lift á cards og discrete progress sweep þegar build er ræst.
- **Brand essence:** Amplify hjálpar íslenskum fyrirtækjum að breyta hugmynd í nothæft app á íslensku — skýrt, hratt og með mannlegri aðstoð.
- **Brand voice:** beinskeytt, hlý og örugg. Dæmi: „Segðu hvað þú vilt byggja.“ / „Við komum þér frá hugmynd að nothæfu kerfi.“
- **Wordmark:** AMPLIFY í spaced sans með lime waveform-merki.

## Uppbygging
- `client/src/pages/Home.tsx`: öll dashboard UI og prototype state.
- `client/src/index.css`: tokens, responsive layout, motion og component styling.
- `client/index.html`: íslensk metadata og font imports.
- `public/manus-routes.json`: route declaration fyrir `/`.

## Vörusnið í frumgerð
- Yfirlitskort fyrir nýleg verkefni.
- Prompt composer með íslenskum dæmum.
- Template-sía: Allt, Vefsíður, Innri kerfi, Bókun.
- Credits card: raunveruleg inneign úr Neon; nýr notandi fær 72 upphafsinneignir.
- CTA-tilbúnar prototypestöður fyrir „Byggja“ og „Forskoða“.

## Lóðrétt AI-sneið — lokið

- Server capability er virkjuð í Webdev án gagnagrunns.
- `server/ai.ts` notar `MANUS_API_URL` og `MANUS_API_KEY` eingöngu server-side.
- `ai.suggest` tRPC mutation tekur íslenska prompt-hugmynd, kallar Manus LLM og skilar tillögu.
- UI sýnir loading, villu, timeout og niðurstöðu í sérstöku Smiðsgreind-korti.
- Raunprófun tókst með bókunarkerfi fyrir íslenska nuddstofu.

## Project Workspace — implementation

`client/src/pages/Workspace.tsx` er protected workspace fyrir `/projects/:id`. Hann les eigandabundið project úr Neon, sýnir prompt, server-staðfesta Smiðsgreindartillögu, credits-stöðu og þrjú næstu byggingarskref. Home les nú raunveruleg project úr Neon og redirectar notanda beint í workspace þegar `Nota þessa tillögu` lýkur.

`projects.list` og `projects.byId` eru protected tRPC queries sem sía alltaf á authenticated `ownerOpenId`. Dynamic route `/projects/:id` er skráð í `manus-routes.json`; workspace notar sama editorial dark motion kerfi og dashboardið og hefur responsive mobile navigation.

## First Generated App Preview — implementation

`client/src/pages/ProjectPreview.tsx` er protected route fyrir `/projects/:id/preview`. Hún les sama eigandabundna project úr Neon og býr til fyrstu keyranlegu client-side app-útgáfuna úr prompt/suggestion. Booking-ly关键词 eins og bókun, jóg, tímar og stúdíó sýna íslenskt bókunarapp með dashboard, stundatöflu, viðskiptavinum og virkum „Bóka“-hnöppum; önnur project fá generic generated app-skjá sem heldur áfram að sýna promptið og byggingarplan.

Workspace hefur nú „Samþykkja og byrja“ CTA sem opnar preview-ið. Preview hefur eigin toolbar, mobile navigation, tabs, booking interaction og fallback fyrir næstu tegundir verkefna.

## Persisted Generated Versions — implementation

`project_versions` geymir `projectId`, `ownerOpenId`, version númer, prompt, server-staðfesta tillögu, `appType` og JSONB `spec`. Fyrsta draft fær version 1 í sömu transaction og project/credit ledger; eldri project fá version 1 lazy-created í `projects.versions` query.

`projects.createVersion` sannreynir user-bound suggestion token, krefst nægra credits, býr til næsta version og uppfærir project snapshot í einni Neon transaction. `ProjectPreview` sýnir version strip, opnar iterative prompt editor og notar sama AI suggestion flow áður en ný version er vistuð. Ný generated version kostar 6 credits; þetta er skýrt í editor UI.

Rollback notar `projects.currentVersion` pointer. `projects.rollback` sannreynir eiganda og project/version tengingu, uppfærir current snapshot í atomic transaction og eyðir engum credits; fyrri `project_versions` eru aldrei eyddar eða yfirskrifaðar.

## App-spec Contract — implementation

`shared/appSpec.ts` skilgreinir Zod-contract fyrir `schemaVersion`, app type/name, pages, navigation, entities/fields, actions, permissions og theme. Cross-reference validation tryggir að navigation og page/entity tengingar vísi aðeins í IDs sem eru til. `createGeneratedAppSpec` framleiðir typed booking/generic specs sem eru vistaðar í JSONB `project_versions.spec`; framtíðar dynamic renderer getur því lesið sama contract án þess að treysta á hardcoded UI.

`client/src/components/GeneratedAppRenderer.tsx` les validated spec og renderar dynamic navigation, dashboard, entity tables, forms og action buttons. `ProjectPreview` notar rendererinn fyrir ný og legacy versions eftir idempotent spec backfill; gamla hardcoded booking/generic UI er aðeins fallback þegar spec er ekki valid.

## Generated Entities + CRUD — implementation

`project_entity_records` geymir JSONB record data undir owner/project/entity composite scope. Protected `entities.list`, `entities.create`, `entities.update` og `entities.delete` procedures sækja current version spec, sannreyna entity ID og field types server-side og nota alltaf `ownerOpenId` í öllum queries. Payload stærðir eru takmarkaðar til að verja runtime og Neon.

`GeneratedAppRenderer` sækir records með tRPC, sýnir empty state eða raunverulega Neon table, og renderar generated form úr field definitions. Create, update og delete actions eru owner-scoped; legacy renderer er enn fallback fyrir project versions án valid app-spec.

## Collections — pagination, search og bulk actions

`entities.list` tekur `page`, `pageSize` og optional search-texta og skilar records ásamt total count og total pages. Search notar parameterized JSONB text search í Neon og er takmarkað við 120 stafi; page size er 5–50. Dynamic table sýnir search toolbar, result count og pagination controls.

Selected rows eru owner/project/entity scoped og `entities.bulkDelete` tekur að hámarki 100 unique record IDs í einni transaction eftir að current app-spec entity er staðfest. UI-ið sýnir selected count, bulk delete action og skýra empty-search niðurstöðu.

## Neon persistence — implementation og runtime staðfest

Schema og query layer eru nú PostgreSQL-native: `projects` geymir prompt og Smiðsgreindartillögu og `credits_ledger` skráir 6 credit notkun við save. `Nota þessa tillögu` kallar protected `projects.createDraft` með undirrituðu server-token, idempotency key og atomic transaction.

Drizzle baseline migration er komin í `drizzle/0000_neon_baseline.sql` og P0 migration í `drizzle/0001_p0_hardening.sql`. Neon projectið `Amplify` var stofnað í Frankfurt; schema, indexes, foreign keys og Drizzle migration ledger voru apply-uð og staðfest í `amplify` database gegnum Neon MCP. Gilt `DATABASE_URL` er nú vistað í secure Development/Preview runtime, `pnpm db:migrate` tókst og `/api/health` svarar bæði local og public Preview. Password sem var límt í spjall þarf að resetta í Neon.
