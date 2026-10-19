import { LANG_COOKIE, langFromAcceptLanguage, parseCookie, type SiteLang } from "./geoLang";

const T = {
  en: {
    lang: "en", title: "Page not found | Amplify.is", h1: "This page is not here.",
    body: "The link may be old, or the address may have a typo. Amplify.is is still here.",
    links: [
      ["Home (English)", "https://amplify.is/en"], ["Forsíða (íslenska)", "https://amplify.is/"],
      ["Open Stofan (build a game or site)", "https://amplify.is/stofa"], ["Play our free games", "https://amplify.is/en#games"],
      ["Telegram bot", "https://t.me/Amplifygamebot"], ["Store", "https://amplify.is/whop-store.html"],
    ],
    foot: "Amplify.is · AI game maker for browser and Telegram games · hello@grow.contact",
  },
  is: {
    lang: "is", title: "Síða fannst ekki | Amplify.is", h1: "Þessi síða er ekki hér.",
    body: "Tengillinn gæti verið orðinn gamall, eða slóðin gæti verið röng. Amplify.is er enn hér.",
    links: [
      ["Forsíða (íslenska)", "https://amplify.is/"], ["Home (English)", "https://amplify.is/en"],
      ["Opna Stofuna (smíða leik eða vef)", "https://amplify.is/stofa"], ["Spila ókeypis leiki", "https://amplify.is/#leikjavel"],
      ["Telegram-botti", "https://t.me/Amplifygamebot"], ["Verslun", "https://amplify.is/whop-store.html"],
    ],
    foot: "Amplify.is · gervigreindarsmiðja fyrir vafraleiki og Telegram · hello@grow.contact",
  },
} as const;

export function notFoundLang(headers: { cookie?: string; "accept-language"?: string }, path: string): SiteLang {
  if (/^\/(personuvernd|stofa|inneign|kostnadur|greidslur|tengingar)(\/|$)/.test(path)) return "is";
  const c = parseCookie(headers.cookie, LANG_COOKIE);
  if (c === "is" || c === "en") return c;
  return langFromAcceptLanguage(headers["accept-language"]);
}

export function renderNotFound(lang: SiteLang): string {
  const t = T[lang];
  const links = t.links.map(([l, h]) => `<li><a href="${h}">${l}</a></li>`).join("");
  return `<!doctype html><html lang="${t.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,follow"><title>${t.title}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="icon" href="/icon-48.png" sizes="48x48" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>body{background:#0b0f0c;color:#E8E1D1;font:16px/1.65 system-ui,sans-serif;max-width:640px;margin:0 auto;padding:64px 20px}h1{font-family:Georgia,serif;color:#C9A24B;font-size:2rem}a{color:#7FB7C9}li{margin:.4em 0}footer{margin-top:3em;font-size:.85rem;opacity:.7}</style></head>
<body><h1>${t.h1}</h1><p>${t.body}</p><ul>${links}</ul><footer>${t.foot}</footer></body></html>`;
}

/** Plain-text 404 stays for asset-like paths so HTML is never served as JS/CSS. */
export function wantsHtml404(path: string): boolean {
  const p = path.split("?", 1)[0];
  return !/\.[a-z0-9]{1,6}$/i.test(p) || /\.html?$/i.test(p);
}
