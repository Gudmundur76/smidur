import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useLang, useT } from "@/lib/i18n";
import { TEMPLATES, TEMPLATE_FILTERS, pick, templateTypeLabel, type Template, type TemplateFilter } from "./homeData";

export function TemplatesSection({ onUse }: { onUse: (template: Template) => void }) {
  const t = useT();
  const { lang } = useLang();
  const [filter, setFilter] = useState<TemplateFilter>("all");
  const filtered = useMemo(() => (filter === "all" ? TEMPLATES : TEMPLATES.filter(template => template.type === filter)), [filter]);

  return (
    <section className="templates-section" id="templates" aria-labelledby="templates-title">
      <div className="section-heading">
        <div><span className="eyebrow">{t("Byrjaðu hér", "Start here")}</span><h2 id="templates-title">{t("Veldu þinn grunn", "Pick your starting point")}</h2></div>
        <div className="filter-tabs" role="group" aria-label={t("Sía sniðmát", "Filter templates")}>
          {TEMPLATE_FILTERS.map(item => (
            <button type="button" key={item.id} className={filter === item.id ? "selected" : ""} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{pick(item.label, lang)}</button>
          ))}
        </div>
      </div>
      <div className="template-grid">
        {filtered.map(template => <TemplateCard key={template.name.is} template={template} onUse={() => onUse(template)} />)}
      </div>
    </section>
  );
}

function TemplateCard({ template, onUse }: { template: Template; onUse: () => void }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <article className="template-card">
      <div className={`template-art ${template.accent}`}>
        <span className="template-icon" aria-hidden="true">{template.icon}</span>
        <span className="template-tag">{pick(template.tag, lang)}</span>
        <div className="fake-lines" aria-hidden="true"><i /><i /><i /></div>
      </div>
      <div className="template-meta">
        <div><strong>{pick(template.name, lang)}</strong><span>{pick(templateTypeLabel(template.type), lang)}</span></div>
        <button type="button" onClick={onUse} aria-label={t(`Nota ${pick(template.name, lang)} grunn`, `Use the ${pick(template.name, lang)} template`)}><Plus size={17} /></button>
      </div>
    </article>
  );
}
