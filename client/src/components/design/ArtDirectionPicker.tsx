import { trpc } from "@/lib/trpc";
import type { ArtDirection, DesignSkillId } from "@shared/designSkills";
import { fontStack, runtimeFontFaceCss } from "@shared/runtimeFonts";
import type { SupportedLocale, SupportedMarket } from "@shared/locales";
import { Check, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { useT } from "@/lib/i18n";

const FONT_STYLE_ID = "amplify-runtime-fonts";

/** Loads the self-hosted runtime fonts once so direction specimens render in their real typefaces. */
export function useRuntimeFontFaces() {
  useEffect(() => {
    if (document.getElementById(FONT_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = FONT_STYLE_ID;
    // Generated from the allow-listed font table only (no user input).
    style.textContent = runtimeFontFaceCss("");
    document.head.appendChild(style);
  }, []);
}

/** A small poster of one direction: palette, type pairing, concept, voice and signature. */
export function ArtDirectionCard({ direction, selected, onSelect, disabled }: { direction: ArtDirection; selected?: boolean; onSelect?: () => void; disabled?: boolean }) {
  const t = useT();
  const { tokens, fonts } = direction;
  const poster: CSSProperties = {
    background: tokens.background,
    color: tokens.text,
    borderColor: selected ? tokens.accent : tokens.border,
  };
  const display: CSSProperties = {
    fontFamily: fontStack(fonts.display),
    textTransform: direction.displayCase === "uppercase" ? "uppercase" : undefined,
  };
  const body: CSSProperties = { fontFamily: fontStack(fonts.body), color: tokens.muted };
  const mono: CSSProperties = { fontFamily: fontStack(fonts.mono ?? "JetBrains Mono"), color: tokens.muted };
  const content = (
    <>
      <span className="direction-poster" style={poster}>
        <span className="direction-kicker" style={mono}>{direction.mode === "dark" ? t("Dökkt", "Dark") : t("Ljóst", "Light")} · {direction.adjectives.join(" · ")}</span>
        <strong className="direction-name" style={display}>{direction.name}</strong>
        <span className="direction-voice" style={{ ...display, color: tokens.accent }}>„{direction.voiceExamples[0]}“</span>
        <span className="direction-essence" style={body}>{direction.essence}</span>
        <span className="direction-foot">
          <span className="direction-swatches" aria-hidden="true">
            {[tokens.background, tokens.surface, tokens.text, tokens.muted, tokens.accent].map((color, index) => (
              <i key={`${color}-${index}`} style={{ background: color, borderColor: tokens.border }} />
            ))}
          </span>
          <span style={mono}>{fonts.display} / {fonts.body}</span>
        </span>
      </span>
      <span className="direction-meta">
        <span className="direction-movement">{direction.movement} {selected && <Check size={13} aria-label={t("Valið", "Selected")} />}</span>
        <span className="direction-signature">{direction.signature[0]}</span>
      </span>
    </>
  );
  if (!onSelect) return <div className="direction-card static">{content}</div>;
  return (
    <button type="button" className={selected ? "direction-card active" : "direction-card"} aria-pressed={selected} onClick={onSelect} disabled={disabled}>
      {content}
    </button>
  );
}

type PickerProps = {
  /** Composer: the user's description. Design panel: omit and pass projectId. */
  prompt?: string;
  projectId?: number;
  /** A skill the user chose explicitly keeps its palette and fonts. */
  lockSkill?: DesignSkillId | null;
  locale?: SupportedLocale;
  market?: SupportedMarket;
  selected: ArtDirection | null;
  onSelect: (direction: ArtDirection | null) => void;
  disabled?: boolean;
  /** Composer only: shown instead of calling the server when the visitor is signed out. */
  signedOutHint?: string | null;
  compact?: boolean;
};

/** "See 3 art directions": the art director proposes three distinct directions to choose from. */
export function ArtDirectionPicker({ prompt, projectId, lockSkill, locale, market, selected, onSelect, disabled, signedOutHint, compact }: PickerProps) {
  useRuntimeFontFaces();
  const t = useT();
  const generate = trpc.projects.artDirections.useMutation();
  const [directions, setDirections] = useState<ArtDirection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const tooShort = projectId === undefined && (prompt ?? "").trim().length < 10;

  const run = async () => {
    if (generate.isPending || disabled) return;
    if (signedOutHint) { setError(signedOutHint); return; }
    if (tooShort) { setError(t("Lýstu verkefninu aðeins nánar fyrst — þá getur listræni stjórnandinn mótað stefnur.", "Describe the project in a bit more detail first — then the art director can shape directions.")); return; }
    setError(null);
    try {
      const result = await generate.mutateAsync({
        prompt: projectId === undefined ? prompt?.trim() : undefined,
        projectId,
        skillId: lockSkill ?? undefined,
        locale,
        market,
      });
      setDirections(result.directions);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : t("Ekki tókst að móta hönnunarstefnur.", "Could not shape art directions."));
    }
  };

  return (
    <div className={compact ? "direction-picker compact" : "direction-picker"}>
      <div className="direction-picker-head">
        <button type="button" className="text-button" onClick={() => void run()} disabled={disabled || generate.isPending} aria-describedby="direction-picker-help">
          {generate.isPending ? <Loader2 size={13} className="spin" /> : directions.length ? <RefreshCw size={13} /> : <Sparkles size={13} />}
          {generate.isPending ? t(" Listræni stjórnandinn vinnur…", " The art director is working…") : directions.length ? t(" Nýjar stefnur", " New directions") : t(" Sjá 3 hönnunarstefnur", " See 3 art directions")}
        </button>
        <small id="direction-picker-help">
          {lockSkill ? t("Innan litanna og letursins í valda skillinu.", "Within the colors and type of the selected skill.") : t("Hugmynd, litir, letur, uppbygging og rödd — mótað fyrir þetta verkefni. Ókeypis.", "Concept, colors, type, structure and voice — shaped for this project. Free.")}
        </small>
        {selected && (
          <button type="button" className="text-button subtle" onClick={() => onSelect(null)} disabled={disabled}>{t("Hætta við val", "Clear selection")}</button>
        )}
      </div>
      {error && <p className="direction-error" role="alert">{error}</p>}
      {generate.isPending && <p className="direction-status" role="status">{t("Þrjár ólíkar stefnur eru í mótun — tekur yfirleitt 10–30 sekúndur.", "Three distinct directions are taking shape — usually 10–30 seconds.")}</p>}
      {directions.length > 0 && (
        <div className="direction-grid" role="group" aria-label={t("Hönnunarstefnur", "Art directions")}>
          {directions.map((direction, index) => (
            <ArtDirectionCard
              key={`${direction.name}-${index}`}
              direction={direction}
              selected={selected?.name === direction.name && selected.tokens.accent === direction.tokens.accent}
              onSelect={() => onSelect(direction)}
              disabled={disabled}
            />
          ))}
        </div>
      )}
      {selected && directions.length === 0 && <ArtDirectionCard direction={selected} />}
    </div>
  );
}
