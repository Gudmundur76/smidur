# Amplify — samþykkt frumgerð

## Markmið
Byggja fyrstu Manus-stýrðu, sjónrænu frumgerðina af íslenskum AI app- og vef-byggjara. Frumgerðin sýnir SaaS + þjónustu + pay-as-you-go credits vörumódelið á íslensku, án backend, innskráningar eða Neon-tengingar í þessari útgáfu.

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
- Credits card: 72 / 100 inneignir.
- CTA-tilbúnar prototypestöður fyrir „Byggja“ og „Forskoða“.

## Lóðrétt AI-sneið — lokið

- Server capability er virkjuð í Webdev án gagnagrunns.
- `server/ai.ts` notar `MANUS_API_URL` og `MANUS_API_KEY` eingöngu server-side.
- `ai.suggest` tRPC mutation tekur íslenska prompt-hugmynd, kallar Manus LLM og skilar tillögu.
- UI sýnir loading, villu, timeout og niðurstöðu í sérstöku Smiðsgreind-korti.
- Raunprófun tókst með bókunarkerfi fyrir íslenska nuddstofu.

## Næsta tæknilega skref

Tengja AI-tillöguna við project-draft og Neon persistence: project, prompt, suggestion og credits ledger. Þar á eftir kemur project workspace þar sem notandi samþykkir tillöguna og heldur áfram í byggingu.

## Neon persistence — implementation lokið, runtime pending

Schema og query layer eru nú PostgreSQL-native: `projects` geymir prompt og Smiðsgreindartillögu og `credits_ledger` skráir 6 credit notkun við save. `Nota þessa tillögu` kallar `projects.createDraft` og notar `preview-anonymous` þar til auth ownership er virkjað.

Drizzle baseline migration er komin í `drizzle/0000_neon_baseline.sql`. Neon projectið `Amplify` var stofnað í Frankfurt og schema-ið var apply-að og staðfest í `amplify` database gegnum Neon MCP. Eftir stendur aðeins að samstilla gilt `DATABASE_URL` í Amplify runtime; secure cardið hefur enn tekið við texta sem er ekki PostgreSQL URI. Þegar það er leiðrétt er næsta rekstrarskref `pnpm db:migrate`, síðan raunprófun á save-flæðinu í preview.
