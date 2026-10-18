import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/**
 * Minimal UI language layer: Icelandic (site default for Icelandic browsers) and English.
 * Usage in components:  const t = useT();  t("Búa til", "Create")
 * Order is always (Icelandic, English). Game UI and generated content are always English.
 */
export type Lang = "is" | "en";
const KEY = "amplify.lang";

export function detectLang(search = typeof window !== "undefined" ? window.location.search : "", stored?: string | null, nav?: string): Lang {
  const q = new URLSearchParams(search).get("lang");
  if (q === "en" || q === "is") return q;
  if (stored === "en" || stored === "is") return stored;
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
  }, []);
  useEffect(() => { activeLang = lang; document.documentElement.lang = lang; }, [lang]);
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
