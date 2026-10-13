#!/usr/bin/env python3
"""Phase 86: build the public /samstarf (white-label) and /mcp pages from the landing shell.

Reuses the <style>, header and footer from client/public/landing/index.html so the
pages share one look. Re-run after editing the landing page: python3 scripts/build-landing-pages.py
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LANDING = ROOT / "client/public/landing"
SRC = (LANDING / "index.html").read_text(encoding="utf-8")
ORIGIN = "https://amplify.is"


def between(start: str, end: str) -> str:
    i = SRC.index(start)
    j = SRC.index(end, i) + len(end)
    return SRC[i:j]


STYLE = between("<style>", "</style>")
CSP = re.search(r'<meta http-equiv="Content-Security-Policy"[^>]*>', SRC).group(0)
HEADER = between('<header class="top">', "</header>")
FOOTER = between("<footer>", "</footer>")
# Section anchors on the landing page must point back to the front page from sub-pages.
HEADER = re.sub(r'href="#([a-z]+)"', r'href="/#\1"', HEADER)
FOOTER = re.sub(r'href="#([a-z]+)"', r'href="/#\1"', FOOTER)

EXTRA_CSS = """
.page-hero{padding:150px 0 90px;border-bottom:1px solid var(--line);background:radial-gradient(900px 420px at 80% 0%,rgba(216,176,106,.09),transparent 70%)}
.page-hero h1{font-size:clamp(42px,6.4vw,84px);line-height:1;margin-bottom:24px;max-width:16ch}
.page-hero .lede{font-size:18px;margin-bottom:32px}
.cta-row{display:flex;gap:14px;flex-wrap:wrap}
.pfeat{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
.pfeat article{border:1px solid var(--line);padding:28px 26px;background:var(--bg)}
.pfeat h3{margin-bottom:10px}
.pfeat p{color:var(--mute);font-size:15px}
.steps{counter-reset:s;display:grid;gap:0;margin:0;padding:0;list-style:none}
.steps li{counter-increment:s;display:grid;grid-template-columns:64px 1fr;gap:18px;padding:22px 0;border-top:1px solid var(--line)}
.steps li::before{content:"0" counter(s);font-family:var(--mono);color:var(--gold);font-size:13px;letter-spacing:.12em;padding-top:4px}
.steps b{display:block;font-weight:600;margin-bottom:4px}
.steps span{color:var(--mute);font-size:15px}
.price{font-family:var(--serif);font-size:40px;line-height:1}
.price small{font-family:var(--mono);font-size:11px;letter-spacing:.12em;color:var(--mute);display:block;margin-top:8px;text-transform:uppercase}
pre.code{background:var(--card);border:1px solid var(--line);padding:22px;overflow:auto;font-family:var(--mono);font-size:13px;line-height:1.7;color:var(--ink);margin:0}
pre.code .c{color:var(--dim)}
.tbl{width:100%;border-collapse:collapse;font-size:15px}
.tbl th,.tbl td{text-align:left;padding:14px 12px;border-top:1px solid var(--line);vertical-align:top}
.tbl th{font-family:var(--mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--gold);font-weight:400}
.tbl td code{font-family:var(--mono);font-size:13px;color:var(--ink)}
.tbl td{color:var(--mute)}
.note{color:var(--dim);font-size:14px;margin-top:18px}
@media (max-width:860px){.pfeat{grid-template-columns:1fr}.page-hero{padding:120px 0 64px}.tbl{font-size:14px}}
</style>"""

SCRIPT = """<script>
(function () {
  var btn = document.querySelector(".menu-btn"), nav = document.getElementById("nav");
  if (btn && nav) {
    btn.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }
  var els = document.querySelectorAll(".rv");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
    }, { rootMargin: "0px 0px -8% 0px" });
    els.forEach(function (el) { io.observe(el); });
  } else { els.forEach(function (el) { el.classList.add("in"); }); }
})();
</script>"""


def page(path: str, title: str, description: str, ld: list, main: str) -> str:
    url = f"{ORIGIN}{path}"
    graph = json.dumps({"@context": "https://schema.org", "@graph": ld}, ensure_ascii=False, indent=2)
    return f"""<!doctype html>
<html lang="is">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{title}</title>
<meta name="description" content="{description}">
<link rel="canonical" href="{url}">
<link rel="alternate" hreflang="is" href="{url}">
<link rel="alternate" hreflang="x-default" href="{url}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<meta name="theme-color" content="#07080a">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Amplify">
<meta property="og:locale" content="is_IS">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{ORIGIN}/landing/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{description}">
<meta name="twitter:image" content="{ORIGIN}/landing/og.png">
<link rel="alternate" type="text/plain" title="LLM summary" href="{ORIGIN}/llms.txt">
<link rel="preload" href="/landing/v2/fonts/instrument-serif-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/landing/v2/fonts/ibm-plex-mono-400.woff2" as="font" type="font/woff2" crossorigin>
{CSP}
<script type="application/ld+json">
{graph}
</script>
{STYLE.replace("</style>", EXTRA_CSS)}
<script>document.documentElement.className += " js";</script>
</head>
<body>
<a class="skip" href="#efni">Fara beint í efni</a>
{HEADER}

<main id="efni">
{main}
</main>

{FOOTER}

{SCRIPT}
</body>
</html>
"""


def crumbs(path: str, name: str) -> dict:
    return {
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Amplify", "item": f"{ORIGIN}/"},
            {"@type": "ListItem", "position": 2, "name": name, "item": f"{ORIGIN}{path}"},
        ],
    }


def faq(items: list) -> dict:
    return {
        "@type": "FAQPage",
        "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in items
        ],
    }


def faq_html(items: list) -> str:
    return "\n".join(
        f"        <details{' open' if i == 0 else ''}><summary>{q}</summary><p>{a}</p></details>"
        for i, (q, a) in enumerate(items)
    )


# ---------------------------------------------------------------- /samstarf
WL_FAQ = [
    ("Hvað er white-label í Amplify?",
     "White-label leyfir stofu eða fyrirtæki að reka eigin AI-byggjara undir eigin vörumerki og léni. Vélin er Amplify, en viðskiptavinir sjá aðeins nafn, merki og liti samstarfsaðilans."),
    ("Get ég valið hvort ég býð upp á vefi, öpp eða leiki?",
     "Já. Þú velur vélarnar sem þú vilt bjóða: vefsíður, vefforrit, leiki eða allt saman, innan þeirrar áskriftarleiðar sem þú velur."),
    ("Á hvaða tungumáli er viðmótið?",
     "Viðmótið er sjálfgefið á ensku og hægt er að vélþýða það á hvaða tungumál sem er. Leikir og leikjaviðmót eru alltaf á ensku."),
    ("Hvernig virkar inneignarsalan?",
     "Þú ákveður sjálfur verð og gjaldmiðil á inneignarpökkum og selur þá þínum viðskiptavinum. Amplify reiknar heildsöluverð fyrir notaða inneign og mánaðargjald. Restin er þín."),
    ("Hvernig er gert upp?",
     "Mánaðarlega: sala − VSK − greiðslugjöld − heildsöluverð notaðrar inneignar − mánaðargjald = útborgun til samstarfsaðila. Yfirlitið er alltaf sýnilegt í stjórnborðinu."),
    ("Get ég prófað áður en ég skuldbind mig?",
     "Já. Þú getur stofnað prufuaðgang í stjórnborðinu og sett upp vörumerki, vélar, tungumál og inneignarpakka áður en þú opnar fyrir viðskiptavini."),
]

WL_MAIN = f"""  <section class="page-hero" aria-labelledby="wl-title">
    <div class="wrap">
      <p class="eyebrow">White-label · Samstarf</p>
      <h1 id="wl-title">Þinn eigin AI-byggjari. <em>Þitt vörumerki.</em></h1>
      <p class="lede">Rektu vef-, app- og leikjabyggjara undir eigin nafni og léni, keyrðan á vél Amplify. Þú velur vélarnar, tungumálið og verðið á inneigninni, og selur hana beint til þinna viðskiptavina.</p>
      <div class="cta-row">
        <a class="btn btn-gold" href="/white-label">Opna stjórnborð →</a>
        <a class="btn" href="/w/futhark">Sjá sýnidæmi</a>
      </div>
    </div>
  </section>
  <section class="s" id="hvad" aria-labelledby="hvad-title">
    <div class="wrap">
      <div class="s-head rv">
        <div><p class="eyebrow">Hvað færðu</p><h2 id="hvad-title">Allt sem þarf til að <em>selja smíði.</em></h2></div>
        <p class="lede">Engin eigin innviði, engir eigin AI-samningar. Amplify sér um smíði, hýsingu og greiðslur, og þú einbeitir þér að viðskiptavinunum.</p>
      </div>
      <div class="pfeat rv">
        <article><h3>Eigið vörumerki</h3><p>Nafn, merki, litir og eigið lén. Viðskiptavinir sjá aldrei Amplify.</p></article>
        <article><h3>Valfrjálsar vélar</h3><p>Bjóddu upp á vefsíður, vefforrit, leiki eða allt saman, eftir því hvað hentar þínum markaði.</p></article>
        <article><h3>Hvaða tungumál sem er</h3><p>Enska er sjálfgefin og vélþýðing er í boði á önnur mál. Leikir eru alltaf á ensku.</p></article>
        <article><h3>Eigin inneign</h3><p>Þú ákveður pakka, verð og gjaldmiðil. Greiðslur fara í gegnum Stripe.</p></article>
        <article><h3>Gagnsætt uppgjör</h3><p>Mánaðarlegt yfirlit yfir sölu, VSK, gjöld, notkun og útborgun.</p></article>
        <article><h3>Prufuaðgangur</h3><p>Settu allt upp og prófaðu áður en þú opnar fyrir viðskiptavini.</p></article>
      </div>
    </div>
  </section>
  <section class="s alt" id="verd" aria-labelledby="wlverd-title">
    <div class="wrap">
      <div class="s-head rv">
        <div><p class="eyebrow">Áskriftarleiðir</p><h2 id="wlverd-title">Mánaðargjald + <em>heildsöluverð.</em></h2></div>
        <p class="lede">Verð eru án VSK. Heildsöluverð er reiknað á hverja inneign sem viðskiptavinir þínir nota. Söluverðið ákveður þú.</p>
      </div>
      <div class="tiers rv">
        <article class="tier"><span class="tag">Game</span><h3>Vörumerktur leikjabyggjari</h3><p class="price">19.900 kr.<small>á mánuði · 14 kr. á inneign</small></p><ul><li>2D- og 3D-vafraleikir</li><li>Enskt leikjaviðmót</li><li>Eitt lén</li></ul><a class="btn" href="/white-label">Byrja prufu</a></article>
        <article class="tier hot"><span class="tag">Studio</span><h3>Vefir, öpp og leikir</h3><p class="price">49.900 kr.<small>á mánuði · 12 kr. á inneign</small></p><ul><li>Allar þrjár vélar</li><li>Hvaða viðmótstungumál sem er</li><li>Þrjú lén</li></ul><a class="btn btn-gold" href="/white-label">Byrja prufu</a></article>
        <article class="tier"><span class="tag">Agency</span><h3>Mikið magn</h3><p class="price">149.000 kr.<small>á mánuði · 9 kr. á inneign</small></p><ul><li>Lægsta heildsöluverð</li><li>Tíu lén</li><li>Forgangur í smíði</li></ul><a class="btn" href="/white-label">Byrja prufu</a></article>
      </div>
    </div>
  </section>
  <section class="s" id="ferli" aria-labelledby="wlferli-title">
    <div class="wrap">
      <div class="s-head rv">
        <div><p class="eyebrow">Ferli</p><h2 id="wlferli-title">Í loftið á <em>einum degi.</em></h2></div>
        <p class="lede">Uppsetningin fer öll fram í stjórnborðinu á amplify.is.</p>
      </div>
      <ol class="steps rv">
        <li><div><b>Stofnaðu prufuaðgang</b><span>Veldu nafn, slóð og áskriftarleið.</span></div></li>
        <li><div><b>Settu upp vörumerkið</b><span>Merki, litir, tungumál og hvaða vélar þú býður.</span></div></li>
        <li><div><b>Skilgreindu inneignarpakka</b><span>Verð og gjaldmiðill að eigin vali.</span></div></li>
        <li><div><b>Tengdu lénið</b><span>Bættu við léni og beindu því á Amplify.</span></div></li>
        <li><div><b>Opnaðu fyrir viðskiptavini</b><span>Uppgjör birtist mánaðarlega í stjórnborðinu.</span></div></li>
      </ol>
    </div>
  </section>
  <section class="s alt" id="spurningar" aria-labelledby="wlfaq-title">
    <div class="wrap faq">
      <div class="rv"><p class="eyebrow">Spurningar og svör</p><h2 id="wlfaq-title">Um <em>white-label.</em></h2></div>
      <div class="rv">
{faq_html(WL_FAQ)}
      </div>
    </div>
  </section>"""

WL_LD = [
    {
        "@type": "Service",
        "@id": f"{ORIGIN}/samstarf#service",
        "name": "Amplify white-label",
        "serviceType": "White-label AI website, app and game builder",
        "provider": {"@id": f"{ORIGIN}/#org"},
        "areaServed": "Worldwide",
        "url": f"{ORIGIN}/samstarf",
        "offers": [
            {"@type": "Offer", "name": "Game", "price": "19900", "priceCurrency": "ISK"},
            {"@type": "Offer", "name": "Studio", "price": "49900", "priceCurrency": "ISK"},
            {"@type": "Offer", "name": "Agency", "price": "149000", "priceCurrency": "ISK"},
        ],
    },
    crumbs("/samstarf", "White-label"),
    faq(WL_FAQ),
]

# ---------------------------------------------------------------- /mcp
MCP_FAQ = [
    ("Hvað er MCP?",
     "Model Context Protocol (MCP) er opinn staðall sem leyfir AI-aðstoðarmönnum á borð við Claude, Cursor og Manus að tengjast utanaðkomandi þjónustum með öruggum hætti."),
    ("Hvað get ég gert með Amplify MCP?",
     "Listað verkefnin þín, sótt upplýsingar og smíðastöðu, og flutt hvaða verkefni sem er út sem tilbúinn static vef: vefsíðu, app eða leik. Þannig geturðu birt hann á eigin hýsingu og léni."),
    ("Hvernig fæ ég aðgang?",
     "Skráðu þig inn á Amplify, opnaðu Tengingar og búðu til persónulegan API-lykil. Lykillinn sést aðeins einu sinni og þú getur afturkallað hann hvenær sem er."),
    ("Er þetta öruggt?",
     "Já. Lykillinn veitir aðeins lesaðgang að þínum eigin verkefnum. Aðeins SHA-256 hash af honum er geymt, og hann getur hvorki breytt né eytt neinu."),
    ("Get ég birt leik á eigin léni?",
     "Já. Til dæmis: flyttu leikinn út með amplify_export_project, sæktu ZIP-skrána og hladdu henni upp á Netlify, Vercel, Cloudflare Pages eða hvaða static hýsingu sem er undir þínu léni."),
]

MCP_MAIN = f"""  <section class="page-hero" aria-labelledby="mcp-title">
    <div class="wrap">
      <p class="eyebrow">MCP · Model Context Protocol</p>
      <h1 id="mcp-title">Amplify í þínum <em>AI-aðstoðarmanni.</em></h1>
      <p class="lede">Tengdu Claude, Cursor, Manus eða annan MCP-biðlara við Amplify. Listaðu verkefnin þín, fylgstu með smíði og fluttu vefi, öpp og leiki út sem tilbúna static síðu fyrir þína eigin hýsingu.</p>
      <div class="cta-row">
        <a class="btn btn-gold" href="/tengingar">Búa til API-lykil →</a>
        <a class="btn" href="#uppsetning">Sjá uppsetningu</a>
      </div>
    </div>
  </section>
  <section class="s" id="tol" aria-labelledby="tol-title">
    <div class="wrap">
      <div class="s-head rv">
        <div><p class="eyebrow">Tól</p><h2 id="tol-title">Fimm tól, <em>ein slóð.</em></h2></div>
        <p class="lede">Endapunkturinn er <code>{ORIGIN}/api/mcp</code> (Streamable HTTP) með Bearer-lykli.</p>
      </div>
      <div class="rv" style="overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Tól</th><th>Hvað það gerir</th></tr></thead>
          <tbody>
            <tr><td><code>amplify_list_projects</code></td><td>Listar verkefnin þín: vefi, öpp og leiki.</td></tr>
            <tr><td><code>amplify_get_project</code></td><td>Upplýsingar um eitt verkefni: útgáfur, birtingarstaða og nýjustu smíðar.</td></tr>
            <tr><td><code>amplify_get_build_status</code></td><td>Staða nýjustu smíða, svo þú vitir hvenær ný útgáfa er tilbúin.</td></tr>
            <tr><td><code>amplify_export_project</code></td><td>Flytur verkefnið út sem static vef og skilar niðurhalsslóð á ZIP-skrá.</td></tr>
            <tr><td><code>amplify_read_export_file</code></td><td>Skilar einni skrá úr útflutningi, fyrir biðlara sem hlaða skrám upp einni og einni.</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
  <section class="s alt" id="uppsetning" aria-labelledby="upp-title">
    <div class="wrap">
      <div class="s-head rv">
        <div><p class="eyebrow">Uppsetning</p><h2 id="upp-title">Tilbúið á <em>tveimur mínútum.</em></h2></div>
        <p class="lede">Búðu til lykil undir Tengingar og settu hann inn í stillingar MCP-biðlarans.</p>
      </div>
      <div class="rv">
<pre class="code"><span class="c">// mcp.json: Claude Desktop, Cursor og flestir MCP-biðlarar</span>
{{
  "mcpServers": {{
    "amplify": {{
      "url": "{ORIGIN}/api/mcp",
      "headers": {{ "Authorization": "Bearer amp_…" }}
    }}
  }}
}}</pre>
        <p class="note">Lykillinn byrjar á <code>amp_</code> og sést aðeins einu sinni. Ef hann lekur geturðu afturkallað hann strax undir Tengingar.</p>
      </div>
    </div>
  </section>
  <section class="s" id="dami" aria-labelledby="dami-title">
    <div class="wrap">
      <div class="s-head rv">
        <div><p class="eyebrow">Dæmi</p><h2 id="dami-title">Leikur á <em>eigin léni.</em></h2></div>
        <p class="lede">Smíðaðu leik í Amplify og birtu hann svo undir þínu eigin léni, til dæmis futhark.online.</p>
      </div>
      <ol class="steps rv">
        <li><div><b>Smíðaðu í Amplify</b><span>Lýstu leiknum, vefnum eða appinu og láttu vélina smíða.</span></div></li>
        <li><div><b>Biddu aðstoðarmanninn um útflutning</b><span>„Export my FÚÞARK game from Amplify.“ Hann kallar á amplify_export_project.</span></div></li>
        <li><div><b>Hladdu upp á hýsingu</b><span>Netlify, Vercel, Cloudflare Pages eða hvaða static hýsing sem er.</span></div></li>
        <li><div><b>Tengdu lénið</b><span>Beindu léninu á hýsinguna. Kóðinn og lénið eru þín eign.</span></div></li>
      </ol>
    </div>
  </section>
  <section class="s alt" id="spurningar" aria-labelledby="mcpfaq-title">
    <div class="wrap faq">
      <div class="rv"><p class="eyebrow">Spurningar og svör</p><h2 id="mcpfaq-title">Um <em>MCP.</em></h2></div>
      <div class="rv">
{faq_html(MCP_FAQ)}
      </div>
    </div>
  </section>"""

MCP_LD = [
    {
        "@type": "WebAPI",
        "@id": f"{ORIGIN}/mcp#api",
        "name": "Amplify MCP server",
        "description": "Model Context Protocol server for listing, inspecting and exporting Amplify websites, apps and games.",
        "provider": {"@id": f"{ORIGIN}/#org"},
        "documentation": f"{ORIGIN}/mcp",
        "url": f"{ORIGIN}/api/mcp",
    },
    crumbs("/mcp", "MCP"),
    faq(MCP_FAQ),
]

PAGES = {
    "samstarf.html": page(
        "/samstarf",
        "Amplify white-label — Þinn eigin AI-byggjari",
        "Rektu vef-, app- og leikjabyggjara undir eigin vörumerki og léni á vél Amplify. Valfrjálsar vélar, hvaða tungumál sem er og eigin inneignarsala.",
        WL_LD,
        WL_MAIN,
    ),
    "mcp.html": page(
        "/mcp",
        "Amplify MCP — Tengdu AI-aðstoðarmanninn þinn",
        "MCP-þjónn Amplify: tengdu Claude, Cursor eða Manus, listaðu verkefni og fluttu vefi, öpp og leiki út á eigin hýsingu og lén.",
        MCP_LD,
        MCP_MAIN,
    ),
}

for name, html in PAGES.items():
    (LANDING / name).write_text(html, encoding="utf-8")
    print("wrote", LANDING / name, len(html))
