# Upprunalegi smiðurinn á Cloudflare

Sami þjónn og keyrir á Manus, í einum gámi (Cloudflare Containers) á prufuslóðinni
`https://smidur-prufa.<undirlén>.workers.dev`. Ekkert á amplify.is breytist.

- **Þjónninn** er byggður úr `Dockerfile` í rótinni. Workerinn í `src/` ræsir hann og sendir umferðina áfram.
- **Skrár** eru í R2. Þegar gögnin eru komin sækir þjónninn allar skrár sem þau nefna á gömlu slóðina, og þarf hana ekki
  eftir það. Taflan `file_copy` í gagnagrunninum segir hve margar þær voru og hverjar fundust ekki.
- **Gagnagrunnurinn** er innbyggður (SQLite í Durable Object, innan ESB). Þjónninn sækir gögnin í hann úr Neon í
  fyrstu ræsingu og þarf Neon ekki eftir það.
- **Innskráning** er með reikningi á app.amplify.is.

## Uppsetning

Þarf Workers Paid.

1. **Neon:** búðu til nýja grein (branch) af gagnagrunni smiðsins og afritaðu tengistrenginn. Úr henni eru aðeins lesin
   gögn, og greinin tryggir að þau breytist ekki á meðan.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → þetta repo, með þessum stillingum:
   - Nafn: `smidur-prufa`
   - Build command: autt
   - Deploy command: `npx wrangler@4 deploy --config cloudflare/wrangler.jsonc`
   - Build variable: `SKIP_DEPENDENCY_INSTALL` = `1` (Docker sér um pakkana)
3. **Leyndarmál**, þegar fyrsta uppsetningin er búin: Settings → Variables and Secrets.
   - `DATABASE_URL`: tengistrengurinn úr skrefi 1. Má eyða þegar gögnin eru komin. Líka má sleppa honum, sjá „Gögnin
     flutt án tengistrengs“
   - `OPENROUTER_API_KEY`: valkvætt. Einfaldara er að opna `/api/openrouter/connect` sem stjórnandi þegar smiðurinn er
     kominn í gang og samþykkja hjá OpenRouter. Lykillinn er fyrir texta, kóða, myndir og hljóð; allt annað virkar án hans
   - `AMPLIFY_LOGIN_EMAILS`: hverjir komast inn, sjá næsta kafla
   - `TRIPO_API_KEY`: valkvætt, fyrir hreyfanlegar persónur
4. Opnaðu slóðina. Fyrst eftir uppsetningu geta liðið nokkrar mínútur þar til gámurinn svarar, því þá flytjast gögnin.

Hver ný útgáfa á aðalgrein repósins fer sjálfkrafa inn. Gámnum er þá skipt út við næstu heimsókn, þó ekki fyrr en verk
sem eru í smíðum klárast.

## Gagnagrunnurinn

- **Gögnin flytjast einu sinni**, og hver lína er borin saman við frumritið. Það sem breytist í Neon eftir það skilar sér
  ekki hingað. Ef flutningurinn mistekst stendur ástæðan á síðunni, og hann byrjar upp á nýtt við næstu heimsókn.
- **Töflurnar fylgja `drizzle/schema.ts`.** Breytingar þar taka gildi þegar ný útgáfa fer í gang, án migration-skráa.
  Engum gögnum er eytt: það sem er tekið út úr skránni verður eftir í gagnagrunninum. Dálkur eða tafla sem fær nýtt
  nafn byrjar tóm, en það gamla er þar enn.
- **Að skoða gögnin:** Durable Objects → `smidur-prufa_Database` → Data Studio á dash.cloudflare.com. Hluturinn heitir
  `builder`.
- **Afrit:** `npx cf durable-objects export --worker smidur-prufa --class Database --name builder --jurisdiction eu` gefur
  eina `.sqlite`-skrá. Með `--timestamp` fæst staðan eins og hún var, allt að 30 daga aftur í tímann.
- **Að fara til baka í tíma:** Cloudflare geymir 30 daga sögu, en það þarf nokkrar línur af kóða í `src/database.ts` til
  að endurheimta hana (`onNextSessionRestoreBookmark`).
- **Varúð:** ef Workernum er eytt, eða `Database` tekið út úr `wrangler.jsonc`, eyðast öll gögnin.

### Gögnin flutt án tengistrengs

Workerinn getur lesið Neon-greinina í gegnum Data API með aðgangspassa sem hann undirritar sjálfur. Þá fer lykilorðið að
gagnagrunninum aldrei úr Neon.

1. Kveiktu á Data API á greininni í Neon. Þjónustan sem gefur út passana er „Other“, JWKS-slóðin
   `https://<slóð smiðsins>/.well-known/old-database-keys.json` og JWT Audience `smidur`. Keyrðu svo þetta á henni og ýttu
   á „Refresh schema cache“:

   ```sql
   create view id_counters as select replace(sequencename, '_id_seq', '') as name, last_value as last
     from pg_sequences where schemaname = 'public' and last_value is not null;
   grant usage on schema public to authenticated;
   grant select on all tables in schema public to authenticated;
   grant select on all sequences in schema public to authenticated;
   ```
2. Settu slóð Data API í `OLD_DATABASE_API` í stað `DATABASE_URL` og opnaðu smiðinn.
3. Slökktu á Data API þegar gögnin eru komin. Workerinn hendir lyklinum sínum þá líka.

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
- **Kostnaður:** gámurinn (4 örgjörvar, 6 GB minni) sofnar klukkustund eftir síðustu heimsókn. Í gangi kostar hann um $0,06 á
  klukkustund án álags og mest um $0,13, miðað við verðskrá í desember 2026.
- **Leikjaprófun:** Chromium er í gámnum. Línan `[Game QA] chromium probe` í loggum segir hvort það fer í gang. Ef ekki
  má tengja fjarvafra með `GAME_QA_BROWSER_WS`, eins og á Manus.
- **Loggar** Workersins og gámsins eru undir Observability á Workernum.
- **Á eigin tölvu:** `npx wrangler@4 dev --config cloudflare/wrangler.jsonc` keyrir allt saman, með leyndarmálunum í
  `cloudflare/.dev.vars`. Þarf Docker.
- **Eigið lén síðar:** settu `AMPLIFY_PUBLIC_ORIGIN` á nýju slóðina og taktu `HIDE_FROM_SEARCH` út. Annars notar
  smiðurinn áfram fyrstu slóðina sem hann var opnaður á.
- **Vantar hér:** lén samstarfsaðila, undirlén fyrir hvert verkefni og tilkynningar til eiganda (þær fóru um Manus).
  Hjálpartextar MCP-þjónsins nefna enn amplify.is.
- **Wrangler en ekki `cf`:** `cf` þarf `cloudflare.config.ts` í möppunni sem það keyrir í og tæki yfir Vite-bygginguna.
- **Að hætta við:** eyddu Workernum `smidur-prufa` (gagnagrunnurinn fer með), bucketinu `smidur-prufa-files` og
  Neon-greininni.
