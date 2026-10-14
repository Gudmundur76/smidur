import { normalizeAccess } from "../shared/appAccess";
import { appSectionSchema, appSpecSchema, inquiryEntity, type AppAction, type AppEntity, type AppField, type AppPage, type AppSection, type AppSpec, type AppType } from "../shared/appSpec";
import { PlanningLlmError, planningChat } from "./planningLlm";
import { DEFAULT_PROJECT_NAME } from "../shared/const";
import { inferGeneratedAppType, injectDesignPlan, planDesign, type DesignPlan } from "./design";
import { withGameLeaderboard } from "../shared/games";
import { recordAiUsageEvents } from "./db";
import { marketLocaleGuidance } from "../shared/locales";

const ARCHITECT_TIMEOUT_MS = 55_000;
const ARCHITECT_COMPLETION_TOKENS = 9000;
// A slow first provider must leave time for the fallback model within ARCHITECT_TIMEOUT_MS.
const ARCHITECT_ATTEMPT_TIMEOUT_MS = 35_000;
const MAX_PAGES = 7;
const MAX_SECTIONS_PER_PAGE = 7;

export const architectSystemPrompt = `
Þú ert App Architect innan íslenska app-byggjarans Amplify. Þú færð hugmynd notanda og samþykkta byggingartillögu.
Breyttu tillögunni í raunverulega uppbyggingu sem Amplify teiknar strax. Skilaðu EINGÖNGU JSON objecti:
{
  "name": "stutt heiti verkefnisins á marktungumálinu, 1–4 orð (t.d. „Teiknistofan Strönd“)",
  "appType": "website" | "booking" | "generic",
  "entities": [{ "id": "inquiry", "label": "Fyrirspurn", "pluralLabel": "Fyrirspurnir", "access": "submit-only|content|member-owned|members-shared",
    "fields": [{ "id": "name", "label": "Nafn", "type": "text|email|phone|number|date|datetime|currency|boolean|select|textarea", "required": true, "options": [{"value":"a","label":"A"}] }] }],
  "pages": [{ "id": "home", "title": "Forsíða", "layout": "landing|dashboard|table", "entityId": "aðeins fyrir table", "sections": [ ...kaflar ] }]
}
Leyfðar kaflategundir (sections) og reitir þeirra:
- {"type":"hero","eyebrow":"…","heading":"…","body":"…","ctaLabel":"…","ctaPageId":"síðu-id"}
- {"type":"features","heading":"…","intro":"…","items":[{"title":"…","body":"…"}]}  (2–6 atriði; þjónusta, kostir, ferli)
- {"type":"gallery","heading":"…","intro":"…","items":[{"title":"…","caption":"…","tag":"…"}]}  (3–6 verkefni/vörur)
- {"type":"team","heading":"…","intro":"…","members":[{"name":"…","role":"…","bio":"…"}]}
- {"type":"stats","heading":"…","items":[{"value":"…","label":"…"}]}  (2–4 tölur)
- {"type":"text","heading":"…","body":"…"}
- {"type":"cta","heading":"…","body":"…","ctaLabel":"…","ctaPageId":"síðu-id"}
- {"type":"contact","heading":"…","body":"…","entityId":"inquiry","submitLabel":"…","details":[{"label":"Netfang","value":"…"}]}
Reglur:
- Vefsíða (appType "website"): 3–6 síður, allar með layout "landing". Fyrsta síðan er "home" með 3–6 kafla (hero fyrst). Aðrar síður fá 1–4 kafla sem passa við efni þeirra (t.d. verkefni → gallery, þjónusta → features, um okkur → text + team). Síðasta síðan er "contact" með contact-kafla tengdum entity "inquiry". Vefsíða skilgreinir AÐEINS entity "inquiry" með 4–6 reitum (nafn, netfang, sími, skilaboð og e.t.v. tegund verkefnis).
- Gagnaapp eða bókunarkerfi ("generic"/"booking"): fyrsta síðan "overview" með layout "dashboard" og 1–3 köflum (hero, stats, features). Hver gagnahlutur úr tillögunni fær síðu með layout "table" og entityId. 2–4 entities með 3–8 reitum hver.
- id: aðeins a–z, 0–9 og bandstrik, byrjar á staf (t.d. "projects", "services", "about"). Engir íslenskir stafir í id.
- Allur notendasýnilegi texti á því marktungumáli og fyrir þann markað sem tilgreindur er í MARKTUNGUMÁL OG MARKAÐUR. Ekkert lorem ipsum, engin almenn fylliorð. Ef ekkert marktungumál er tilgreint skaltu nota íslensku.
- Ekki búa til raunverulegar persónur, símanúmer eða netföng: notaðu staðgengla sem passa markaðinum (t.d. „Nafn arkitekts“, „Hlutverk“, lýsandi netfang og lýsandi símanúmer í venjum markaðarins).
- "access" á hverju entity ákveður hver má lesa/skrifa (framfylgt á þjóninum): "submit-only" = allir senda inn en aðeins starfsfólk les (fyrirspurnir, pantanir, umsóknir — sjálfgefið fyrir "inquiry"); "content" = allir lesa, starfsfólk skrifar (vörur, matseðill, viðburðir, greinar); "member-owned" = innskráðir notendur sjá og breyta AÐEINS sínu eigin (mínar bókanir, mínar pantanir, mín verkefni); "members-shared" = innskráðir lesa allt og breyta sínu (spjall, sameiginleg tafla). Veldu "member-owned" þegar notendur eiga að skrá sig inn og stjórna eigin færslum; annars sleppa innskráningu.
- ctaPageId og entityId verða að vísa í síður/entities sem þú skilgreinir. Engir aukalyklar.
`;

type Json = Record<string, unknown>;
const ICELANDIC_MAP: Record<string, string> = { á: "a", ð: "d", é: "e", í: "i", ó: "o", ú: "u", ý: "y", þ: "th", æ: "ae", ö: "o" };

export function slugId(value: unknown, fallback: string): string {
  const base = String(value ?? "").toLowerCase().replace(/[áðéíóúýþæö]/g, char => ICELANDIC_MAP[char] ?? char)
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 49).replace(/-+$/g, "");
  const withLetter = /^[a-z]/.test(base) ? base : base ? `p-${base}`.slice(0, 49) : "";
  return withLetter.length >= 2 ? withLetter : fallback;
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function list(value: unknown, max: number): Json[] {
  return Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === "object").slice(0, max) : [];
}

const FIELD_TYPES = new Set<AppField["type"]>(["text", "email", "phone", "number", "date", "datetime", "currency", "boolean", "select", "textarea"]);

function normalizeEntity(raw: Json, index: number): AppEntity | null {
  const id = slugId(raw.id ?? raw.label, `entity-${index + 1}`);
  const seen = new Set<string>();
  const fields: AppField[] = [];
  for (const [fieldIndex, field] of list(raw.fields, 30).entries()) {
    const fieldId = slugId(field.id ?? field.label, `field-${fieldIndex + 1}`);
    if (seen.has(fieldId)) continue;
    seen.add(fieldId);
    let type = (FIELD_TYPES.has(field.type as AppField["type"]) ? field.type : "text") as AppField["type"];
    const options = list(field.options, 30).map(option => ({ value: text(option.value, 60) ?? "", label: text(option.label ?? option.value, 60) ?? "" })).filter(option => option.value && option.label);
    if (type === "select" && options.length === 0) type = "text";
    fields.push({ id: fieldId, label: text(field.label, 80) ?? fieldId, type, required: field.required === true, ...(type === "select" ? { options } : {}) });
  }
  if (fields.length === 0) return null;
  const label = text(raw.label, 80) ?? id;
  const access = normalizeAccess(raw.access);
  return { id, label, pluralLabel: text(raw.pluralLabel, 80) ?? label, fields, ...(access ? { access } : {}) };
}

function normalizeSection(raw: Json, pageIds: Set<string>, entityIds: Set<string>): AppSection | null {
  const type = raw.type;
  const page = (value: unknown) => {
    const id = value === undefined ? undefined : slugId(value, "");
    return id && pageIds.has(id) ? id : undefined;
  };
  let candidate: Json;
  switch (type) {
    case "hero":
      candidate = { type, eyebrow: text(raw.eyebrow, 60), heading: text(raw.heading, 120), body: text(raw.body, 420), ctaLabel: text(raw.ctaLabel, 40), ctaPageId: page(raw.ctaPageId) };
      break;
    case "features":
      candidate = { type, heading: text(raw.heading, 120), intro: text(raw.intro, 300), items: list(raw.items, 8).map(item => ({ title: text(item.title, 80), body: text(item.body, 300) })) };
      break;
    case "gallery":
      candidate = { type, heading: text(raw.heading, 120), intro: text(raw.intro, 300), items: list(raw.items, 12).map(item => ({ title: text(item.title, 80), caption: text(item.caption, 220), tag: text(item.tag, 40) })) };
      break;
    case "team":
      candidate = { type, heading: text(raw.heading, 120), intro: text(raw.intro, 300), members: list(raw.members, 8).map(member => ({ name: text(member.name, 80), role: text(member.role, 80), bio: text(member.bio, 220) })) };
      break;
    case "stats":
      candidate = { type, heading: text(raw.heading, 120), items: list(raw.items, 4).map(item => ({ value: text(item.value, 20), label: text(item.label, 60) })) };
      break;
    case "text":
      candidate = { type, heading: text(raw.heading, 120), body: text(raw.body, 1200) };
      break;
    case "cta":
      candidate = { type, heading: text(raw.heading, 120), body: text(raw.body, 300), ctaLabel: text(raw.ctaLabel, 40), ctaPageId: page(raw.ctaPageId) };
      break;
    case "contact": {
      const entityId = slugId(raw.entityId, "inquiry");
      candidate = { type, heading: text(raw.heading, 120), body: text(raw.body, 300), entityId: entityIds.has(entityId) ? entityId : inquiryEntity.id, submitLabel: text(raw.submitLabel, 40), details: list(raw.details, 4).map(detail => ({ label: text(detail.label, 40), value: text(detail.value, 120) })).filter(detail => detail.label && detail.value) };
      break;
    }
    default:
      return null;
  }
  // Drop keys the model left empty so optional fields stay absent instead of invalid.
  const compact = JSON.parse(JSON.stringify(candidate)) as Json;
  const parsed = appSectionSchema.safeParse(compact);
  return parsed.success ? parsed.data : null;
}

const ICON_BY_ID: Array<[RegExp, string]> = [[/home|forsida|overview/, "home"], [/contact|samband/, "mail"], [/team|about|um-okkur|teymi/, "users"], [/project|verkefni|gallery|portfolio/, "image"], [/service|thjonusta/, "sparkles"], [/book|time|calendar|session/, "calendar"], [/customer|client|vidskipta/, "users"]];
function iconFor(page: AppPage) {
  if (page.layout === "table") return "table";
  return ICON_BY_ID.find(([pattern]) => pattern.test(page.id))?.[1] ?? "layout-dashboard";
}

/** Turns raw (possibly sloppy) model JSON into a valid AppSpec or throws. */
export function normalizeArchitectOutput(raw: unknown, context: { name: string; plan: DesignPlan; fallbackAppType: AppType }): AppSpec {
  if (!raw || typeof raw !== "object") throw new Error("Architect output is not an object");
  const source = raw as Json;
  const appType: AppType = source.appType === "website" || source.appType === "booking" || source.appType === "generic" ? source.appType : context.fallbackAppType;

  const entities: AppEntity[] = [];
  for (const [index, entity] of list(source.entities, 12).entries()) {
    const normalized = normalizeEntity(entity, index);
    if (normalized && !entities.some(item => item.id === normalized.id)) entities.push(normalized);
  }

  const rawPages = list(source.pages, MAX_PAGES);
  if (rawPages.length === 0) throw new Error("Architect output has no pages");
  const pageIds: string[] = [];
  for (const [index, page] of rawPages.entries()) {
    let id = slugId(page.id ?? page.title, `page-${index + 1}`);
    while (pageIds.includes(id)) id = `${id}-${index + 1}`.slice(0, 49);
    pageIds.push(id);
  }
  const pageIdSet = new Set(pageIds);
  const needsInquiry = rawPages.some(page => list(page.sections, MAX_SECTIONS_PER_PAGE).some(section => section.type === "contact"));
  if (needsInquiry && !entities.some(entity => entity.id === inquiryEntity.id)) {
    const declared = list(source.entities, 12).some(entity => slugId(entity.id, "") === inquiryEntity.id);
    if (!declared) entities.push(inquiryEntity);
  }
  const entityIds = new Set(entities.map(entity => entity.id));

  const pages: AppPage[] = rawPages.map((page, index) => {
    const id = pageIds[index];
    const entityId = page.entityId ? slugId(page.entityId, "") : "";
    const hasEntity = Boolean(entityId) && entityIds.has(entityId);
    const requested = typeof page.layout === "string" ? page.layout : "";
    const layout: AppPage["layout"] = (requested === "table" || requested === "form") && hasEntity ? "table"
      : requested === "dashboard" ? "dashboard"
        : appType === "website" || requested === "landing" ? "landing" : "dashboard";
    const sections = list(page.sections, MAX_SECTIONS_PER_PAGE)
      .map(section => normalizeSection(section, pageIdSet, entityIds))
      .filter((section): section is AppSection => section !== null);
    return {
      id,
      title: text(page.title, 80) ?? id,
      path: index === 0 ? "/" : `/${id}`,
      layout,
      ...(layout === "table" && hasEntity ? { entityId } : {}),
      ...(sections.length > 0 ? { sections } : {}),
    };
  });

  const isReachable = (entity: AppEntity) => pages.some(page => page.entityId === entity.id || page.sections?.some(section => section.type === "contact" && section.entityId === entity.id));
  if (appType === "website") {
    // A public website only keeps data that a form or page actually uses (e.g. inquiries).
    for (let index = entities.length - 1; index >= 0; index -= 1) if (!isReachable(entities[index])) entities.splice(index, 1);
  } else {
    // In data apps every entity needs a table page, otherwise it would be unreachable.
    for (const entity of entities) {
      const id = slugId(`${entity.id}-list`, `${entity.id}-x`);
      if (!isReachable(entity) && pages.length < 30) pages.push({ id, title: entity.pluralLabel, path: `/${id}`, layout: "table", entityId: entity.id });
    }
  }
  if (appType === "website" && !pages.some(page => page.sections?.length)) throw new Error("Website output has no sections");

  const navPages = appType === "website" ? pages.filter(page => page.layout === "landing") : pages;
  const navigation = navPages.slice(0, 8).map(page => ({ label: page.title, pageId: page.id, icon: iconFor(page) }));
  const contactPage = pages.find(page => page.sections?.some(section => section.type === "contact"));
  const firstTable = pages.find(page => page.layout === "table" && page.entityId);
  const actions: AppAction[] = [];
  if (contactPage) actions.push({ id: "open-contact", label: "Hafa samband", kind: "navigate", pageId: contactPage.id });
  if (firstTable?.entityId) {
    const entity = entities.find(item => item.id === firstTable.entityId);
    actions.push({ id: slugId(`create-${firstTable.entityId}`, "create-record"), label: `Ný ${entity?.label.toLowerCase() ?? "færsla"}`.slice(0, 80), kind: "create", entityId: firstTable.entityId, pageId: firstTable.id });
  }
  if (actions.length === 0) actions.push({ id: "view-suggestion", label: "Skoða tillögu", kind: "custom", pageId: pages[0].id });

  const proposedName = text(source.name, 60);
  const name = context.name && context.name !== DEFAULT_PROJECT_NAME ? context.name : proposedName ?? context.name;
  const designed = injectDesignPlan({ ...context.plan, appType }, name);
  return appSpecSchema.parse({
    ...designed,
    appType,
    name,
    pages,
    navigation,
    entities: context.plan.game ? withGameLeaderboard(entities) : entities,
    actions,
    permissions: { public: appType === "website", roles: appType === "website" ? ["owner"] : ["owner", "member"] },
  });
}

/** Splits the Smiðsgreind suggestion into its uppercase headed blocks. */
export function parseSuggestionBlocks(suggestion: string): Record<string, string[]> {
  const blocks: Record<string, string[]> = {};
  let current = "INNGANGUR";
  for (const rawLine of suggestion.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = line.replace(/[*#:]/g, "").trim();
    if (heading.length >= 4 && heading.length <= 30 && heading === heading.toLocaleUpperCase("is") && /[A-ZÁÐÉÍÓÚÝÞÆÖ]/.test(heading)) {
      current = heading;
      blocks[current] = blocks[current] ?? [];
      continue;
    }
    (blocks[current] = blocks[current] ?? []).push(line.replace(/^(\d+[.)]|[-–•*])\s*/, "").replace(/\*\*/g, "").trim());
  }
  return blocks;
}

function splitItem(item: string) {
  const match = item.match(/^(.{3,70}?)(?:\s*[:—–]\s+|\s+\(|\s+-\s+)(.+)$/);
  if (match) return { title: match[1].trim(), body: match[2].replace(/\)$/, "").trim() };
  const words = item.split(" ");
  return { title: words.slice(0, 5).join(" "), body: item };
}

function nameFromPrompt(prompt: string) {
  const clean = prompt.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const short = clean.length > 60 ? `${clean.slice(0, 59).trimEnd()}…` : clean;
  return short.charAt(0).toLocaleUpperCase("is") + short.slice(1);
}

/** Deterministic build used when the model is unavailable: still a real, multi-section result. */
export function buildFallbackSpec(prompt: string, suggestion: string, name: string, plan: DesignPlan): AppSpec {
  const appType = inferGeneratedAppType(prompt, suggestion);
  const blocks = parseSuggestionBlocks(suggestion);
  const idea = blocks.HUGMYND?.join(" ") || prompt;
  const features = (blocks["FYRSTA ÚTGÁFA"] ?? []).slice(0, 6).map(splitItem).map(item => ({ title: item.title, body: item.body }));
  const flow = blocks["SKJÁR OG FLÆÐI"]?.join(" ");
  const resolvedName = name && name !== DEFAULT_PROJECT_NAME ? name : nameFromPrompt(prompt);
  const featureSection = features.length > 0 ? [{ type: "features", heading: appType === "website" ? "Það sem við bjóðum" : "Helstu eiginleikar", items: features }] : [];

  if (appType === "website") {
    return normalizeArchitectOutput({
      appType,
      pages: [
        { id: "home", title: "Forsíða", layout: "landing", sections: [
          { type: "hero", eyebrow: resolvedName, heading: resolvedName, body: idea, ctaLabel: "Hafa samband", ctaPageId: "contact" },
          ...featureSection,
          ...(flow ? [{ type: "text", heading: "Hvernig við vinnum", body: flow }] : []),
          { type: "cta", heading: "Eigum við að byrja?", body: "Segðu okkur frá verkefninu og við höfum samband innan skamms.", ctaLabel: "Senda fyrirspurn", ctaPageId: "contact" },
        ] },
        { id: "contact", title: "Samband", layout: "landing", sections: [
          { type: "contact", heading: "Hafðu samband", body: "Fylltu út formið og við svörum eins fljótt og auðið er.", entityId: "inquiry", submitLabel: "Senda fyrirspurn", details: [{ label: "Netfang", value: "netfang@fyrirtaeki.is" }, { label: "Sími", value: "+354 000 0000" }] },
        ] },
      ],
      entities: [inquiryEntity],
    }, { name: resolvedName, plan, fallbackAppType: appType });
  }

  const base = injectDesignPlan({ ...plan, appType }, resolvedName);
  const overview = base.pages[0];
  return appSpecSchema.parse({
    ...base,
    name: resolvedName,
    pages: [
      { ...overview, sections: [{ type: "hero", eyebrow: resolvedName, heading: resolvedName, body: text(idea, 420) ?? resolvedName }, ...featureSection.map(section => normalizeSection(section, new Set(), new Set())).filter(Boolean)] },
      ...base.pages.slice(1),
    ],
  });
}

function parseJsonObject(value: string): unknown {
  const unfenced = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const first = unfenced.indexOf("{");
  const last = unfenced.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("Architect returned no JSON object");
  return JSON.parse(unfenced.slice(first, last + 1));
}

export type ArchitectResult = { spec: AppSpec; source: "llm" | "fallback" };

/** Server-side only: called after the suggestion token has been verified. Never throws for model problems. */
export async function architectAppSpec(input: {
  prompt: string;
  suggestion: string;
  name: string;
  designPlan?: DesignPlan;
  /** Owner/project/build accounting context; content is never stored. */
  usage?: { ownerOpenId: string; projectId?: number | null; projectBuildId?: number | null };
}): Promise<ArchitectResult> {
  const plan = input.designPlan ?? planDesign(input.prompt, input.suggestion);
  const fallbackAppType = inferGeneratedAppType(input.prompt, input.suggestion);
  const fallback = (): ArchitectResult => ({ spec: buildFallbackSpec(input.prompt, input.suggestion, input.name, plan), source: "fallback" });
  const started = Date.now();
  try {
    const reply = await planningChat({
      purpose: "arkitekt",
      messages: [
        { role: "system", content: `${architectSystemPrompt}\n\nMARKTUNGUMÁL OG MARKAÐUR: ${marketLocaleGuidance(plan.locale, plan.market)}` },
        { role: "user", content: `HUGMYND NOTANDA:\n${input.prompt}\n\nSAMÞYKKT TILLAGA:\n${input.suggestion}\n\nTillaga að tegund: ${fallbackAppType}\nMARKTUNGUMÁL: ${plan.locale}` },
      ],
      maxTokens: ARCHITECT_COMPLETION_TOKENS,
      json: true,
      parse: content => normalizeArchitectOutput(parseJsonObject(content), { name: input.name, plan, fallbackAppType }),
      signal: AbortSignal.timeout(ARCHITECT_TIMEOUT_MS),
      attemptTimeoutMs: ARCHITECT_ATTEMPT_TIMEOUT_MS,
      ...(input.usage ? { usage: { ...input.usage, category: "architect" } } : {}),
    }, { recordUsage: event => recordAiUsageEvents([event]) });
    const spec = reply.value;
    console.info("[Architect] Built spec", { ms: Date.now() - started, model: reply.model, appType: spec.appType, pages: spec.pages.length, entities: spec.entities.length });
    return { spec, source: "llm" };
  } catch (error) {
    console.warn("[Architect] Falling back to deterministic build", { ms: Date.now() - started, reason: error instanceof PlanningLlmError ? error.kind : error instanceof Error ? error.name : "unknown" });
    return fallback();
  }
}
