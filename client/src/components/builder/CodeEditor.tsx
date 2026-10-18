import { highlightCode } from "@shared/codeHighlight";
import { useMemo, useRef, type KeyboardEvent } from "react";
import { useT } from "@/lib/i18n";

type CodeEditorProps = {
  path: string;
  value: string;
  readOnly: boolean;
  onChange: (value: string) => void;
};

/**
 * Lightweight code editor: a transparent textarea over a highlighted <pre>. Both share the same
 * font metrics and scroll position, so the caret lines up with the coloured text. Highlighting
 * is rendered as React text nodes (no innerHTML).
 */
export function CodeEditor({ path, value, readOnly, onChange }: CodeEditorProps) {
  const t = useT();
  const lines = useMemo(() => highlightCode(value, path), [value, path]);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const syncScroll = (target: HTMLTextAreaElement) => {
    if (preRef.current) {
      preRef.current.scrollTop = target.scrollTop;
      preRef.current.scrollLeft = target.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = target.scrollTop;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey) return;
    // Tab indents with two spaces; Shift+Tab is left to the browser so keyboard users can leave the editor.
    if (event.shiftKey) return;
    event.preventDefault();
    const target = event.currentTarget;
    const { selectionStart, selectionEnd } = target;
    const next = `${value.slice(0, selectionStart)}  ${value.slice(selectionEnd)}`;
    onChange(next);
    requestAnimationFrame(() => {
      target.selectionStart = target.selectionEnd = selectionStart + 2;
    });
  };

  return (
    <div className={readOnly ? "code-editor readonly" : "code-editor"}>
      <div className="code-editor-gutter" ref={gutterRef} aria-hidden="true">
        {lines.map((_, index) => <span key={index}>{index + 1}</span>)}
      </div>
      <div className="code-editor-body">
        <pre className="code-editor-highlight" ref={preRef} aria-hidden="true">
          {lines.map((tokens, index) => (
            <div key={index} className="code-line">
              {tokens.length === 0 ? "\u200b" : tokens.map((token, tokenIndex) => (
                token.type === "plain" ? token.text : <span key={tokenIndex} className={`tok-${token.type}`}>{token.text}</span>
              ))}
            </div>
          ))}
        </pre>
        <textarea
          className="code-editor-input"
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          aria-label={`${t("Kóði í", "Code in")} ${path}`}
          onChange={event => onChange(event.target.value)}
          onScroll={event => syncScroll(event.currentTarget)}
          onKeyDown={onKeyDown}
        />
      </div>
    </div>
  );
}
