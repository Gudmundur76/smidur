import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Cpu } from "lucide-react";
import { useState } from "react";
import { useModelChoice } from "@/lib/modelChoice";

type ModelPickerProps = {
  /** Which side of the trigger the panel aligns to. */
  align?: "start" | "end";
  disabled?: boolean;
  className?: string;
};

/** Lets the user pick which AI model writes the code; the choice is shared across the app. */
export function ModelPicker({ align = "end", disabled = false, className }: ModelPickerProps) {
  const { choice, option, options, setChoice } = useModelChoice();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={className ? `model-picker-trigger ${className}` : "model-picker-trigger"}
          disabled={disabled}
          aria-label={`Gervigreind: ${option.label}. Velja annað líkan`}
        >
          <Cpu size={13} aria-hidden="true" />
          <span>{option.label}</span>
          {option.tier === "premium" && <em>Vandað</em>}
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="model-picker-pop" align={align} side="bottom" sideOffset={8} collisionPadding={12}>
          <div className="model-picker-head">
            <strong>Veldu gervigreind</strong>
            <span>Líkanið sem skrifar kóðann. Tillögur og skipulag nota alltaf hraðasta líkanið.</span>
          </div>
          <div className="model-picker-list" role="group" aria-label="Gervigreindarlíkön">
            {options.map(item => {
              const selected = item.id === choice;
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
                    <strong>{item.label}</strong>
                    {item.recommended && <em>Mælt með</em>}
                    {item.tier === "premium" && <em className="premium">Vandað</em>}
                    <b>{item.credits} inneignir</b>
                  </span>
                  <span className="model-option-tagline">{item.tagline}</span>
                  <small>{item.available ? `${item.maker} · ${item.speed}` : `${item.maker} · Ekki í boði eins og er`}</small>
                  {selected && <Check className="model-option-check" size={15} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <p className="model-picker-foot">Ef valið líkan svarar ekki klárar annað líkan smíðina. Þá er álagi fyrir vandað líkan skilað.</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
