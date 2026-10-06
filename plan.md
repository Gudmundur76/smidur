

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
