import { useEffect, useState, type CSSProperties } from "react";
import { formatIsDateTime } from "@shared/icelandicDate";
import { ArrowRight, CalendarDays, Check, ChevronLeft, ChevronRight, CircleHelp, LayoutDashboard, Pencil, Plus, Search, Sparkles, Trash2, Users, X } from "lucide-react";
import type { AppAction, AppEntity, AppField, AppPage, AppSpec } from "@shared/appSpec";
import { resolveAppAction } from "@shared/appActions";
import { DESIGN_THEMES, componentLabel, getDesignTheme, themeCssVars, type DesignThemeId } from "@shared/designEngine";
import { trpc } from "@/lib/trpc";
import WebsiteRenderer, { SiteSections } from "@/components/site/WebsiteRenderer";

type Props = {
  spec: AppSpec;
  projectId: number;
  projectName: string;
  activePageId?: string;
  onPageChange: (pageId: string) => void;
  readOnly?: boolean;
  /** Opens the AI suggestion behind this version. Omitted on public share pages. */
  onViewSuggestion?: () => void;
  /** Opens the iterative prompt editor. Omitted on public share pages. */
  onRequestEdit?: () => void;
};
type RecordValue = string | number | boolean | null;
type RecordData = Record<string, RecordValue>;
type CreateRequest = { entityId: string; nonce: number };

const PAGE_SIZE = 10;
const iconFor = (icon: string) => icon.includes("calendar") ? <CalendarDays size={15} /> : icon.includes("users") ? <Users size={15} /> : icon.includes("help") ? <CircleHelp size={15} /> : <LayoutDashboard size={15} />;

export default function GeneratedAppRenderer({ spec, projectId, projectName, activePageId, onPageChange, readOnly = false, onViewSuggestion, onRequestEdit }: Props) {
  const [themeId, setThemeId] = useState<DesignThemeId>(spec.theme.themeId);
  const [createRequest, setCreateRequest] = useState<CreateRequest | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const theme = getDesignTheme(themeId);
  const pageId = activePageId && spec.pages.some(page => page.id === activePageId) ? activePageId : spec.pages[0].id;
  const page = spec.pages.find(item => item.id === pageId) ?? spec.pages[0];
  const createAction = spec.actions.find(action => action.kind === "create");
  const canEdit = !readOnly && Boolean(onRequestEdit);

  const runAction = (action: AppAction) => {
    const resolved = resolveAppAction(action, spec.pages, page.id, { canViewSuggestion: Boolean(onViewSuggestion), readOnly });
    setActionNotice(null);
    switch (resolved.type) {
      case "navigate":
        onPageChange(resolved.pageId);
        return;
      case "openCreate":
        onPageChange(resolved.pageId);
        setCreateRequest({ entityId: resolved.entityId, nonce: Date.now() });
        return;
      case "viewSuggestion":
        onViewSuggestion?.();
        return;
      case "describe":
        setActionNotice(resolved.label);
    }
  };

  const entityCount = spec.entities.length;
  const themeSelect = <label>
    <span>Hönnunarþema</span>
    <select value={themeId} onChange={event => setThemeId(event.target.value as DesignThemeId)} aria-label="Velja hönnunarþema">
      {Object.values(DESIGN_THEMES).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
  </label>;

  if (spec.appType === "website") {
    const landingCount = spec.pages.filter(item => item.layout === "landing").length;
    return <div className={readOnly ? "dynamic-generated-app website-mode public-generated-app" : "dynamic-generated-app website-mode"} data-theme={theme.id} style={themeCssVars(theme) as CSSProperties}>
      {!readOnly && <div className="site-builder-bar">
        <div className="site-builder-meta"><span className="generated-eyebrow">Vefsíða</span><strong>{landingCount} {landingCount === 1 ? "síða" : "síður"} · {page.title}</strong></div>
        <div className="design-engine-toolbar">
          {themeSelect}
          {onViewSuggestion && <button type="button" className="dynamic-action" onClick={onViewSuggestion}>Skoða tillögu <ArrowRight size={13} /></button>}
          {canEdit && <button type="button" className="generated-primary" onClick={onRequestEdit}><Sparkles size={15} /> Fínstilla</button>}
        </div>
      </div>}
      <WebsiteRenderer spec={spec} page={page} projectId={projectId} readOnly={readOnly} onPageChange={onPageChange} />
    </div>;
  }

  return <div className={readOnly ? "dynamic-generated-app public-generated-app" : "dynamic-generated-app"} data-theme={theme.id} style={themeCssVars(theme) as CSSProperties}>
    <div className="dynamic-app-heading">
      <div>
        <span className="generated-eyebrow">{projectName}</span>
        <h1>{page.title}</h1>
        <p>Byggt úr forskrift appsins með {entityCount} {entityCount === 1 ? "gagnaflokki" : "gagnaflokkum"}.</p>
      </div>
      <div className="design-engine-toolbar">
        {themeSelect}
        {createAction
          ? <button type="button" className="generated-primary" onClick={() => runAction(createAction)}><Plus size={15} /> {createAction.label}</button>
          : canEdit && <button type="button" className="generated-primary" onClick={onRequestEdit}><Sparkles size={15} /> Bæta við virkni</button>}
      </div>
    </div>
    <div className="design-engine-meta">
      <span>{theme.description}</span>
      <span>Íhlutir: {spec.designSystem.components.slice(0, 4).map(componentLabel).join(" · ")}{spec.designSystem.components.length > 4 ? " · …" : ""}</span>
    </div>
    {actionNotice && <div className="dynamic-action-notice" role="status">
      <Sparkles size={14} />
      <span>„{actionNotice}“ er ekki enn tengd gögnum eða síðu í þessari útgáfu.</span>
      {canEdit && <button type="button" className="dynamic-action-notice-cta" onClick={onRequestEdit}>Lýsa aðgerðinni <ArrowRight size={13} /></button>}
      <button type="button" className="dynamic-action-notice-close" onClick={() => setActionNotice(null)} aria-label="Loka tilkynningu"><X size={13} /></button>
    </div>}
    <div className="dynamic-app-layout">
      <aside className="dynamic-app-nav">
        <span className="dynamic-app-nav-label">Valmynd</span>
        {spec.navigation.map(item => <button type="button" key={item.pageId} className={item.pageId === page.id ? "dynamic-app-nav-item active" : "dynamic-app-nav-item"} onClick={() => onPageChange(item.pageId)}>{iconFor(item.icon)} {item.label}</button>)}
      </aside>
      <section className="dynamic-app-content">
        <DynamicPage page={page} spec={spec} projectId={projectId} readOnly={readOnly} createRequest={createRequest} onAction={runAction} onPageChange={onPageChange} />
      </section>
    </div>
  </div>;
}

function DynamicPage({ page, spec, projectId, readOnly, createRequest, onAction, onPageChange }: { page: AppPage; spec: AppSpec; projectId: number; readOnly: boolean; createRequest: CreateRequest | null; onAction: (action: AppAction) => void; onPageChange: (pageId: string) => void }) {
  const entity = page.entityId ? spec.entities.find(item => item.id === page.entityId) : undefined;
  if ((page.layout === "table" || page.layout === "form") && entity) {
    const createNonce = createRequest?.entityId === entity.id ? createRequest.nonce : 0;
    return <DynamicTable entity={entity} projectId={projectId} readOnly={readOnly} createNonce={createNonce} />;
  }
  const sections = page.sections ?? [];
  const sectionBlock = sections.length > 0
    ? <div className="site-embedded"><SiteSections sections={sections} keyPrefix={page.id} spec={spec} projectId={projectId} readOnly={readOnly} go={pageId => { if (pageId) onPageChange(pageId); }} /></div>
    : null;
  if (page.layout === "landing") return sectionBlock ?? <div className="dynamic-empty"><Sparkles size={28} /><h2>{page.title}</h2><p>Þessi síða hefur ekkert efni enn.</p></div>;
  if (page.layout === "empty") return <div className="dynamic-empty"><Sparkles size={28} /><h2>{page.title}</h2><p>Þessi síða er tilbúin fyrir næsta byggingarskref.</p></div>;
  return <>{sectionBlock}<DynamicDashboard page={page} spec={spec} onAction={onAction} /></>;
}

function DynamicDashboard({ page, spec, onAction }: { page: AppPage; spec: AppSpec; onAction: (action: AppAction) => void }) {
  const hasData = spec.entities.length > 0;
  return <>
    <div className="dynamic-stats">
      <div><span>Síður</span><strong>{spec.pages.length}</strong><small>Í valmynd appsins</small></div>
      <div><span>Staða</span><strong>Tilbúið</strong><small className="positive">Forskrift staðfest</small></div>
      <div><span>Aðgerðir</span><strong>{spec.actions.length}</strong><small>Skilgreindar aðgerðir</small></div>
    </div>
    <div className="dynamic-panel">
      <div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Yfirlit</span><h2>{page.title}</h2></div><Sparkles size={19} /></div>
      <p className="dynamic-muted">{hasData
        ? "Þetta yfirlit er teiknað beint úr forskrift appsins. Veldu gagnasíðu í valmyndinni til að skoða og skrá raunveruleg gögn."
        : "Þetta yfirlit er teiknað beint úr forskrift appsins. Skoðaðu tillöguna eða lýstu næsta skrefi til að bæta við gagnasíðum."}</p>
      <div className="dynamic-action-row">
        {spec.actions.slice(0, 3).map(action => <button type="button" key={action.id} className="dynamic-action" onClick={() => onAction(action)}>{action.label} <ArrowRight size={13} /></button>)}
      </div>
    </div>
  </>;
}

function DynamicTable({ entity, projectId, readOnly = false, createNonce = 0 }: { entity: AppEntity; projectId: number; readOnly?: boolean; createNonce?: number }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<RecordData>({});
  const queryInput = { projectId, entityId: entity.id, page, pageSize: PAGE_SIZE, search: search.trim() || undefined };
  const recordsQuery = trpc.entities.list.useQuery(queryInput, { enabled: !readOnly, retry: false, placeholderData: previous => previous });
  const createMutation = trpc.entities.create.useMutation({ onSuccess: () => { void recordsQuery.refetch(); setFormOpen(false); setDraft({}); } });
  const updateMutation = trpc.entities.update.useMutation({ onSuccess: () => { void recordsQuery.refetch(); setEditingId(null); setFormOpen(false); setDraft({}); } });
  const deleteMutation = trpc.entities.delete.useMutation({ onSuccess: () => { setSelectedIds(new Set()); void recordsQuery.refetch(); } });
  const bulkDeleteMutation = trpc.entities.bulkDelete.useMutation({ onSuccess: () => { setSelectedIds(new Set()); void recordsQuery.refetch(); } });

  // A spec action such as „Nýr tími“ or „Bóka“ asks this table to open a blank form.
  useEffect(() => {
    if (!createNonce || readOnly) return;
    setDraft({});
    setEditingId(null);
    setFormOpen(true);
  }, [createNonce, readOnly]);

  const records = recordsQuery.data?.records ?? [];
  const total = recordsQuery.data?.total ?? 0;
  const totalPages = recordsQuery.data?.totalPages ?? 1;
  const selectedCount = selectedIds.size;
  const allSelected = records.length > 0 && records.every(record => selectedIds.has(record.id));
  const busy = createMutation.isPending || updateMutation.isPending;
  const submit = () => {
    const data = normalizeRecord(entity, draft);
    if (editingId) updateMutation.mutate({ projectId, entityId: entity.id, recordId: editingId, data });
    else createMutation.mutate({ projectId, entityId: entity.id, data });
  };
  const openNew = () => { setDraft({}); setEditingId(null); setFormOpen(true); };
  const toggleSelected = (recordId: number) => setSelectedIds(current => { const next = new Set(current); if (next.has(recordId)) next.delete(recordId); else next.add(recordId); return next; });
  const toggleAll = () => setSelectedIds(current => allSelected ? new Set([...current].filter(id => !records.some(record => record.id === id))) : new Set([...current, ...records.map(record => record.id)]));
  const changeSearch = (value: string) => { setSearch(value); setPage(1); setSelectedIds(new Set()); };
  const changePage = (nextPage: number) => { setPage(nextPage); setSelectedIds(new Set()); };

  if (readOnly) return <div className="dynamic-panel public-data-placeholder"><div className="dynamic-empty"><Sparkles size={24} /><h2>{entity.pluralLabel}</h2><p>Þetta er opin forskoðun. Raunveruleg gögn birtast aðeins eftir innskráningu.</p></div></div>;
  return <div className="dynamic-panel">
    <div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Gögn · Neon</span><h2>{entity.pluralLabel}</h2></div><button type="button" className="generated-primary" onClick={openNew}><Plus size={14} /> Ný færsla</button></div>
    <div className="dynamic-table-toolbar">
      <label className="dynamic-search"><Search size={14} /><input value={search} onChange={event => changeSearch(event.target.value)} placeholder={`Leita í ${entity.pluralLabel.toLowerCase()}…`} aria-label={`Leita í ${entity.pluralLabel}`} /></label>
      <span className="dynamic-result-count">{total} {total === 1 ? "færsla" : "færslur"}</span>
      {selectedCount > 0 && <button type="button" className="dynamic-bulk-delete" onClick={() => bulkDeleteMutation.mutate({ projectId, entityId: entity.id, recordIds: [...selectedIds] })} disabled={bulkDeleteMutation.isPending}><Trash2 size={13} /> Eyða völdum ({selectedCount})</button>}
    </div>
    {recordsQuery.isLoading && <p className="dynamic-muted">Sæki færslur…</p>}
    {recordsQuery.isError && <p className="dynamic-error">Ekki tókst að sækja færslur.</p>}
    {!recordsQuery.isLoading && records.length === 0 && <div className="dynamic-empty dynamic-empty-inline"><Sparkles size={24} /><h2>{search ? "Engar niðurstöður" : "Engar færslur enn"}</h2><p>{search ? "Prófaðu annað leitarorð." : "Búðu til fyrstu færsluna."}</p>{!search && <button type="button" className="generated-primary" onClick={openNew}><Plus size={14} /> Bæta við</button>}</div>}
    {records.length > 0 && <>
      <div className="dynamic-table-wrap"><table className="dynamic-table">
        <thead><tr><th className="dynamic-select-cell"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Velja allar sýndar færslur" /></th>{entity.fields.map(field => <th key={field.id}>{field.label}</th>)}<th>Aðgerðir</th></tr></thead>
        <tbody>{records.map(record => <tr key={record.id} className={selectedIds.has(record.id) ? "selected" : ""} onClick={() => toggleSelected(record.id)}>
          <td className="dynamic-select-cell"><input type="checkbox" checked={selectedIds.has(record.id)} onChange={() => toggleSelected(record.id)} onClick={event => event.stopPropagation()} aria-label={`Velja færslu ${record.id}`} /></td>
          {entity.fields.map(field => <td key={field.id}>{formatValue(field, record.data[field.id])}</td>)}
          <td className="dynamic-row-actions">
            <button type="button" aria-label="Breyta færslu" onClick={event => { event.stopPropagation(); setEditingId(record.id); setDraft(record.data as RecordData); setFormOpen(true); }}><Pencil size={13} /></button>
            <button type="button" aria-label="Eyða færslu" onClick={event => { event.stopPropagation(); deleteMutation.mutate({ projectId, entityId: entity.id, recordId: record.id }); }} disabled={deleteMutation.isPending}><Trash2 size={13} /></button>
          </td>
        </tr>)}</tbody>
      </table></div>
      <div className="dynamic-pagination"><span>Sýni síðu {page} af {totalPages}</span><div><button type="button" onClick={() => changePage(page - 1)} disabled={page <= 1}><ChevronLeft size={14} /> Fyrri</button><button type="button" onClick={() => changePage(page + 1)} disabled={page >= totalPages}>Næsta <ChevronRight size={14} /></button></div></div>
    </>}
    {formOpen && <div className="dynamic-form-wrap">
      <div className="dynamic-form-heading"><div><span className="generated-eyebrow">{editingId ? "Breyta færslu" : "Ný færsla"}</span><h3>{entity.label}</h3></div><button type="button" className="prompt-editor-close" onClick={() => setFormOpen(false)} aria-label="Loka formi"><X size={15} /></button></div>
      {entity.fields.map(field => <RecordField key={field.id} field={field} value={draft[field.id]} onChange={value => setDraft(current => ({ ...current, [field.id]: value }))} />)}
      <button type="button" className="generated-primary" onClick={submit} disabled={busy}><Check size={14} /> {busy ? "Vista…" : editingId ? "Uppfæra" : "Vista færslu"}</button>
    </div>}
    {(createMutation.error || updateMutation.error || deleteMutation.error || bulkDeleteMutation.error) && <p className="dynamic-error" role="alert">{createMutation.error?.message ?? updateMutation.error?.message ?? deleteMutation.error?.message ?? bulkDeleteMutation.error?.message}</p>}
  </div>;
}

function RecordField({ field, value, onChange }: { field: AppField; value: RecordValue | undefined; onChange: (value: RecordValue) => void }) {
  const common = { className: "dynamic-record-input", value: value === null || value === undefined ? "" : String(value), onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange(event.target.value) };
  return <label className="dynamic-field"><span>{field.label}{field.required ? " *" : ""}</span>{field.type === "textarea" ? <textarea {...common} rows={3} /> : field.type === "select" ? <select {...common}><option value="">Veldu…</option>{field.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : field.type === "boolean" ? <input type="checkbox" checked={Boolean(value)} onChange={event => onChange(event.target.checked)} /> : <input {...common} type={field.type === "number" || field.type === "currency" ? "number" : "text"} placeholder={field.type === "datetime" ? "2026-10-12T08:00" : field.label} />}</label>;
}

function normalizeRecord(entity: AppEntity, draft: RecordData): RecordData {
  return Object.fromEntries(entity.fields.filter(field => draft[field.id] !== undefined && draft[field.id] !== "").map(field => [field.id, field.type === "number" || field.type === "currency" ? Number(draft[field.id]) : draft[field.id]]));
}

function formatValue(field: AppField, value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (field.type === "boolean") return value ? "Já" : "Nei";
  if (field.type === "datetime" && typeof value === "string") return formatIsDateTime(value);
  return String(value);
}
