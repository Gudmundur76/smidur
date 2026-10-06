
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
