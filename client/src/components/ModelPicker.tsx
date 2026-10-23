import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Cpu } from "lucide-react";
import { useState } from "react";
import { useLang, useT } from "@/lib/i18n";
import { useModelChoice } from "@/lib/modelChoice";

type ModelPickerProps = {
  /** Which side of the trigger the panel aligns to. */
  align?: "start" | "end";
  disabled?: boolean;
  className?: string;
};

/** English copy for the shared AI-model catalog (whose product copy is Icelandic). */
const MODEL_TEXT_EN: Record<string, { label?: string; maker?: string; tagline: string; speed: string }> = {
  auto: { label: "Auto", maker: "Amplify picks", tagline: "The best available model each time, with an automatic fallback if one doesn't respond.", speed: "1–3 min" },
  "gemini-flash": { tagline: "Strongest design: its own artwork, rich and polished pages.", speed: "2–3 min" },
  "gpt-terra": { tagline: "Refined and concise: clean pages with strong typography.", speed: "1–2 min" },
  "deepseek-flash": { tagline: "Fastest: solid, complete pages in about a minute and a half.", speed: "1–2 min" },
  "claude-sonnet": { tagline: "Most comprehensive: the most sections and pages, for larger sites and apps.", speed: "3–4 min" },
  "gpt-52": { tagline: "OpenAI's newest flagship: sharp code and a reliable, steady result.", speed: "2–4 min" },
  "kimi-k3": { tagline: "Huge context (1M tokens) and strong reasoning for large projects.", speed: "2–4 min" },
  "kimi-k31-pro": { tagline: "Newest Kimi: 1M-token context, strong at game code and large projects.", speed: "3–5 min" },
};

/** Lets the user pick which AI model writes the code; the choice is shared across the app. */
export function ModelPicker({ align = "end", disabled = false, className }: ModelPickerProps) {
  const t = useT();
  const { lang } = useLang();
  const { choice, option, options, setChoice } = useModelChoice();
  const [open, setOpen] = useState(false);
  const optionLabel = (lang === "en" ? MODEL_TEXT_EN[option.id]?.label : undefined) ?? option.label;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={className ? `model-picker-trigger ${className}` : "model-picker-trigger"}
          disabled={disabled}
          aria-label={t(`Gervigreind: ${optionLabel}. Velja annað líkan`, `AI model: ${optionLabel}. Choose another model`)}
        >
          <Cpu size={13} aria-hidden="true" />
          <span>{optionLabel}</span>
          {option.tier === "premium" && <em>{t("Vandað", "Premium")}</em>}
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="model-picker-pop" align={align} side="bottom" sideOffset={8} collisionPadding={12}>
          <div className="model-picker-head">
            <strong>{t("Veldu gervigreind", "Choose AI model")}</strong>
            <span>{t("Líkanið sem skrifar kóðann. Tillögur og skipulag nota alltaf hraðasta líkanið.", "The model that writes the code. Suggestions and planning always use the fastest model.")}</span>
          </div>
          <div className="model-picker-list" role="group" aria-label={t("Gervigreindarlíkön", "AI models")}>
            {options.map(item => {
              const selected = item.id === choice;
              const en = lang === "en" ? MODEL_TEXT_EN[item.id] : undefined;
              return (
                <button
                  type="button"
                  key={item.id}
                  className={selected ? "model-option selected" : "model-option"}
                  aria-pressed={selected}
                  disabled={!item.available}
                  onClick={() => {
                    setChoice(item.id);
                    setOpen(false);
                  }}
                >
                  <span className="model-option-top">
                    <strong>{en?.label ?? item.label}</strong>
                    {item.recommended && <em>{t("Mælt með", "Recommended")}</em>}
                    {item.tier === "premium" && <em className="premium">{t("Vandað", "Premium")}</em>}
                    <b>{t(`${item.credits} inneignir`, `${item.credits} build credits`)}</b>
                  </span>
                  <span className="model-option-tagline">{en?.tagline ?? item.tagline}</span>
                  <small>{item.available ? `${en?.maker ?? item.maker} · ${en?.speed ?? item.speed}` : `${en?.maker ?? item.maker} · ${t("Ekki í boði eins og er", "Not available right now")}`}</small>
                  {selected && <Check className="model-option-check" size={15} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <p className="model-picker-foot">{t("Ef valið líkan svarar ekki klárar annað líkan smíðina. Þá er álag fyrir vandað líkan skilað.", "If the selected model doesn't respond, another model finishes the build. Any premium-model surcharge is refunded.")}</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
