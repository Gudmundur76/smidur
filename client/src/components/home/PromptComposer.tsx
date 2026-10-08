import { ArrowUpRight, Code2, Loader2, Sparkles, WandSparkles, Zap } from "lucide-react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { PROMPT_IDEAS } from "./homeData";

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
};

export function PromptComposer({ prompt, onPromptChange, onPickIdea, onBuild, isStarting, isAuthenticated, notice }: PromptComposerProps) {
  const { credits } = useModelChoice();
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
        <div className="composer-bottom">
          <div className="prompt-chips" aria-label="Hugmyndir að byrjun">
            {PROMPT_IDEAS.map(item => <button type="button" key={item} onClick={() => onPickIdea(item)}>{item}</button>)}
          </div>
          <div className="composer-actions">
            <span className="credit-estimate"><Zap size={13} />{credits} inneignir · endurgreitt ef smíðin mistekst</span>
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
