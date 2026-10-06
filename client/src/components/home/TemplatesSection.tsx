import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { TEMPLATES, TEMPLATE_FILTERS, type Template, type TemplateFilter } from "./homeData";

export function TemplatesSection({ onUse }: { onUse: (template: Template) => void }) {
  const [filter, setFilter] = useState<TemplateFilter>("Allt");
  const filtered = useMemo(() => (filter === "Allt" ? TEMPLATES : TEMPLATES.filter(template => template.type === filter)), [filter]);

  return (
    <section className="templates-section" id="templates" aria-labelledby="templates-title">
      <div className="section-heading">
        <div><span className="eyebrow">Byrjaðu hér</span><h2 id="templates-title">Veldu þinn grunn</h2></div>
        <div className="filter-tabs" role="group" aria-label="Sía sniðmát">
          {TEMPLATE_FILTERS.map(item => (
            <button type="button" key={item} className={filter === item ? "selected" : ""} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>
          ))}
        </div>
      </div>
      <div className="template-grid">
        {filtered.map(template => <TemplateCard key={template.name} template={template} onUse={() => onUse(template)} />)}
      </div>
    </section>
  );
}

function TemplateCard({ template, onUse }: { template: Template; onUse: () => void }) {
  return (
    <article className="template-card">
      <div className={`template-art ${template.accent}`}>
        <span className="template-icon" aria-hidden="true">{template.icon}</span>
        <span className="template-tag">{template.tag}</span>
        <div className="fake-lines" aria-hidden="true"><i /><i /><i /></div>
      </div>
      <div className="template-meta">
        <div><strong>{template.name}</strong><span>{template.type}</span></div>
        <button type="button" onClick={onUse} aria-label={`Nota ${template.name} grunn`}><Plus size={17} /></button>
      </div>
    </article>
  );
}
