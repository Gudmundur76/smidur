import { ArrowUpRight, Sparkles, WandSparkles, Zap } from "lucide-react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { PROMPT_IDEAS, themeLabel } from "./homeData";

export type NoticeTone = "info" | "warning";
export type ComposerNotice = { text: string; tone: NoticeTone } | null;

type DesignPlanSummary = { themeId: string; components: unknown[] };

type PromptComposerProps = {
  prompt: string;
  onPromptChange: (value: string) => void;
  onPickIdea: (value: string) => void;
  onBuild: () => void;
  isBuilding: boolean;
  isAuthenticated: boolean;
  notice: ComposerNotice;
  suggestion?: string;
  designPlan?: DesignPlanSummary;
  onSave: () => void;
  isSaving: boolean;
  isSaved: boolean;
};

export function PromptComposer({ prompt, onPromptChange, onPickIdea, onBuild, isBuilding, isAuthenticated, notice, suggestion, designPlan, onSave, isSaving, isSaved }: PromptComposerProps) {
  const { credits } = useModelChoice();
  return (
    <div className="composer-wrap">
      <div className={isBuilding ? "composer building" : "composer"} aria-busy={isBuilding}>
        <div className="composer-top">
          <span className="composer-label"><WandSparkles size={15} />Segðu Amplify hvað þú vilt byggja</span>
          <ModelPicker disabled={isSaving || isSaved} />
        </div>
        <textarea
          id="amplify-prompt"
          value={prompt}
          maxLength={2000}
          onChange={event => onPromptChange(event.target.value)}
          placeholder="Til dæmis: Búðu til bókunarkerfi fyrir litla snyrtistofu…"
          rows={3}
          aria-label="Lýstu appinu þínu"
        />
        <div className="composer-bottom">
          <div className="prompt-chips" aria-label="Hugmyndir að byrjun">
            {PROMPT_IDEAS.map(item => <button type="button" key={item} onClick={() => onPickIdea(item)}>{item}</button>)}
          </div>
          <div className="composer-actions">
            <span className="credit-estimate"><Zap size={13} />{credits} inneignir við vistun</span>
            <button type="button" className="build-btn" onClick={onBuild} disabled={isBuilding}>
              {isBuilding ? "Mótar…" : isAuthenticated ? <>Byggja <ArrowUpRight size={16} /></> : <>Skrá inn og byggja <ArrowUpRight size={16} /></>}
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className={notice.tone === "warning" ? "composer-notice warning" : "composer-notice"} role="status" aria-live="polite">
          <Sparkles size={14} />{notice.text}
        </div>
      )}

      {suggestion && (
        <div className="suggestion-card">
          <div className="suggestion-heading">
            <span><Sparkles size={15} />Tillaga frá Smiðsgreind</span>
            <small>{isSaved ? "Vistuð í Neon" : "Fyrsta útgáfa"}</small>
          </div>
          <div className="suggestion-body">{suggestion}</div>
          {designPlan && (
            <div className="planner-summary">
              <span className="planner-kicker">UX skipuleggjari</span>
              <strong>{themeLabel(designPlan.themeId)}</strong>
              <span>{designPlan.components.length} staðlaðir íhlutir · íslenskt viðmót</span>
            </div>
          )}
          <button type="button" className="suggestion-cta" onClick={onSave} disabled={isSaving || isSaved}>
            {isSaving ? "Byggi síðurnar…" : isSaved ? "Opna vinnusvæði…" : <>Nota þessa tillögu <ArrowUpRight size={15} /></>}
          </button>
        </div>
      )}
    </div>
  );
}
