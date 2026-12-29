# Upprunalegi smiðurinn á Cloudflare

Sami þjónn og keyrir á Manus, í einum gámi (Cloudflare Containers) á prufuslóðinni
`https://smidur-prufa.<undirlén>.workers.dev`. Ekkert á amplify.is breytist.

- **Þjónninn** er byggður úr `Dockerfile` í rótinni. Workerinn í `src/` ræsir hann og sendir umferðina áfram.
- **Skrár** eru í R2. Skrá sem vantar er sótt á gömlu slóðina í fyrsta sinn sem einhver biður um hana.
- **Innskráning** er með reikningi á app.amplify.is.
- **Gagnagrunnurinn** er áfram í Neon.

## Uppsetning

Þarf Workers Paid.

1. **Neon:** búðu til nýja grein (branch) af gagnagrunni smiðsins og afritaðu tengistrenginn. Þá snerta prófanir ekki
   raunverulegu gögnin.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → þetta repo, með þessum stillingum:
   - Nafn: `smidur-prufa`
   - Build command: autt
   - Deploy command: `npx wrangler@4 deploy --config cloudflare/wrangler.jsonc`
   - Build variable: `SKIP_DEPENDENCY_INSTALL` = `1` (Docker sér um pakkana)
3. **Leyndarmál**, þegar fyrsta uppsetningin er búin: Settings → Variables and Secrets.
   - `DATABASE_URL`: tengistrengurinn úr skrefi 1
   - `OPENROUTER_API_KEY`: textar, kóði, myndir og hljóð
   - `AMPLIFY_LOGIN_EMAILS`: hverjir komast inn, sjá næsta kafla
   - `TRIPO_API_KEY`: valkvætt, fyrir hreyfanlegar persónur
4. Opnaðu slóðina. Fyrst eftir uppsetningu geta liðið nokkrar mínútur þar til gámurinn svarar.

Hver ný útgáfa á aðalgrein repósins fer sjálfkrafa inn. Gámnum er þá skipt út við næstu heimsókn, þó ekki fyrr en verk
sem eru í smíðum klárast.

## Hverjir komast inn

`AMPLIFY_LOGIN_EMAILS` er listi með kommum á milli. Autt þýðir enginn.

- `anna@example.com`: Anna kemst inn á reikninginn sem er með þetta netfang hér, annars á nýjan reikning.
- `anna@example.com=gamalt@example.com`: Anna skráir sig inn með fyrra netfanginu á app.amplify.is og lendir á reikningnum
  sem er með það seinna hér.
- `*`: allir komast inn, hver á sinn eigin reikning.

Settu netfang ekki á listann nema eigandi þess sé þegar með reikning á app.amplify.is. Þar er hægt að nýskrá sig áður en
netfang er staðfest, svo annars gæti ókunnugur skráð það og lent á reikningnum hér.

## Gott að vita

- **Slepptu lyklum sem senda eitthvað út eða taka við greiðslum** (`TELEGRAM_*`, `WHOP_*`, `STRIPE_*`, `PAYPAL_*`,
  `POSTIZ_*`, `GITHUB_*`) á meðan þetta er prufa. Gagnagrunnurinn er afrit með raunverulegum notendum.
- **Kostnaður:** gámurinn (standard-2) sofnar klukkustund eftir síðustu heimsókn. Í gangi kostar hann um $0,06 á
  klukkustund án álags og mest um $0,13, miðað við verðskrá í desember 2026.
- **Leikjaprófun:** Chromium er í gámnum. Línan `[Game QA] chromium probe` í loggum segir hvort það fer í gang. Ef ekki
  má tengja fjarvafra með `GAME_QA_BROWSER_WS`, eins og á Manus.
- **Loggar** Workersins og gámsins eru undir Observability á Workernum.
- **Eigið lén síðar:** settu `AMPLIFY_PUBLIC_ORIGIN` á nýju slóðina og taktu `HIDE_FROM_SEARCH` út. Annars notar
  smiðurinn áfram fyrstu slóðina sem hann var opnaður á.
- **Vantar hér:** lén samstarfsaðila, undirlén fyrir hvert verkefni og tilkynningar til eiganda (þær fóru um Manus).
  Hjálpartextar MCP-þjónsins nefna enn amplify.is.
- **Wrangler en ekki `cf`:** `cf` þarf `cloudflare.config.ts` í möppunni sem það keyrir í og tæki yfir Vite-bygginguna.
- **Að hætta við:** eyddu Workernum `smidur-prufa`, bucketinu `smidur-prufa-files` og Neon-greininni.
