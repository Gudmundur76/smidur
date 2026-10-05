import { useState } from "react";
import { ArrowRight, CalendarDays, Check, CircleHelp, LayoutDashboard, Plus, Sparkles, Users } from "lucide-react";
import type { AppEntity, AppPage, AppSpec } from "@shared/appSpec";

type Props = { spec: AppSpec; projectName: string; activePageId?: string; onPageChange: (pageId: string) => void };

const iconFor = (icon: string) => icon.includes("calendar") ? <CalendarDays size={15} /> : icon.includes("users") ? <Users size={15} /> : icon.includes("help") ? <CircleHelp size={15} /> : <LayoutDashboard size={15} />;

export default function GeneratedAppRenderer({ spec, projectName, activePageId, onPageChange }: Props) {
  const pageId = activePageId && spec.pages.some(page => page.id === activePageId) ? activePageId : spec.pages[0].id;
  const page = spec.pages.find(item => item.id === pageId) ?? spec.pages[0];
  return <div className="dynamic-generated-app">
    <div className="dynamic-app-heading"><div><span className="generated-eyebrow">{projectName}</span><h1>{page.title}</h1><p>Byggt úr app-spec með {spec.entities.length} {spec.entities.length === 1 ? "entity" : "entities"}.</p></div><button className="generated-primary"><Plus size={15} /> {spec.actions.find(action => action.kind === "create")?.label ?? "Ný aðgerð"}</button></div>
    <div className="dynamic-app-layout">
      <aside className="dynamic-app-nav"><span className="dynamic-app-nav-label">Navigation</span>{spec.navigation.map(item => <button key={item.pageId} className={item.pageId === page.id ? "dynamic-app-nav-item active" : "dynamic-app-nav-item"} onClick={() => onPageChange(item.pageId)}>{iconFor(item.icon)} {item.label}</button>)}</aside>
      <section className="dynamic-app-content"><DynamicPage page={page} spec={spec} /></section>
    </div>
  </div>;
}

function DynamicPage({ page, spec }: { page: AppPage; spec: AppSpec }) {
  const entity = page.entityId ? spec.entities.find(item => item.id === page.entityId) : undefined;
  if (page.layout === "table" && entity) return <DynamicTable entity={entity} spec={spec} />;
  if (page.layout === "form" && entity) return <DynamicForm entity={entity} />;
  if (page.layout === "empty") return <div className="dynamic-empty"><Sparkles size={28} /><h2>{page.title}</h2><p>Þessi síða er tilbúin fyrir næsta byggingarskref.</p></div>;
  return <DynamicDashboard page={page} entity={entity} spec={spec} />;
}

function DynamicDashboard({ page, entity, spec }: { page: AppPage; entity?: AppEntity; spec: AppSpec }) {
  return <><div className="dynamic-stats"><div><span>Í dag</span><strong>{entity ? entity.fields.length + 2 : 4}</strong><small>Virkar færslur</small></div><div><span>Staða</span><strong>Tilbúið</strong><small className="positive">Spec staðfest</small></div><div><span>Aðgerðir</span><strong>{spec.actions.length}</strong><small>Skilgreindar aðgerðir</small></div></div><div className="dynamic-panel"><div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Yfirlit</span><h2>{page.title}</h2></div><Sparkles size={19} /></div><p className="dynamic-muted">Þetta yfirlit er teiknað beint úr app-spec contractinu. Veldu síðu í navigation til að skoða entity gögn og form.</p><div className="dynamic-action-row">{spec.actions.slice(0, 3).map(action => <button key={action.id} className="dynamic-action" onClick={() => undefined}>{action.label} <ArrowRight size={13} /></button>)}</div></div></>;
}

function DynamicTable({ entity, spec }: { entity: AppEntity; spec: AppSpec }) {
  const [selected, setSelected] = useState<string | null>(null);
  const rows = ["Dæmi 1", "Dæmi 2", "Dæmi 3"];
  return <div className="dynamic-panel"><div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Entity</span><h2>{entity.pluralLabel}</h2></div><button className="generated-primary"><Plus size={14} /> {spec.actions.find(action => action.kind === "create" && action.entityId === entity.id)?.label ?? "Ný færsla"}</button></div><div className="dynamic-table-wrap"><table className="dynamic-table"><thead><tr>{entity.fields.map(field => <th key={field.id}>{field.label}</th>)}<th>Staða</th></tr></thead><tbody>{rows.map(row => <tr key={row} onClick={() => setSelected(row)}>{entity.fields.map((field, index) => <td key={field.id}>{index === 0 ? row : field.type === "datetime" ? "12. október" : "—"}</td>)}<td><span className="dynamic-status">{selected === row ? "Valið" : "Virkt"}</span></td></tr>)}</tbody></table></div></div>;
}

function DynamicForm({ entity }: { entity: AppEntity }) {
  return <div className="dynamic-panel dynamic-form"><div className="dynamic-panel-heading"><div><span className="generated-eyebrow">Ný færsla</span><h2>{entity.label}</h2></div></div>{entity.fields.map(field => <label key={field.id} className="dynamic-field"><span>{field.label}{field.required ? " *" : ""}</span>{field.type === "textarea" ? <textarea rows={3} placeholder={field.label} /> : <input type={field.type === "datetime" ? "datetime-local" : field.type} placeholder={field.label} />}</label>)}<button className="generated-primary"><Check size={14} /> Vista</button></div>;
}
