# Amplify frumgerð

- [x] Amplify dashboard sýnir íslenskt UI með premium editorial/dark motion yfirbragði, án Ethan Vale efnis, vörumerkis eða ljósmynda.
- [x] Stór prompt composer leyfir notanda að lýsa appi eða vef á íslensku og prompt-flýtival fyllir composer sjálfkrafa.
- [x] Template-grid, project cards, credits copy og responsive mobile navigation eru tilbúin.
- [x] `/manus-routes.json` lýsir `/` og `/projects/:id` routes.
- [x] Server-side Smiðsgreind sendir prompt í Manus LLM, skilar structured íslenskri tillögu og sýnir localized villur.

## Project Workspace — outcome

- [x] Þegar authenticated notandi vistar Smiðsgreindartillögu er hann færður á `/projects/:id` og fær protected workspace-view fyrir nýja project-ið.
- [x] Workspace sækir project úr Neon eftir project ID og authenticated owner; notandi fær ekki aðgang að project-i annars notanda.
- [x] Workspace sýnir project-nafn, upprunalegt prompt, server-staðfesta tillögu, draft-stöðu, vistunardagsetningu og credits-stöðu.
- [x] Workspace sýnir næstu þrjú byggingarskref og responsive mobile navigation í Amplify editorial dark motion stíl.
- [x] Home sýnir raunveruleg recent projects úr Neon og opnar rétt workspace þegar project-kort er valið.
- [x] End-to-end browser-próf tókst: íslenskt prompt var keyrt, Smiðsgreindartillaga birtist, project #1 vistaðist í Neon, credits breyttust úr 72 í 66 og redirect opnaði `/projects/1` með prompt, tillögu og „Tillagan er vistuð í Neon“.

## Sannprófun

- `pnpm check` — passed
- `pnpm build` — passed
- `pnpm test -- --run` — 10 tests passed
- `pnpm db:migrate` — applied successfully with secure Neon runtime value
- `GET /api/health` — 200 OK locally and on public Preview
- Route manifest JSON — valid and includes dynamic workspace route
- Neon schema, foreign keys, indexes og Drizzle migration ledger staðfest með Neon MCP.

## Neon staða

- [x] PostgreSQL/Drizzle schema fyrir `users`, `projects` og `credits_ledger` er tilbúið.
- [x] Amplify Neon project er í Frankfurt með `amplify` database.
- [x] `drizzle/0000_neon_baseline.sql` og `drizzle/0001_p0_hardening.sql` eru í repository.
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
