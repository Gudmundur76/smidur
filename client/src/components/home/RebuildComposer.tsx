import type { inferRouterOutputs } from "@trpc/server";
import { ArrowUpRight, FileText, Globe2, ImageIcon, Images, Loader2, Mail, Palette, RotateCcw, ScanSearch, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { useLang, useT } from "@/lib/i18n";
import type { AppRouter } from "../../../../server/routers";
import { DesignSkillChips, TargetMarketControls, type ComposerDesignChoice, type ComposerNotice } from "./PromptComposer";
import type { SupportedLocale, SupportedMarket } from "@shared/locales";

export type SiteImportSummary = inferRouterOutputs<AppRouter>["siteImport"]["inspect"];

type RebuildComposerProps = {
  url: string;
  onUrlChange: (value: string) => void;
  instruction: string;
  onInstructionChange: (value: string) => void;
  attested: boolean;
  onAttestedChange: (value: boolean) => void;
  summary: SiteImportSummary | null;
  onInspect: () => void;
  isInspecting: boolean;
  onBuild: () => void;
  isStarting: boolean;
  isAuthenticated: boolean;
  notice: ComposerNotice;
  designChoice: ComposerDesignChoice;
  onDesignChoiceChange: (value: ComposerDesignChoice) => void;
  importImages: boolean;
  onImportImagesChange: (value: boolean) => void;
  targetLocale: SupportedLocale;
  targetMarket: SupportedMarket;
  onTargetLocaleChange: (value: SupportedLocale) => void;
  onTargetMarketChange: (value: SupportedMarket) => void;
  onReset: () => void;
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Phase 34 — "Endurgera vef": the visitor pastes an address (e.g. haf-afl.is), Amplify reads the public
 * site for free, shows what it found, and then rebuilds it as real React code in the builder.
 */
export function RebuildComposer(props: RebuildComposerProps) {
  const { url, onUrlChange, instruction, onInstructionChange, attested, onAttestedChange, summary, onInspect, isInspecting, onBuild, isStarting, isAuthenticated, notice, designChoice, onDesignChoiceChange, importImages, onImportImagesChange, targetLocale, targetMarket, onTargetLocaleChange, onTargetMarketChange, onReset } = props;
  const t = useT();
  const { lang } = useLang();
  const { credits } = useModelChoice();
  const busy = isInspecting || isStarting;
  return (
    <div className="composer-wrap">
      <div className={busy ? "composer rebuild building" : "composer rebuild"} aria-busy={busy}>
        <div className="composer-top">
          <span className="composer-label"><Globe2 size={15} />{t("Endurgera vef úr slóð", "Rebuild a site from its address")}</span>
          <ModelPicker disabled={busy} />
        </div>

        <form
          className="rebuild-url-row"
          onSubmit={event => {
            event.preventDefault();
            if (!summary) onInspect();
          }}
        >
          <label className="rebuild-url-field">
            <span className="sr-only">{t("Vefslóð", "Web address")}</span>
            <span className="rebuild-url-prefix" aria-hidden="true">https://</span>
            <input
              id="amplify-rebuild-url"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              value={url}
              maxLength={2048}
              onChange={event => onUrlChange(event.target.value)}
              placeholder="haf-afl.is"
              aria-label={t("Vefslóð sem á að endurgera", "Web address to rebuild")}
              disabled={busy}
            />
          </label>
          {summary ? (
            <button type="button" className="text-button rebuild-reset" onClick={onReset} disabled={busy}>
              <RotateCcw size={14} aria-hidden="true" /> {t("Annar vefur", "Another site")}
            </button>
          ) : (
            <button type="submit" className="build-btn" disabled={busy || !url.trim() || !attested}>
              {isInspecting ? <><Loader2 size={15} className="spin" /> {t("Les vefinn…", "Reading the site…")}</> : isAuthenticated ? <><ScanSearch size={15} /> {t("Skoða vef", "Inspect site")}</> : <>{t("Skrá inn og skoða", "Sign in and inspect")} <ArrowUpRight size={16} /></>}
            </button>
          )}
        </form>

        {!summary && (
          <label className="rebuild-attest">
            <input type="checkbox" checked={attested} onChange={event => onAttestedChange(event.target.checked)} disabled={busy} />
            <span><ShieldCheck size={13} aria-hidden="true" /> {t("Ég á þennan vef eða hef heimild til að nota texta hans og myndir.", "I own this site or have permission to use its text and images.")}</span>
          </label>
        )}

        {isInspecting && (
          <div className="rebuild-scanning" role="status" aria-live="polite">
            <span className="rebuild-scan-bar" aria-hidden="true"><i /></span>
            {t("Les forsíðu og helstu undirsíður, virði robots.txt og safna texta, tengiliðum og myndum… (ókeypis, tekur 5–30 sek.)", "Reading the front page and main subpages, respecting robots.txt and collecting text, contacts and images… (free, takes 5–30 sec.)")}
          </div>
        )}

        {summary && (
          <section className="rebuild-summary" aria-label={t(`Það sem fannst á ${summary.host}`, `What was found on ${summary.host}`)}>
            <header>
              <div>
                <span className="rebuild-kicker">{t("Fannst á", "Found on")} {summary.host}{summary.generator ? ` · ${summary.generator}` : ""}</span>
                <h3>{summary.name}</h3>
                {summary.description && <p>{summary.description}</p>}
              </div>
              {summary.colors.length > 0 && (
                <span className="rebuild-colors" aria-label={t("Litir vörumerkis", "Brand colors")}>
                  {summary.colors.map(color => <i key={color} style={{ background: color }} title={color} />)}
                </span>
              )}
            </header>
            <ul className="rebuild-stats">
              <li><FileText size={13} aria-hidden="true" /> {plural(summary.pages.length, t("síða", "page"), t("síður", "pages"))} · {summary.words.toLocaleString(lang === "en" ? "en-US" : "is-IS")} {t("orð", "words")}</li>
              <li><Images size={13} aria-hidden="true" /> {plural(summary.images.selected, t("mynd", "image"), t("myndir", "images"))}{summary.images.logo ? t(" + merki", " + logo") : ""}</li>
              <li><Mail size={13} aria-hidden="true" /> {summary.contact.emails + summary.contact.phones > 0 ? `${plural(summary.contact.emails, t("netfang", "email"), t("netföng", "emails"))}, ${plural(summary.contact.phones, t("sími", "phone"), t("símar", "phones"))}` : t("Engir tengiliðir", "No contacts")}</li>
              {summary.forms > 0 && <li><Sparkles size={13} aria-hidden="true" /> {plural(summary.forms, t("form", "form"), t("form", "forms"))} {t("(verða virk)", "(will be active)")}</li>}
            </ul>
            <ol className="rebuild-pages" aria-label={t("Síður sem verða endurgerðar", "Pages that will be rebuilt")}>
              {summary.pages.map(page => (
                <li key={page.path}><code>{page.path}</code><span>{page.title || t("Án titils", "Untitled")}</span></li>
              ))}
            </ol>
            {summary.notes.length > 0 && (
              <ul className="rebuild-notes">
                {summary.notes.map(note => <li key={note}>{note}</li>)}
              </ul>
            )}

            <textarea
              id="amplify-rebuild-instruction"
              value={instruction}
              maxLength={1500}
              rows={2}
              onChange={event => onInstructionChange(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  onBuild();
                }
              }}
              placeholder={t("Valfrjálst: hvað á að breytast? T.d. „Nútímalegri, dekkri og með skýrari þjónustusíðu“…", "Optional: what should change? For example “More modern, darker, with a clearer services page”…")}
              aria-label={t("Óskir um endurgerðina", "Rebuild preferences")}
              disabled={isStarting}
            />

            <div className="composer-design">
              <span className="composer-design-label"><Palette size={13} /> {t("Nýtt útlit", "New look")}</span>
              <DesignSkillChips value={designChoice} onChange={onDesignChoiceChange} disabled={isStarting} />
              <TargetMarketControls locale={targetLocale} market={targetMarket} onLocaleChange={onTargetLocaleChange} onMarketChange={onTargetMarketChange} disabled={isStarting} />
              <label className="rebuild-images-toggle">
                <input type="checkbox" checked={importImages} onChange={event => onImportImagesChange(event.target.checked)} disabled={isStarting || summary.images.selected === 0} />
                <span><ImageIcon size={13} aria-hidden="true" /> {t("Nota myndir og merki af vefnum (ókeypis, afritað í Visual Kit)", "Use images and the logo from the site (free, copied into the Visual Kit)")}</span>
              </label>
            </div>

            <div className="composer-bottom">
              <p className="rebuild-fineprint">{t("Textinn er notaður eins og hann er á vefnum — ekkert efni er búið til. Upprunalegi vefurinn breytist ekki.", "The text is used exactly as it appears on the site — no content is generated. The original site is not changed.")}</p>
              <div className="composer-actions">
                <span className="credit-estimate"><Zap size={13} />{t(`${credits} inneignir · endurgreitt ef smíðin mistekst`, `${credits} build credits · refunded if the build fails`)}</span>
                <button type="button" className="build-btn" onClick={onBuild} disabled={isStarting}>
                  {isStarting ? <><Loader2 size={15} className="spin" /> {t("Ræsi smíði…", "Starting build…")}</> : <>{t("Endurgera vef", "Rebuild site")} <ArrowUpRight size={16} /></>}
                </button>
              </div>
            </div>
          </section>
        )}
      </div>

      {notice && (
        <div className={notice.tone === "warning" ? "composer-notice warning" : "composer-notice"} role="status" aria-live="polite">
          <Sparkles size={14} />{notice.text}
        </div>
      )}
    </div>
  );
}
