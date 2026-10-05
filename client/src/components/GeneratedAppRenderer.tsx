import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, Check, CircleHelp, LayoutDashboard, Pencil, Plus, Sparkles, Trash2, Users, X } from "lucide-react";
import type { AppEntity, AppField, AppPage, AppSpec } from "@shared/appSpec";
import { trpc } from "@/lib/trpc";

type Props = { spec: AppSpec; projectId: number; projectName: string; activePageId?: string; onPageChange: (pageId: string) => void };
type RecordValue = string | number | boolean | null;
type RecordData = Record<string, RecordValue>;

const iconFor = (icon: string) => icon.includes("calendar") ? <CalendarDays size={15} /> : icon.includes("users") ? <Users size={15} /> : icon.includes("help") ? <CircleHelp size={15} /> : <LayoutDashboard size={15} />;

export default function GeneratedAppRenderer({ spec, projectId, projectName, activePageId, onPageChange }: Props) {
  const pageId = activePageId && spec.pages.some(page => page.id === activePageId) ? activePageId : spec.pages[0].id;
  const page = spec.pages.find(item => item.id === pageId) ?? spec.pages[0];
  return <div className="dynamic-generated-app">
    <div className="dynamic-app-heading"><div><span className="generated-eyebrow">{projectName}</span><h1>{page.title}</h1><p>Byggt úr app-spec með {spec.entities.length} {spec.entities.length === 1 ? "entity" : "entities"}.</p></div><button className="generated-primary"><Plus size={15} /> {spec.actions.find(action => action.kind === "create")?.label ?? "Ný aðgerð"}</button></div>
    <div className="dynamic-app-layout">
      <aside className="dynamic-app-nav"><span className="dynamic-app-nav-label">Navigation</span>{spec.navigation.map(item => <button key={item.pageId} className={item.pageId === page.id ? "dynamic-app-nav-item active" : "dynamic-app-nav-item"} onClick={() => onPageChange(item.pageId)}>{iconFor(item.icon)} {item.label}</button>)}</aside>
      <section className="dynamic-app-content"><DynamicPage page={page} spec={spec} projectId={projectId} /></section>
    </div>
  </div>;
}

function DynamicPage({ page, spec, projectId }: { page: AppPage; spec: AppSpec; projectId: number }) {
  const entity = page.entityId ? spec.entities.find(item => item.id === page.entityId) : undefined;
  if (page.layout === "table" && entity) return <DynamicTable entity={entity} projectId={projectId} />;
  if (page.layout === "form" && entity) return <DynamicForm entity={entity} projectId={projectId} />;
  if (page.layout === "empty") return <div className="dynamic-empty"><Sparkles size={28} /><h2>{page.title}</h2><p>Þessi síða er tilbúin fyrir næsta byggingarskref.</p></div>;
  return <DynamicDashboard page={page} entity={entity} spec={spec} />;
}

function DynamicDashboard({ page, entity, spec }: { page: AppPage; entity?: AppEntity; spec: AppSpec }) {
  return <><div className="dynamic-stats"><div><span>Færslur</span><strong>{entity ? entity.fields.length + 2 : 0}</strong><small>Virkar færslur</small></div><div><span>Staða</span><strong>Tilbúið</strong><small className="positive">Spec staðfest</small></div><div><span>Aðgerðir</span><strong>{spec.actions.length}</strong><small>Skilgreindar aðgerðir</small></div></div><div className="dynamic-panel"><div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Yfirlit</span><h2>{page.title}</h2></div><Sparkles size={19} /></div><p className="dynamic-muted">Þetta yfirlit er teiknað beint úr app-spec contractinu. Veldu entity-síðu í navigation til að skoða raunveruleg Neon-gögn.</p><div className="dynamic-action-row">{spec.actions.slice(0, 3).map(action => <button key={action.id} className="dynamic-action">{action.label} <ArrowRight size={13} /></button>)}</div></div></>;
}

function DynamicTable({ entity, projectId }: { entity: AppEntity; projectId: number }) {
  const recordsQuery = trpc.entities.list.useQuery({ projectId, entityId: entity.id }, { retry: false });
  const createMutation = trpc.entities.create.useMutation({ onSuccess: () => { void recordsQuery.refetch(); setFormOpen(false); setDraft({}); } });
  const updateMutation = trpc.entities.update.useMutation({ onSuccess: () => { void recordsQuery.refetch(); setEditingId(null); setDraft({}); } });
  const deleteMutation = trpc.entities.delete.useMutation({ onSuccess: () => void recordsQuery.refetch() });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<RecordData>({});
  const records = recordsQuery.data ?? [];
  const busy = createMutation.isPending || updateMutation.isPending;
  const submit = () => {
    const data = normalizeRecord(entity, draft);
    if (editingId) updateMutation.mutate({ projectId, entityId: entity.id, recordId: editingId, data });
    else createMutation.mutate({ projectId, entityId: entity.id, data });
  };
  return <div className="dynamic-panel"><div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Entity · Neon</span><h2>{entity.pluralLabel}</h2></div><button className="generated-primary" onClick={() => { setDraft({}); setEditingId(null); setFormOpen(true); }}><Plus size={14} /> Ný færsla</button></div>
    {recordsQuery.isLoading && <p className="dynamic-muted">Sæki færslur…</p>}
    {recordsQuery.isError && <p className="dynamic-error">Ekki tókst að sækja færslur.</p>}
    {!recordsQuery.isLoading && records.length === 0 && <div className="dynamic-empty dynamic-empty-inline"><Sparkles size={24} /><h2>Engar færslur enn</h2><p>Búðu til fyrstu færsluna í Neon.</p><button className="generated-primary" onClick={() => setFormOpen(true)}><Plus size={14} /> Bæta við</button></div>}
    {records.length > 0 && <div className="dynamic-table-wrap"><table className="dynamic-table"><thead><tr>{entity.fields.map(field => <th key={field.id}>{field.label}</th>)}<th>Aðgerðir</th></tr></thead><tbody>{records.map(record => <tr key={record.id} className={selectedId === record.id ? "selected" : ""} onClick={() => setSelectedId(record.id)}>{entity.fields.map(field => <td key={field.id}>{formatValue(field, record.data[field.id])}</td>)}<td className="dynamic-row-actions"><button aria-label="Breyta færslu" onClick={event => { event.stopPropagation(); setEditingId(record.id); setDraft(record.data as RecordData); setFormOpen(true); }}><Pencil size={13} /></button><button aria-label="Eyða færslu" onClick={event => { event.stopPropagation(); deleteMutation.mutate({ projectId, entityId: entity.id, recordId: record.id }); }} disabled={deleteMutation.isPending}><Trash2 size={13} /></button></td></tr>)}</tbody></table></div>}
    {formOpen && <div className="dynamic-form-wrap"><div className="dynamic-form-heading"><div><span className="generated-eyebrow">{editingId ? "Breyta færslu" : "Ný færsla"}</span><h3>{entity.label}</h3></div><button className="prompt-editor-close" onClick={() => setFormOpen(false)} aria-label="Loka formi"><X size={15} /></button></div>{entity.fields.map(field => <RecordField key={field.id} field={field} value={draft[field.id]} onChange={value => setDraft(current => ({ ...current, [field.id]: value }))} />)}<button className="generated-primary" onClick={submit} disabled={busy}><Check size={14} /> {busy ? "Vista…" : editingId ? "Uppfæra" : "Vista í Neon"}</button>{(createMutation.error || updateMutation.error) && <p className="dynamic-error">{createMutation.error?.message ?? updateMutation.error?.message}</p>}</div>}
  </div>;
}

function DynamicForm({ entity, projectId }: { entity: AppEntity; projectId: number }) {
  return <DynamicTable entity={entity} projectId={projectId} />;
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
  if (field.type === "datetime" && typeof value === "string") return new Intl.DateTimeFormat("is-IS", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  return String(value);
}
