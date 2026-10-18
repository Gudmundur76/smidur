import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * Minimal UI language layer: Icelandic (site default for Icelandic browsers) and English.
 * Usage in components:  const t = useT();  t("Búa til", "Create")
 * Order is always (Icelandic, English). Game UI and generated content are always English.
 */
export type Lang = "is" | "en";
const KEY = "amplify.lang";

const COOKIE = "amplify_lang";
function readCookieLang(): string | null {
  try {
    const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  } catch { return null; }
}
function writeCookieLang(l: Lang) {
  try { document.cookie = `${COOKIE}=${l}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* ignore */ }
}
/** True when the visitor (or the URL) made an explicit language choice that geography must not override. */
function hasExplicitChoice(search = window.location.search): boolean {
  const q = new URLSearchParams(search).get("lang");
  if (q === "en" || q === "is") return true;
  let stored: string | null = null;
  try { stored = localStorage.getItem(KEY); } catch { /* blocked */ }
  const c = readCookieLang();
  return stored === "en" || stored === "is" || c === "en" || c === "is";
}
export function detectLang(search = typeof window !== "undefined" ? window.location.search : "", stored?: string | null, nav?: string): Lang {
  const q = new URLSearchParams(search).get("lang");
  if (q === "en" || q === "is") return q;
  if (stored === "en" || stored === "is") return stored;
  const c = typeof document !== "undefined" ? readCookieLang() : null;
  if (c === "en" || c === "is") return c;
  const n = (nav ?? (typeof navigator !== "undefined" ? navigator.language : "") ?? "").toLowerCase();
  return n.startsWith("is") ? "is" : "en";
}

type Ctx = { lang: Lang; setLang: (l: Lang) => void };
const LangContext = createContext<Ctx>({ lang: "en", setLang: () => {} });

/** Last language rendered by LangProvider (module-level helpers outside React read it via getLang). */
let activeLang: Lang | null = null;

/** Current UI language for non-React code (module helpers that build user-facing strings). */
export function getLang(): Lang {
  if (activeLang) return activeLang;
  let stored: string | null = null;
  try { stored = localStorage.getItem(KEY); } catch { /* storage blocked in iframes */ }
  return detectLang(window.location.search, stored);
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(KEY); } catch { /* storage blocked in iframes */ }
    return detectLang(window.location.search, stored);
  });
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
    writeCookieLang(l);
  }, []);
  useEffect(() => { activeLang = lang; document.documentElement.lang = lang; }, [lang]);
  // No explicit choice yet: Iceland -> Icelandic, every other country -> English (server reads proxy country headers).
  useEffect(() => {
    if (hasExplicitChoice()) return;
    const ctl = new AbortController();
    fetch("/api/geo", { signal: ctl.signal, credentials: "same-origin" })
      .then(r => (r.ok ? r.json() : null))
      .then((g: { lang?: string } | null) => {
        if ((g?.lang === "en" || g?.lang === "is") && !hasExplicitChoice()) setLangState(g.lang);
      })
      .catch(() => { /* keep the browser-language guess */ });
    return () => ctl.abort();
  }, []);
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);

/** t(icelandic, english) */
export function useT() {
  const { lang } = useLang();
  return useCallback((is: string, en: string) => (lang === "en" ? en : is), [lang]);
}

/** Small IS/EN toggle. */
export function LangSwitch({ className = "" }: { className?: string }) {
  const { lang, setLang } = useLang();
  const btn = (l: Lang, label: string) => (
    <button
      type="button"
      onClick={() => setLang(l)}
      aria-pressed={lang === l}
      className={`px-2 py-1 text-xs rounded ${lang === l ? "bg-white/15 text-white" : "text-white/60 hover:text-white"}`}
    >{label}</button>
  );
  return (
    <div className={`inline-flex items-center gap-0.5 rounded border border-white/15 ${className}`} role="group" aria-label="Language">
      {btn("en", "EN")}{btn("is", "IS")}
    </div>
  );
}
