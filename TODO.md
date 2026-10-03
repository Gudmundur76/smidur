# Amplify frumgerð

- [x] Amplify dashboard sýnir íslenskt UI með premium editorial/dark motion yfirbragði, án Ethan Vale efnis, vörumerkis eða ljósmynda.
- [x] Stór prompt composer leyfir notanda að lýsa appi eða vef á íslensku og prompt-flýtival fyllir composer sjálfkrafa.
- [x] Template-grid sýnir dæmi og sía eftir tegund verkefnis.
- [x] Project cards sýna nýleg eða sýnishorn af verkefnum í sjónrænu grid-i.
- [x] Inneignarstaða og copy útskýra SaaS + þjónustu + pay-as-you-go credits.
- [x] „Byggja“ og „Forskoða“ hnappar sýna virka prototype-endurgjöf.
- [x] Farsímaleiðsögn opnast sem virkur overlay-hamur.
- [x] Responsive framsetning virkar fyrir desktop og mobile.
- [x] `/manus-routes.json` lýsir `/` route.
- [x] Server capability er virkjuð án gagnagrunns.
- [x] `ai.suggest` mutation sendir íslenska hugmynd í Manus LLM server-side.
- [x] Smiðsgreind skilar skipulagðri tillögu: hugmynd, fyrsta útgáfa, skjáir/flæði, gagnagrunnur og næsta skref.
- [x] Villur, timeout og óuppsett service eru sýnd á íslensku í UI.
- [x] Raunprófun með íslenskri bókunarhugmynd skilaði tillögu í preview.

## Sannprófun

- `pnpm check` — passed
- `pnpm build` — passed
- `pnpm test -- --run` — 8 tests passed
- `/api/health` — 200 OK
- Desktop og mobile preview screenshots yfirfarin.

## Næsti áfangi

- Tengja „Nota þessa tillögu“ við project-draft sem geymir prompt og AI-tillögu.
- Bæta við Neon gagnagrunnsmodellum fyrir project, prompt, suggestion og credits ledger.
- Sýna raunverulega project-síðu með stöðu og næstu byggingarskrefum.
