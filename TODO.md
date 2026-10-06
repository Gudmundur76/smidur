
## Phase 13 — Design Engine v1

- [x] `appSpec` inniheldur backward-compatible `designSystem` contract með íslensku locale og leyfðu component registry.
- [x] Theme contract styður `Amplify Nordic`, `Warm Ember` og `Editorial Ink` með tokens fyrir background, surface, text, accent, border, radius og shadow.
- [x] Generated renderer les aðeins theme tokens og registry úr Design Engine; óþekkt theme/component gildi hafnað af Zod.
- [x] Generated preview hefur theme switcher án þess að breyta persisted version eða Neon data.
- [x] Legacy app-specs fá sjálfgefið `amplify-nordic` og íslenskt locale við parse.
- [x] Component registry sýnir hvaða byggingareiningar generated app má nota.
- [x] UX Planner og Injector nota prompt-aware theme/component val við draft og version persistence.
- [x] Typecheck, 21 tests, build, health/routes og browser preview staðfest eftir implementation; Warm Ember var valið í authenticated preview.
