import { useState, type CSSProperties, type FormEvent } from "react";
import { ArrowRight, ArrowUpRight, Check, Mail, Menu, X } from "lucide-react";
import type { AppEntity, AppField, AppPage, AppSection, AppSpec } from "@shared/appSpec";
import { safeStorageSrc } from "@shared/visualKit";
import { trpc } from "@/lib/trpc";
import { useT } from "@/lib/i18n";

type Props = {
  spec: AppSpec;
  page: AppPage;
  projectId: number;
  readOnly: boolean;
  onPageChange: (pageId: string) => void;
};

type SectionProps<T extends AppSection["type"]> = {
  section: Extract<AppSection, { type: T }>;
  go: (pageId?: string) => void;
};

/** Deterministic art for cards without an image: a soft, themed composition per index. */
function artStyle(index: number, image?: string): CSSProperties {
  if (image) return { backgroundImage: `url(${image})`, backgroundSize: "cover", backgroundPosition: "center" };
  const angle = 115 + (index * 47) % 140;
  const stop = 38 + (index * 13) % 30;
  return {
    backgroundImage: `linear-gradient(${angle}deg, var(--design-accent-soft) 0%, var(--design-surface-muted) ${stop}%, color-mix(in srgb, var(--design-accent) 38%, var(--design-surface)) 100%)`,
  };
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toLocaleUpperCase("is") ?? "").join("") || "A";

export default function WebsiteRenderer({ spec, page, projectId, readOnly, onPageChange }: Props) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const images = spec.visualKit.assets.filter(asset => !asset.archived).map(asset => safeStorageSrc(asset.src)).filter((src): src is string => Boolean(src));
  const contactPage = spec.pages.find(item => item.sections?.some(section => section.type === "contact"));
  const go = (pageId?: string) => {
    const target = pageId && spec.pages.some(item => item.id === pageId) ? pageId : contactPage?.id;
    if (!target) return;
    setMenuOpen(false);
    onPageChange(target);
  };
  const sections = page.sections ?? [];

  return <div className="site-frame">
    <div className="site-chrome" aria-hidden="true">
      <span /><span /><span />
      <div className="site-url">{spec.name.toLowerCase().replace(/\s+/g, "")}.is{page.path === "/" ? "" : page.path}</div>
    </div>
    <div className="site-root">
      <header className="site-header">
        <button type="button" className="site-brand" onClick={() => go(spec.pages[0].id)}>
          <span className="site-brand-mark">{initials(spec.name)}</span>
          <span>{spec.name}</span>
        </button>
        <nav className={menuOpen ? "site-nav open" : "site-nav"} aria-label={t("Valmynd vefsíðu", "Website menu")}>
          {spec.navigation.map(item => <button type="button" key={item.pageId} className={item.pageId === page.id ? "active" : ""} aria-current={item.pageId === page.id ? "page" : undefined} onClick={() => go(item.pageId)}>{item.label}</button>)}
        </nav>
        {contactPage && contactPage.id !== page.id && <button type="button" className="site-header-cta" onClick={() => go(contactPage.id)}>{t("Hafa samband", "Contact us")} <ArrowUpRight size={14} /></button>}
        <button type="button" className="site-menu-toggle" onClick={() => setMenuOpen(open => !open)} aria-label={menuOpen ? t("Loka valmynd", "Close menu") : t("Opna valmynd", "Open menu")} aria-expanded={menuOpen}>{menuOpen ? <X size={18} /> : <Menu size={18} />}</button>
      </header>
      <main className="site-main">
        {sections.length === 0 && <section className="site-section site-text"><div><span className="site-kicker">{page.title}</span><h2>{page.title}</h2></div><p>{t("Þessi síða hefur ekkert efni enn. Lýstu því sem á að koma hér og Amplify bætir því við.", "This page has no content yet. Describe what should go here and Amplify adds it.")}</p></section>}
        <SiteSections sections={sections} keyPrefix={page.id} spec={spec} projectId={projectId} readOnly={readOnly} go={go} images={images} />
      </main>
      <footer className="site-footer">
        <div><strong>{spec.name}</strong><span>© {new Date().getFullYear()} · {t("Öll réttindi áskilin", "All rights reserved")}</span></div>
        <nav aria-label={t("Fótur", "Footer")}>{spec.navigation.map(item => <button type="button" key={item.pageId} onClick={() => go(item.pageId)}>{item.label}</button>)}</nav>
        <span className="site-made-with">{t("Byggt með Amplify", "Built with Amplify")}</span>
      </footer>
    </div>
  </div>;
}

/** Renders allowlisted spec sections. Shared by the website shell and data-app overview pages. */
export function SiteSections({ sections, keyPrefix, spec, projectId, readOnly, go, images = [] }: { sections: AppSection[]; keyPrefix: string; spec: AppSpec; projectId: number; readOnly: boolean; go: (pageId?: string) => void; images?: string[] }) {
  return <>{sections.map((section, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (section.type) {
      case "hero": return <HeroSection key={key} section={section} go={go} image={images[0]} />;
      case "features": return <FeaturesSection key={key} section={section} go={go} />;
      case "gallery": return <GallerySection key={key} section={section} go={go} images={images} />;
      case "team": return <TeamSection key={key} section={section} go={go} />;
      case "stats": return <StatsSection key={key} section={section} go={go} />;
      case "text": return <TextSection key={key} section={section} go={go} />;
      case "cta": return <CtaSection key={key} section={section} go={go} />;
      case "contact": {
        const entity = spec.entities.find(item => item.id === section.entityId);
        return entity ? <ContactSection key={key} section={section} go={go} entity={entity} projectId={projectId} readOnly={readOnly} /> : null;
      }
    }
  })}</>;
}

function HeroSection({ section, go, image }: SectionProps<"hero"> & { image?: string }) {
  return <section className="site-section site-hero">
    <div className="site-hero-copy">
      {section.eyebrow && <span className="site-kicker">{section.eyebrow}</span>}
      <h1>{section.heading}</h1>
      <p>{section.body}</p>
      {section.ctaLabel && <button type="button" className="site-button" onClick={() => go(section.ctaPageId)}>{section.ctaLabel} <ArrowRight size={15} /></button>}
    </div>
    <div className="site-hero-art" style={artStyle(1, image)} role="img" aria-label={section.heading}>
      {!image && <><span className="site-hero-shape one" /><span className="site-hero-shape two" /><span className="site-hero-line" /></>}
    </div>
  </section>;
}

function SectionHeading({ heading, intro, kicker }: { heading?: string; intro?: string; kicker?: string }) {
  if (!heading && !intro) return null;
  return <div className="site-section-heading">
    {kicker && <span className="site-kicker">{kicker}</span>}
    {heading && <h2>{heading}</h2>}
    {intro && <p>{intro}</p>}
  </div>;
}

function FeaturesSection({ section }: SectionProps<"features">) {
  return <section className="site-section">
    <SectionHeading heading={section.heading} intro={section.intro} />
    <div className="site-features">
      {section.items.map((item, index) => <article key={item.title + index}>
        <span className="site-index">{String(index + 1).padStart(2, "0")}</span>
        <h3>{item.title}</h3>
        <p>{item.body}</p>
      </article>)}
    </div>
  </section>;
}

function GallerySection({ section, images }: SectionProps<"gallery"> & { images: string[] }) {
  return <section className="site-section">
    <SectionHeading heading={section.heading} intro={section.intro} />
    <div className="site-gallery">
      {section.items.map((item, index) => <article key={item.title + index} className={index === 0 ? "featured" : ""}>
        <div className="site-gallery-art" style={artStyle(index + 2, images[index + 1])} role="img" aria-label={item.title} />
        <div className="site-gallery-copy">
          {item.tag && <span className="site-tag">{item.tag}</span>}
          <h3>{item.title}</h3>
          <p>{item.caption}</p>
        </div>
      </article>)}
    </div>
  </section>;
}

function TeamSection({ section }: SectionProps<"team">) {
  return <section className="site-section">
    <SectionHeading heading={section.heading} intro={section.intro} />
    <div className="site-team">
      {section.members.map((member, index) => <article key={member.name + index}>
        <span className="site-avatar" style={artStyle(index + 5)}>{initials(member.name)}</span>
        <h3>{member.name}</h3>
        <span className="site-role">{member.role}</span>
        {member.bio && <p>{member.bio}</p>}
      </article>)}
    </div>
  </section>;
}

function StatsSection({ section }: SectionProps<"stats">) {
  return <section className="site-section site-stats-section">
    {section.heading && <SectionHeading heading={section.heading} />}
    <div className="site-stats">
      {section.items.map((item, index) => <div key={item.label + index}><strong>{item.value}</strong><span>{item.label}</span></div>)}
    </div>
  </section>;
}

function TextSection({ section }: SectionProps<"text">) {
  return <section className="site-section site-text">
    <div><h2>{section.heading}</h2></div>
    <p>{section.body}</p>
  </section>;
}

function CtaSection({ section, go }: SectionProps<"cta">) {
  return <section className="site-section site-cta">
    <div>
      <h2>{section.heading}</h2>
      <p>{section.body}</p>
    </div>
    <button type="button" className="site-button inverse" onClick={() => go(section.ctaPageId)}>{section.ctaLabel} <ArrowRight size={15} /></button>
  </section>;
}

type Draft = Record<string, string | boolean>;

function ContactSection({ section, entity, projectId, readOnly }: SectionProps<"contact"> & { entity: AppEntity; projectId: number; readOnly: boolean }) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>({});
  const [sent, setSent] = useState(false);
  const create = trpc.entities.create.useMutation({ onSuccess: () => { setSent(true); setDraft({}); } });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    const data = Object.fromEntries(entity.fields
      .filter(field => draft[field.id] !== undefined && draft[field.id] !== "")
      .map(field => [field.id, field.type === "number" || field.type === "currency" ? Number(draft[field.id]) : draft[field.id]]));
    create.mutate({ projectId, entityId: entity.id, data });
  };
  return <section className="site-section site-contact">
    <div className="site-contact-copy">
      <span className="site-kicker"><Mail size={13} /> {t("Samband", "Contact")}</span>
      <h2>{section.heading}</h2>
      <p>{section.body}</p>
      {section.details && section.details.length > 0 && <dl>{section.details.map(detail => <div key={detail.label}><dt>{detail.label}</dt><dd>{detail.value}</dd></div>)}</dl>}
    </div>
    {sent
      ? <div className="site-contact-sent" role="status"><Check size={22} /><h3>{t("Takk fyrir!", "Thank you!")}</h3><p>{t(`Fyrirspurnin er vistuð og birtist undir „${entity.pluralLabel}“ í vinnusvæðinu.`, `Your request is saved and appears under “${entity.pluralLabel}” in the workspace.`)}</p><button type="button" className="site-button ghost" onClick={() => setSent(false)}>{t("Senda aðra", "Send another")}</button></div>
      : <form className="site-form" onSubmit={submit}>
        {entity.fields.map(field => <ContactField key={field.id} field={field} value={draft[field.id]} disabled={readOnly} onChange={value => setDraft(current => ({ ...current, [field.id]: value }))} />)}
        <button type="submit" className="site-button" disabled={readOnly || create.isPending}>{create.isPending ? t("Sendi…", "Sending…") : section.submitLabel ?? t("Senda", "Send")} <ArrowRight size={15} /></button>
        {readOnly && <p className="site-form-note">{t("Þetta er opin forskoðun. Formið tekur við fyrirspurnum þegar opin innsending verður virkjuð.", "This is a public preview. The form accepts requests once public submissions are enabled.")}</p>}
        {create.error && <p className="site-form-error" role="alert">{create.error.message}</p>}
      </form>}
  </section>;
}

function ContactField({ field, value, disabled, onChange }: { field: AppField; value: string | boolean | undefined; disabled: boolean; onChange: (value: string | boolean) => void }) {
  const t = useT();
  const label = `${field.label}${field.required ? " *" : ""}`;
  const stringValue = typeof value === "string" ? value : "";
  if (field.type === "textarea") return <label className="site-field wide"><span>{label}</span><textarea rows={4} value={stringValue} required={field.required} disabled={disabled} onChange={event => onChange(event.target.value)} /></label>;
  if (field.type === "boolean") return <label className="site-field site-check"><input type="checkbox" checked={value === true} disabled={disabled} onChange={event => onChange(event.target.checked)} /><span>{field.label}</span></label>;
  if (field.type === "select") return <label className="site-field"><span>{label}</span><select value={stringValue} required={field.required} disabled={disabled} onChange={event => onChange(event.target.value)}><option value="">{t("Veldu…", "Choose…")}</option>{field.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
  const type = field.type === "email" ? "email" : field.type === "phone" ? "tel" : field.type === "number" || field.type === "currency" ? "number" : field.type === "date" ? "date" : field.type === "datetime" ? "datetime-local" : "text";
  return <label className="site-field"><span>{label}</span><input type={type} value={stringValue} required={field.required} disabled={disabled} onChange={event => onChange(event.target.value)} /></label>;
}
