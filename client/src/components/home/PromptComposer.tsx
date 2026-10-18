import { ArrowUpRight, Clapperboard, Code2, Globe2, ImageOff, ImagePlus, Loader2, Palette, Sparkles, WandSparkles, Zap, Gamepad2 } from "lucide-react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { DESIGN_SKILLS, type ArtDirection, type DesignSkillId } from "@shared/designSkills";
import { ArtDirectionPicker } from "@/components/design/ArtDirectionPicker";
import { VISUAL_ASSET_COST_CREDITS } from "@shared/const";
import { SUPPORTED_LOCALES, SUPPORTED_MARKETS, inferMarketFromLocale, localeLabel, marketLabel, type SupportedLocale, type SupportedMarket } from "@shared/locales";
import { TargetSelect } from "./TargetSelect";
import { GAME_PROMPT_IDEAS, PROMPT_IDEAS, pick, type Bi } from "./homeData";
import { GAME_LOOKS, GAME_LOOK_LABELS, type GameLook } from "@shared/gameArt";
import { useLang, useT } from "@/lib/i18n";

export type ComposerDesignChoice = DesignSkillId | "auto";
/** Phase 51 — separate command frames: websites/apps vs the game engine. */
export type ComposerEngine = "web" | "game";
/** Visual Kit images generated before the first build (none, one hero, or the three-shot cinematic pack). */
export type ComposerVisualPack = "none" | "hero" | "scenes";

/** English labels for the shared locale/market helpers (whose product copy is Icelandic). */
const LOCALE_LABELS_EN: Record<SupportedLocale, string> = {
  "is-IS": "Icelandic",
  "en-US": "English (US)",
  "da-DK": "Danish",
  "nb-NO": "Norwegian",
  "sv-SE": "Swedish",
  "de-DE": "German",
};
const MARKET_LABELS_EN: Record<SupportedMarket, string> = {
  iceland: "Iceland",
  nordics: "Nordics",
  europe: "Europe",
  "north-america": "North America",
  global: "Global market",
};
/** English names for the shared design-skill catalog (whose product copy is Icelandic). */
const SKILL_NAMES_EN: Partial<Record<DesignSkillId, string>> = {
  "nordic-editorial": "Nordic Editorial",
  "lava-cinematic": "Lava & Light",
  "cinema-story": "Storyboard",
  "warm-craft": "Warm Craft",
  "swiss-grid": "Swiss Grid",
  "soft-calm": "Soft Calm",
  "poster-bold": "Poster Bold",
  "clear-glass": "Clear Glass",
  "product-clarity": "Product Clarity",
};
const SKILL_TAGLINES_EN: Partial<Record<DesignSkillId, string>> = {
  "nordic-editorial": "Calm, bright and refined — like a good design magazine.",
  "lava-cinematic": "Dark, cinematic and bold — for tech and experiences.",
  "cinema-story": "Scenes, light and motion — a site that tells a story like a short film.",
  "warm-craft": "Cozy and personal — for food, crafts and hospitality.",
  "swiss-grid": "Precise, trustworthy and informative — for professional services.",
  "soft-calm": "Quiet and reassuring — for health and wellbeing.",
  "poster-bold": "Loud, graphic and energetic — for events and culture.",
  "clear-glass": "Quiet, precise and fluid — in the spirit of Apple's design principles.",
  "product-clarity": "Clean, fast and practical — for apps and tools.",
};

export function TargetMarketControls({ locale, market, onLocaleChange, onMarketChange, disabled }: { locale: SupportedLocale; market: SupportedMarket; onLocaleChange: (value: SupportedLocale) => void; onMarketChange: (value: SupportedMarket) => void; disabled?: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const localeOptions = SUPPORTED_LOCALES.map(option => ({ value: option, label: lang === "en" ? LOCALE_LABELS_EN[option] : localeLabel(option), hint: option }));
  const marketOptions = SUPPORTED_MARKETS.map(option => ({ value: option, label: lang === "en" ? MARKET_LABELS_EN[option] : marketLabel(option), hint: option }));
  return (
    <div className="composer-target" role="group" aria-label={t("Tungumál og markaður", "Language and market")}>
      <span className="composer-target-label"><Globe2 size={13} aria-hidden="true" /> {t("Markhópur", "Audience")}</span>
      <TargetSelect
        label={t("Tungumál", "Language")}
        options={localeOptions}
        value={locale}
        disabled={disabled}
        onChange={next => {
          const previousMarket = inferMarketFromLocale(locale);
          onLocaleChange(next);
          // Follow the language's likely market unless the user had deliberately picked another one.
          if (market === previousMarket) onMarketChange(inferMarketFromLocale(next));
        }}
      />
      <TargetSelect label={t("Markaður", "Market")} options={marketOptions} value={market} disabled={disabled} onChange={onMarketChange} />
    </div>
  );
}

const VISUAL_PACKS: ReadonlyArray<{ id: ComposerVisualPack; label: Bi; hint: Bi; images: number }> = [
  { id: "none", label: { is: "Engar myndir", en: "No images" }, hint: { is: "Kóðinn notar áferð og liti", en: "The code uses textures and colors" }, images: 0 },
  { id: "hero", label: { is: "Hetjumynd", en: "Hero image" }, hint: { is: "Ein mynd í sama stíl", en: "One image in the same style" }, images: 1 },
  { id: "scenes", label: { is: "Kvikmyndapakki", en: "Cinematic pack" }, hint: { is: "3 samfelldar senur", en: "3 connected scenes" }, images: 3 },
];
export function visualPackImages(pack: ComposerVisualPack) {
  return VISUAL_PACKS.find(item => item.id === pack)?.images ?? 0;
}

export type NoticeTone = "info" | "warning";
export type ComposerNotice = { text: string; tone: NoticeTone } | null;

type PromptComposerProps = {
  prompt: string;
  onPromptChange: (value: string) => void;
  onPickIdea: (value: string) => void;
  onBuild: () => void;
  isStarting: boolean;
  isAuthenticated: boolean;
  notice: ComposerNotice;
  designChoice: ComposerDesignChoice;
  onDesignChoiceChange: (value: ComposerDesignChoice) => void;
  visualPack: ComposerVisualPack;
  onVisualPackChange: (value: ComposerVisualPack) => void;
  targetLocale: SupportedLocale;
  targetMarket: SupportedMarket;
  composerMode: ComposerEngine;
  onTargetLocaleChange: (value: SupportedLocale) => void;
  onTargetMarketChange: (value: SupportedMarket) => void;
  onComposerModeChange: (value: ComposerEngine) => void;
  /** Phase 34: a website address was typed — offer to recreate it instead. */
  rebuildHint?: { host: string; onUse: () => void } | null;
  /** Phase 72: an art direction picked from the art director's three proposals. */
  direction?: ArtDirection | null;
  onDirectionChange?: (value: ArtDirection | null) => void;
  /** Phase 79: game look — 2D (pixel/painted/vector) on the 2D engine or 3D. */
  gameLook?: GameLook;
  onGameLookChange?: (value: GameLook) => void;
  /** Phase 82: 3D-rendered frame animation for 2D characters. */
  animatedCharacters?: boolean;
  onAnimatedCharactersChange?: (value: boolean) => void;
};

/** Design skill chips shared by the idea composer and the "Endurgera vef" composer. */
export function DesignSkillChips({ value, onChange, disabled }: { value: ComposerDesignChoice; onChange: (value: ComposerDesignChoice) => void; disabled?: boolean }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <div className="composer-skills" role="group" aria-label={t("Hönnunarskill", "Design skill")}>
      <button type="button" aria-pressed={value === "auto"} className={value === "auto" ? "active" : ""} onClick={() => onChange("auto")} disabled={disabled}>
        {t("Sjálfvirkt", "Auto")}
      </button>
      {DESIGN_SKILLS.map(skill => (
        <button
          type="button"
          key={skill.id}
          aria-pressed={value === skill.id}
          className={value === skill.id ? "active" : ""}
          onClick={() => onChange(skill.id)}
          disabled={disabled}
          title={lang === "en" ? SKILL_TAGLINES_EN[skill.id] ?? skill.tagline : skill.tagline}
        >
          <span className="composer-skill-swatch" aria-hidden="true">
            <i style={{ background: skill.tokens.background }} />
            <i style={{ background: skill.tokens.accent }} />
            <i style={{ background: skill.tokens.text }} />
          </span>
          {lang === "en" ? SKILL_NAMES_EN[skill.id] ?? skill.name : skill.name}
        </button>
      ))}
    </div>
  );
}

export function PromptComposer({ prompt, onPromptChange, onPickIdea, onBuild, isStarting, isAuthenticated, notice, designChoice, onDesignChoiceChange, visualPack, onVisualPackChange, targetLocale, targetMarket, onTargetLocaleChange, onTargetMarketChange, composerMode, onComposerModeChange, rebuildHint, direction = null, onDirectionChange, gameLook = "auto", onGameLookChange, animatedCharacters = true, onAnimatedCharactersChange }: PromptComposerProps) {
  const t = useT();
  const { lang } = useLang();
  const { credits } = useModelChoice();
  const total = credits + visualPackImages(visualPack) * VISUAL_ASSET_COST_CREDITS;
  const isGame = composerMode === "game";
  const ideas = isGame ? GAME_PROMPT_IDEAS : PROMPT_IDEAS;
  return (
    <div className="composer-wrap">
      <div className={isStarting ? "composer building" : "composer"} aria-busy={isStarting}>
        <div className="composer-mode-tabs" role="tablist" aria-label={t("Skipunarrammi", "Build mode")}>
          <button
            type="button"
            role="tab"
            aria-selected={!isGame}
            className={isGame ? "composer-mode-tab" : "composer-mode-tab active"}
            onClick={() => onComposerModeChange("web")}
            disabled={isStarting}
          >
            <Globe2 size={14} aria-hidden="true" /> {t("Vefsíður & öpp", "Websites & apps")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isGame}
            className={isGame ? "composer-mode-tab active" : "composer-mode-tab"}
            onClick={() => onComposerModeChange("game")}
            disabled={isStarting}
          >
            <Gamepad2 size={14} aria-hidden="true" /> {t("Leikjavél", "Game builder")}
          </button>
        </div>
        <div className="composer-top">
          <span className="composer-label"><WandSparkles size={15} />{isGame ? t("Lýstu leiknum — Amplify byggir hann spilæanlegan", "Describe your game — Amplify builds it playable") : t("Segðu Amplify hvað þú vilt byggja", "Tell Amplify what you want to build")}</span>
          <ModelPicker disabled={isStarting} />
        </div>
        <textarea
          id="amplify-prompt"
          value={prompt}
          maxLength={2000}
          onChange={event => onPromptChange(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onBuild();
            }
          }}
          placeholder={isGame
            ? t("Til dæmis: 3D FPS í gámahöfn í sólsetri — 8 bylgjur, boss á enda, stigatafla…", "For example: wave shooter in a sunset container port — 8 waves, a boss at the end, a leaderboard…")
            : t("Til dæmis: Vefsíða fyrir arkitektastofu með verkefnasafni, teymi og fyrirspurnarformi…", "For example: a website for an architecture studio with a project portfolio, a team section and an enquiry form…")}
          rows={3}
          aria-label={t("Lýstu appinu þínu", "Describe your app")}
        />
        {rebuildHint && (
          <div className="composer-rebuild-hint" role="status">
            <Globe2 size={14} aria-hidden="true" />
            <span>{t("Þetta lítur út eins og vefslóð. Viltu að Amplify lesi", "This looks like a web address. Want Amplify to read")} <strong>{rebuildHint.host}</strong> {t("og endurgeri vefinn?", "and rebuild the site?")}</span>
            <button type="button" onClick={rebuildHint.onUse} disabled={isStarting}>{t("Endurgera vef", "Rebuild site")}</button>
          </div>
        )}
        <div className="composer-modes">
          {isGame ? (
            <div className="composer-game-note" role="note">
              <Gamepad2 size={13} aria-hidden="true" />
              {t("Leikjaviðmót er á ensku (leikmenn búast við því) · stigatafla og sjálfvirk leikprófun fylgja", "Game UI is in English (players expect it) · a leaderboard and automatic playtesting are included")}
            </div>
          ) : null}
          {isGame && onGameLookChange ? (
            <div className="composer-look" role="radiogroup" aria-label="Game look">
              <span className="composer-look-label">Look</span>
              {GAME_LOOKS.map(look => (
                <button
                  key={look}
                  type="button"
                  role="radio"
                  aria-checked={gameLook === look}
                  className={gameLook === look ? "active" : undefined}
                  onClick={() => onGameLookChange(look)}
                  disabled={isStarting}
                  title={look === "auto" ? "Amplify picks 2D or 3D from your brief" : look === "3d" ? "three.js 3D engine" : "Canvas 2D engine with AI sprites"}
                >
                  {GAME_LOOK_LABELS[look]}
                </button>
              ))}
            </div>
          ) : null}
          {isGame && onAnimatedCharactersChange && gameLook !== "3d" ? (
            <button
              type="button"
              role="switch"
              aria-checked={animatedCharacters}
              className={`composer-anim${animatedCharacters ? " active" : ""}`}
              onClick={() => onAnimatedCharactersChange(!animatedCharacters)}
              disabled={isStarting}
              title="2D games: characters are modelled in 3D, rigged and rendered to real animation frames (adds a few minutes to the build)"
            >
              <span className="composer-anim-dot" aria-hidden="true" />
              Animated characters
            </button>
          ) : null}
          {!isGame ? (
            <TargetMarketControls locale={targetLocale} market={targetMarket} onLocaleChange={onTargetLocaleChange} onMarketChange={onTargetMarketChange} disabled={isStarting} />
          ) : null}
        </div>
        <div className="composer-design">
          <span className="composer-design-label"><Palette size={13} /> {t("Hönnunarskill", "Design skill")}</span>
          <DesignSkillChips value={designChoice} onChange={onDesignChoiceChange} disabled={isStarting} />
          {!isGame && onDirectionChange && (
            <ArtDirectionPicker
              prompt={prompt}
              lockSkill={designChoice === "auto" ? null : designChoice}
              locale={targetLocale}
              market={targetMarket}
              selected={direction}
              onSelect={onDirectionChange}
              disabled={isStarting}
              signedOutHint={isAuthenticated ? null : t("Skráðu þig inn til að fá hönnunarstefnur frá listræna stjórnandanum.", "Sign in to get art directions from the art director.")}
              compact
            />
          )}
          <div
            className="composer-visual-pack"
            role="radiogroup"
            aria-label={t("Myndefni úr Visual Kit fyrir fyrstu smíð", "Visual Kit assets for the first build")}
            onKeyDown={event => {
              // APG radio group: arrows move and select, Home/End jump; Tab leaves the group.
              const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
              if (!keys.includes(event.key) || isStarting) return;
              event.preventDefault();
              const index = Math.max(0, VISUAL_PACKS.findIndex(pack => pack.id === visualPack));
              const last = VISUAL_PACKS.length - 1;
              const next = event.key === "Home" ? 0
                : event.key === "End" ? last
                : event.key === "ArrowRight" || event.key === "ArrowDown" ? (index + 1) % VISUAL_PACKS.length
                : (index - 1 + VISUAL_PACKS.length) % VISUAL_PACKS.length;
              onVisualPackChange(VISUAL_PACKS[next].id);
              const radios = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
              radios[next]?.focus();
            }}
          >
            {VISUAL_PACKS.map(pack => {
              const Icon = pack.id === "scenes" ? Clapperboard : pack.id === "hero" ? ImagePlus : ImageOff;
              const active = visualPack === pack.id;
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  key={pack.id}
                  className={active ? "active" : undefined}
                  onClick={() => onVisualPackChange(pack.id)}
                  disabled={isStarting}
                  title={pick(pack.hint, lang)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{pick(pack.label, lang)}</span>
                  <small>{pack.images > 0 ? `+${pack.images * VISUAL_ASSET_COST_CREDITS}` : pick(pack.hint, lang)}</small>
                </button>
              );
            })}
          </div>
        </div>
        <div className="composer-bottom">
          <div className="prompt-chips" aria-label={t("Hugmyndir að byrjun", "Starter ideas")}>
            {ideas.map(item => <button type="button" key={item.is} onClick={() => onPickIdea(pick(item, lang))}>{pick(item, lang)}</button>)}
          </div>
          <div className="composer-actions">
            <span className="credit-estimate"><Zap size={13} />{t(`${total} inneignir · endurgreitt ef smíðin mistekst`, `${total} build credits · refunded if the build fails`)}</span>
            <button type="button" className="build-btn" onClick={onBuild} disabled={isStarting}>
              {isStarting ? <><Loader2 size={15} className="spin" /> {t("Ræsi smíði…", "Starting build…")}</> : isAuthenticated ? <>{t("Byggja", "Build")} <ArrowUpRight size={16} /></> : <>{t("Skrá inn og byggja", "Sign in and build")} <ArrowUpRight size={16} /></>}
            </button>
          </div>
        </div>
      </div>

      <p className="composer-flow" aria-hidden="true">
        <Code2 size={13} /> {isGame
          ? t("Leikurinn byggst sem kóði með three.js/@amplify/game — Amplify leikprófar hann sjálfkrafa og lagar boot-villur áður en þú spilar.", "The game is built as real code with three.js/@amplify/game — Amplify playtests it automatically and fixes boot errors before you play.")
          : t("Smiðjan opnast strax: þú sérð skipulagið, hverja skrá verða til og lifandi forskoðun — og getur breytt kóðanum sjálf/ur.", "The builder opens right away: you see the structure, every file being created and a live preview — and you can edit the code yourself.")}
      </p>

      {notice && (
        <div className={notice.tone === "warning" ? "composer-notice warning" : "composer-notice"} role="status" aria-live="polite">
          <Sparkles size={14} />{notice.text}
        </div>
      )}
    </div>
  );
}
