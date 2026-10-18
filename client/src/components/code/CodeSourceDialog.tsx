import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { Check, Copy, FileCode2, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useT } from "@/lib/i18n";

type Props = { open: boolean; onOpenChange: (open: boolean) => void; projectId: number; version?: number };

type SourceFile = { path: string; content: string };

function toFiles(value: unknown): SourceFile[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value
      .filter((file): file is SourceFile => Boolean(file) && typeof file.path === "string" && typeof file.content === "string")
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  return Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function CodeSourceDialog({ open, onOpenChange, projectId, version }: Props) {
  const t = useT();
  const sourceQuery = trpc.projects.codeSource.useQuery({ projectId, version }, { enabled: open, retry: false });
  const files = useMemo(() => toFiles(sourceQuery.data?.files), [sourceQuery.data]);
  const [selected, setSelected] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const active = files.find(file => file.path === selected) ?? files.find(file => file.path === "src/App.tsx") ?? files[0];

  const copy = async () => {
    if (!active) return;
    try {
      await navigator.clipboard?.writeText(active.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="code-source-dialog">
        <span className="generated-eyebrow">{t("Frumkóði", "Source code")}{sourceQuery.data ? t(` · Útgáfa ${sourceQuery.data.version}`, ` · Version ${sourceQuery.data.version}`) : ""}</span>
        <DialogTitle className="suggestion-viewer-title">{t("Kóðinn sem Amplify skrifaði", "The code Amplify wrote")}</DialogTitle>
        <DialogDescription className="code-source-intro">{t("React + TypeScript + Tailwind. Breyttu honum með prompti — Amplify heldur utan um útgáfurnar.", "React + TypeScript + Tailwind. Edit it with a prompt — Amplify keeps track of the versions.")}</DialogDescription>
        {sourceQuery.isLoading && <div className="code-source-state"><Loader2 size={16} className="spin" /> {t("Sæki kóðann…", "Fetching the code…")}</div>}
        {sourceQuery.error && <div className="code-source-state" role="alert">{sourceQuery.error.message}</div>}
        {!sourceQuery.isLoading && !sourceQuery.error && files.length === 0 && <div className="code-source-state">{t("Þessi útgáfa hefur engan kóða.", "This version has no code.")}</div>}
        {files.length > 0 && active && (
          <div className="code-source-body">
            <nav className="code-source-files" aria-label={t("Skrár", "Files")}>
              {files.map(file => (
                <button type="button" key={file.path} className={file.path === active.path ? "active" : ""} onClick={() => setSelected(file.path)}>
                  <FileCode2 size={13} aria-hidden="true" /> {file.path}
                </button>
              ))}
            </nav>
            <div className="code-source-view">
              <div className="code-source-toolbar">
                <span>{active.path} · {active.content.split("\n").length} {t("línur", "lines")}</span>
                <button type="button" className="generated-text-button" onClick={() => void copy()}>{copied ? <><Check size={13} /> {t("Afritað", "Copied")}</> : <><Copy size={13} /> {t("Afrita", "Copy")}</>}</button>
              </div>
              <pre tabIndex={0} aria-label={`${t("Innihald", "Contents of")} ${active.path}`}><code>{active.content}</code></pre>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
