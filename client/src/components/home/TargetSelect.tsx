import { Check, ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type TargetSelectOption<T extends string> = { value: T; label: string; hint?: string };

type TargetSelectProps<T extends string> = {
  /** Visible micro-label above the control (Icelandic product copy). */
  label: string;
  options: ReadonlyArray<TargetSelectOption<T>>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
};

const MENU_GAP = 6;
const MENU_MIN_WIDTH = 208;
const VIEWPORT_MARGIN = 12;

/**
 * Custom dark dropdown for the composer (Phase 41). The native <select> popup cannot be styled
 * for the dark Nordic theme, so this renders an accessible listbox in a portal — it stays above
 * the composer's overflow:hidden border box, flips upward near the viewport edge and supports
 * full keyboard navigation (arrows, Home/End, Enter/Space, Escape, Tab).
 */
export function TargetSelect<T extends string>({ label, options, value, onChange, disabled }: TargetSelectProps<T>) {
  const selectedIndex = Math.max(0, options.findIndex(option => option.value === value));
  const selected = options[selectedIndex];
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const [position, setPosition] = useState({ left: 0, top: 0, width: MENU_MIN_WIDTH, dropUp: false });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const listboxId = useId();
  const labelId = useId();
  const valueId = useId();

  const close = useCallback(() => setOpen(false), []);

  const placeMenu = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuHeight = menuRef.current?.offsetHeight ?? Math.min(options.length * 38 + 12, 320);
    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const dropUp = spaceBelow < menuHeight + MENU_GAP && rect.top - VIEWPORT_MARGIN > menuHeight;
    const width = Math.max(rect.width, MENU_MIN_WIDTH);
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left),
      Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN),
    );
    setPosition({ left, top: dropUp ? rect.top - MENU_GAP : rect.bottom + MENU_GAP, width, dropUp });
  }, [options.length]);

  useLayoutEffect(() => {
    if (open) placeMenu();
  }, [open, placeMenu]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      close();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
      triggerRef.current?.focus();
    };
    const onReposition = () => placeMenu();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape, true);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, close, placeMenu]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listboxId}-option-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listboxId]);

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    close();
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setActiveIndex(selectedIndex);
        setOpen(true);
      }
      return;
    }
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex(index => (index + 1) % options.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex(index => (index - 1 + options.length) % options.length);
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        choose(activeIndex);
        break;
      case "Tab":
        close();
        break;
    }
  };

  return (
    <div className="composer-target-field target-select">
      <span className="composer-target-field-label" id={labelId}>{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className="target-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? `${listboxId}-option-${activeIndex}` : undefined}
        aria-labelledby={`${labelId} ${valueId}`}
        disabled={disabled}
        onClick={() => {
          if (!open) setActiveIndex(selectedIndex);
          setOpen(current => !current);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="target-select-value" id={valueId}>{selected.label}</span>
        {selected.hint ? <span className="target-select-hint">{selected.hint}</span> : null}
        <ChevronDown size={13} aria-hidden="true" className="target-select-chevron" />
      </button>
      {open && createPortal(
        <ul
          ref={menuRef}
          id={listboxId}
          role="listbox"
          aria-label={label}
          className={position.dropUp ? "target-select-menu drop-up" : "target-select-menu"}
          style={{ left: position.left, top: position.top, width: position.width }}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            return (
              <li
                key={option.value}
                id={`${listboxId}-option-${index}`}
                role="option"
                aria-selected={isSelected}
                data-active={index === activeIndex || undefined}
                className="target-select-option"
                onPointerEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
              >
                <span className="target-select-option-label">{option.label}</span>
                {option.hint ? <span className="target-select-option-hint">{option.hint}</span> : null}
                {isSelected ? <Check size={13} aria-hidden="true" /> : null}
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </div>
  );
}
