import { EDITABLE_CODE_PATH, ENTRY_CODE_FILE } from "@shared/codeHighlight";
import { AlertTriangle, FileCode2, FilePlus2, Loader2, RotateCcw, Save, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CodeEditor } from "./CodeEditor";

export type WorkbenchFile = { path: string; content: string };
export type WorkbenchSaveResult = { ok: true; version: number } | { ok: false; errors: string[] };

type CodeWorkbenchProps = {
  files: WorkbenchFile[];
  version: number;
  canEdit: boolean;
  /** The AI is writing a new version; saving would conflict, so the editor is read-only meanwhile. */
  locked: boolean;
  saving: boolean;
  onSave: (input: { baseVersion: number; files: WorkbenchFile[]; summary?: string }) => Promise<WorkbenchSaveResult>;
  onDirtyChange?: (dirty: boolean) => void;
};

const MAX_FILES = 30;

function starterContent(path: string) {
  if (path.endsWith(".css")) return "";
  if (path.endsWith(".ts")) return "export {};\n";
  const name = (path.split("/").pop() ?? "Component").replace(/\.tsx$/, "").replace(/[^A-Za-z0-9]/g, "") || "Component";
  const componentName = name.charAt(0).toUpperCase() + name.slice(1);
  return `export default function ${componentName}() {\n  return <div />;\n}\n`;
}

function sortPaths(paths: string[]) {
  return [...paths].sort((a, b) => (a === ENTRY_CODE_FILE ? -1 : b === ENTRY_CODE_FILE ? 1 : a.localeCompare(b)));
}

export function CodeWorkbench({ files, version, canEdit, locked, saving, onSave, onDirtyChange }: CodeWorkbenchProps) {
  const [base, setBase] = useState<{ version: number; files: WorkbenchFile[] }>({ version, files });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [deleted, setDeleted] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string>(ENTRY_CODE_FILE);
  const [newPath, setNewPath] = useState<string | null>(null);
  const [newPathError, setNewPathError] = useState("");
  const [summary, setSummary] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  const baseMap = useMemo(() => new Map(base.files.map(file => [file.path, file.content])), [base.files]);
  const changedPaths = useMemo(() => {
    const changed = new Set<string>();
    for (const [path, content] of Object.entries(drafts)) if (baseMap.get(path) !== content) changed.add(path);
    deleted.forEach(path => { if (baseMap.has(path)) changed.add(path); });
    return changed;
  }, [drafts, deleted, baseMap]);
  const dirty = changedPaths.size > 0;

  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  // Unmounting (e.g. another version is opened) discards drafts, so the parent must not stay "dirty".
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // A newer version (e.g. written by the AI) replaces the base when there are no unsaved edits.
  useEffect(() => {
    if (version === base.version && files === base.files) return;
    if (!dirty) {
      setBase({ version, files });
      setDrafts({});
      setDeleted(new Set());
      setErrors([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, files]);

  const effectivePaths = useMemo(() => {
    const paths = new Set<string>();
    base.files.forEach(file => { if (!deleted.has(file.path)) paths.add(file.path); });
    Object.keys(drafts).forEach(path => { if (!deleted.has(path)) paths.add(path); });
    return sortPaths(Array.from(paths));
  }, [base.files, drafts, deleted]);

  useEffect(() => {
    if (!effectivePaths.includes(selected)) setSelected(effectivePaths[0] ?? ENTRY_CODE_FILE);
  }, [effectivePaths, selected]);

  const readOnly = !canEdit || locked || saving;
  const stale = dirty && version !== base.version;
  const content = drafts[selected] ?? baseMap.get(selected) ?? "";

  const updateContent = (value: string) => {
    setDrafts(current => ({ ...current, [selected]: value }));
    setErrors([]);
  };

  const revertFile = (path: string) => {
    setDrafts(current => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    setDeleted(current => {
      const next = new Set(current);
      next.delete(path);
      return next;
    });
  };

  const discardAll = () => {
    setBase({ version, files });
    setDrafts({});
    setDeleted(new Set());
    setErrors([]);
    setSummary("");
  };

  const deleteFile = (path: string) => {
    if (path === ENTRY_CODE_FILE) return;
    if (!baseMap.has(path)) {
      revertFile(path);
      return;
    }
    setDeleted(current => new Set(current).add(path));
  };

  const createFile = () => {
    const path = (newPath ?? "").trim();
    if (!EDITABLE_CODE_PATH.test(path)) {
      setNewPathError("Slóðin þarf að byrja á src/ og enda á .tsx, .ts eða .css (t.d. src/components/Verdskra.tsx).");
      return;
    }
    if (effectivePaths.includes(path)) {
      setNewPathError("Skrá með þessari slóð er þegar til.");
      return;
    }
    if (effectivePaths.length >= MAX_FILES) {
      setNewPathError(`Hámarkið er ${MAX_FILES} skrár í verkefni.`);
      return;
    }
    setDeleted(current => {
      const next = new Set(current);
      next.delete(path);
      return next;
    });
    setDrafts(current => ({ ...current, [path]: baseMap.get(path) ?? starterContent(path) }));
    setSelected(path);
    setNewPath(null);
    setNewPathError("");
  };

  const save = async () => {
    if (!dirty || readOnly) return;
    const output = effectivePaths.map(path => ({ path, content: drafts[path] ?? baseMap.get(path) ?? "" }));
    setErrors([]);
    const result = await onSave({ baseVersion: base.version, files: output, summary: summary.trim() || undefined });
    if (result.ok) {
      setSummary("");
      // The parent loads the new version; clearing drafts lets the effect above adopt it.
      setDrafts({});
      setDeleted(new Set());
    } else setErrors(result.errors);
  };

  const fileState = (path: string) => (!baseMap.has(path) ? "new" : changedPaths.has(path) ? "changed" : "");

  return (
    <div className="workbench">
      <aside className="workbench-files" aria-label="Skrár verkefnisins">
        <div className="workbench-files-head">
          <span>Skrár</span>
          {canEdit && (
            <button type="button" className="icon-button small" onClick={() => { setNewPath("src/components/"); setNewPathError(""); }} disabled={readOnly} aria-label="Ný skrá" title="Ný skrá">
              <FilePlus2 size={15} />
            </button>
          )}
        </div>
        {newPath !== null && (
          <form className="workbench-new" onSubmit={event => { event.preventDefault(); createFile(); }}>
            <input value={newPath} onChange={event => { setNewPath(event.target.value); setNewPathError(""); }} aria-label="Slóð nýrrar skráar" autoFocus spellCheck={false} />
            <div className="workbench-new-actions">
              <button type="submit" className="text-button">Búa til</button>
              <button type="button" className="text-button muted" onClick={() => setNewPath(null)}>Hætta við</button>
            </div>
            {newPathError && <p className="workbench-error-inline" role="alert">{newPathError}</p>}
          </form>
        )}
        <ul>
          {effectivePaths.map(path => {
            const state = fileState(path);
            return (
              <li key={path}>
                <button type="button" className={path === selected ? "workbench-file active" : "workbench-file"} onClick={() => setSelected(path)} aria-current={path === selected ? "true" : undefined}>
                  <FileCode2 size={14} aria-hidden="true" />
                  <span className="workbench-file-path" title={path}>{path.replace(/^src\//, "")}</span>
                  {state && <i className={`workbench-dot ${state}`} aria-label={state === "new" ? "Ný skrá" : "Breytt"} />}
                </button>
              </li>
            );
          })}
          {Array.from(deleted).filter(path => baseMap.has(path)).map(path => (
            <li key={`deleted-${path}`}>
              <button type="button" className="workbench-file deleted" onClick={() => revertFile(path)} title="Endurheimta skrána">
                <Undo2 size={14} aria-hidden="true" />
                <span className="workbench-file-path">{path.replace(/^src\//, "")}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="workbench-main" aria-label={`Kóði: ${selected}`}>
        <div className="workbench-tab">
          <span className="workbench-tab-path">{selected}</span>
          <div className="workbench-tab-actions">
            {canEdit && changedPaths.has(selected) && (
              <button type="button" className="text-button muted" onClick={() => revertFile(selected)} disabled={readOnly}><RotateCcw size={13} /> Afturkalla skrá</button>
            )}
            {canEdit && selected !== ENTRY_CODE_FILE && (
              <button type="button" className="text-button muted danger" onClick={() => deleteFile(selected)} disabled={readOnly}><Trash2 size={13} /> Eyða</button>
            )}
          </div>
        </div>
        {stale && (
          <div className="workbench-notice warning" role="status">
            <AlertTriangle size={14} />
            <span>Ný útgáfa ({version}) var vistuð á meðan þú breyttir útgáfu {base.version}. Vistaðu ekki ofan á hana — hentu breytingunum og opnaðu nýju útgáfuna.</span>
            <button type="button" className="text-button" onClick={discardAll}>Opna útgáfu {version}</button>
          </div>
        )}
        {locked && canEdit && <div className="workbench-notice" role="status"><Loader2 size={14} className="spin" /> Amplify er að skrifa nýja útgáfu — ritillinn opnast aftur þegar hún er tilbúin.</div>}
        {!canEdit && <div className="workbench-notice" role="status">Þú hefur lesaðgang að þessu verkefni. Ritstjórar og eigandi geta breytt kóðanum.</div>}
        <CodeEditor key={selected} path={selected} value={content} readOnly={readOnly} onChange={updateContent} />
        {canEdit && (
          <footer className="workbench-save">
            {errors.length > 0 && (
              <div className="workbench-errors" role="alert">
                <strong><AlertTriangle size={14} /> Kóðinn þýddist ekki — ekkert var vistað</strong>
                <ul>{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
              </div>
            )}
            <div className="workbench-save-row">
              <span className="workbench-count">{dirty ? `${changedPaths.size} ${changedPaths.size === 1 ? "breytt skrá" : "breyttar skrár"}` : "Engar óvistaðar breytingar"}</span>
              <input className="workbench-summary" value={summary} onChange={event => setSummary(event.target.value)} maxLength={300} placeholder="Lýsing á breytingu (valfrjálst)" aria-label="Lýsing á breytingu" disabled={!dirty || readOnly} />
              <button type="button" className="text-button muted" onClick={discardAll} disabled={!dirty || saving}>Henda</button>
              <button type="button" className="build-btn small" onClick={() => void save()} disabled={!dirty || readOnly || stale}>
                {saving ? <><Loader2 size={14} className="spin" /> Þýði og vista…</> : <><Save size={14} /> Vista útgáfu</>}
              </button>
            </div>
            <p className="workbench-hint">Handvirkar breytingar eru þýddar á þjóninum og vistaðar sem ný útgáfa. Þær kosta engar inneignir.</p>
          </footer>
        )}
      </section>
    </div>
  );
}
