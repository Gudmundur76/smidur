import { ArrowUpRight, Code2, ImagePlus, Loader2, Palette, Sparkles, WandSparkles, Zap } from "lucide-react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { DESIGN_SKILLS, type DesignSkillId } from "@shared/designSkills";
import { VISUAL_ASSET_COST_CREDITS } from "@shared/const";
import { PROMPT_IDEAS } from "./homeData";

export type ComposerDesignChoice = DesignSkillId | "auto";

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
  withVisual: boolean;
  onWithVisualChange: (value: boolean) => void;
};

export function PromptComposer({ prompt, onPromptChange, onPickIdea, onBuild, isStarting, isAuthenticated, notice, designChoice, onDesignChoiceChange, withVisual, onWithVisualChange }: PromptComposerProps) {
  const { credits } = useModelChoice();
  const total = credits + (withVisual ? VISUAL_ASSET_COST_CREDITS : 0);
  return (
    <div className="composer-wrap">
      <div className={isStarting ? "composer building" : "composer"} aria-busy={isStarting}>
        <div className="composer-top">
          <span className="composer-label"><WandSparkles size={15} />Segðu Amplify hvað þú vilt byggja</span>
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
          placeholder="Til dæmis: Vefsíða fyrir arkitektastofu með verkefnasafni, teymi og fyrirspurnarformi…"
          rows={3}
          aria-label="Lýstu appinu þínu"
        />
        <div className="composer-design">
          <span className="composer-design-label"><Palette size={13} /> Hönnunarskill</span>
          <div className="composer-skills" role="group" aria-label="Hönnunarskill">
            <button type="button" aria-pressed={designChoice === "auto"} className={designChoice === "auto" ? "active" : ""} onClick={() => onDesignChoiceChange("auto")} disabled={isStarting}>
              Sjálfvirkt
            </button>
            {DESIGN_SKILLS.map(skill => (
              <button
                type="button"
                key={skill.id}
                aria-pressed={designChoice === skill.id}
                className={designChoice === skill.id ? "active" : ""}
                onClick={() => onDesignChoiceChange(skill.id)}
                disabled={isStarting}
                title={skill.tagline}
              >
                <span className="composer-skill-swatch" aria-hidden="true">
                  <i style={{ background: skill.tokens.background }} />
                  <i style={{ background: skill.tokens.accent }} />
                  <i style={{ background: skill.tokens.text }} />
                </span>
                {skill.name}
              </button>
            ))}
          </div>
          <label className="composer-visual-toggle">
            <input type="checkbox" checked={withVisual} onChange={event => onWithVisualChange(event.target.checked)} disabled={isStarting} />
            <ImagePlus size={13} aria-hidden="true" />
            <span>Hetjumynd úr Visual Kit í sama stíl <em>+{VISUAL_ASSET_COST_CREDITS} inneignir</em></span>
          </label>
        </div>
        <div className="composer-bottom">
          <div className="prompt-chips" aria-label="Hugmyndir að byrjun">
            {PROMPT_IDEAS.map(item => <button type="button" key={item} onClick={() => onPickIdea(item)}>{item}</button>)}
          </div>
          <div className="composer-actions">
            <span className="credit-estimate"><Zap size={13} />{total} inneignir · endurgreitt ef smíðin mistekst</span>
            <button type="button" className="build-btn" onClick={onBuild} disabled={isStarting}>
              {isStarting ? <><Loader2 size={15} className="spin" /> Ræsi smíði…</> : isAuthenticated ? <>Byggja <ArrowUpRight size={16} /></> : <>Skrá inn og byggja <ArrowUpRight size={16} /></>}
            </button>
          </div>
        </div>
      </div>

      <p className="composer-flow" aria-hidden="true">
        <Code2 size={13} /> Smiðjan opnast strax: þú sérð skipulagið, hverja skrá verða til og lifandi forskoðun — og getur breytt kóðanum sjálf/ur.
      </p>

      {notice && (
        <div className={notice.tone === "warning" ? "composer-notice warning" : "composer-notice"} role="status" aria-live="polite">
          <Sparkles size={14} />{notice.text}
        </div>
      )}
    </div>
  );
}
