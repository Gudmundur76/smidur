import { z } from "zod";
import { defaultDesignSystem, designSystemSchema, designThemeIdSchema } from "./designEngine";
import { defaultVisualKit, visualKitSchema } from "./visualKit";
import { designSpecSchema } from "./designSkills";
import { ENTITY_ACCESS_PRESETS } from "./appAccess";

const identifier = z.string().regex(/^[a-z][a-z0-9-]{1,48}$/, "ID má aðeins innihalda lowercase stafi, tölur og bandstrik.");
const copy = (max: number) => z.string().trim().min(1).max(max);

export const appTypeSchema = z.enum(["booking", "generic", "website"]);

export const appFieldSchema = z.object({
  id: identifier,
  label: z.string().min(1).max(80),
  type: z.enum(["text", "email", "phone", "number", "date", "datetime", "currency", "boolean", "select", "textarea"]),
  required: z.boolean().default(false),
  options: z.array(z.object({ value: z.string().min(1), label: z.string().min(1) })).max(30).optional(),
});

export const appEntitySchema = z.object({
  id: identifier,
  label: z.string().min(1).max(80),
  pluralLabel: z.string().min(1).max(80),
  fields: z.array(appFieldSchema).min(1).max(30),
  /** Phase 69: who may read/create/update/delete records (see shared/appAccess.ts). Omitted = legacy "public". */
  access: z.enum(ENTITY_ACCESS_PRESETS).optional(),
});

/** Content blocks for website-style pages. The renderer only draws these allowlisted types. */
export const appSectionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hero"),
    eyebrow: copy(60).optional(),
    heading: copy(120),
    body: copy(420),
    ctaLabel: copy(40).optional(),
    ctaPageId: identifier.optional(),
  }),
  z.object({
    type: z.literal("features"),
    heading: copy(120),
    intro: copy(300).optional(),
    items: z.array(z.object({ title: copy(80), body: copy(300) })).min(1).max(8),
  }),
  z.object({
    type: z.literal("gallery"),
    heading: copy(120),
    intro: copy(300).optional(),
    items: z.array(z.object({ title: copy(80), caption: copy(220), tag: copy(40).optional() })).min(1).max(12),
  }),
  z.object({
    type: z.literal("team"),
    heading: copy(120),
    intro: copy(300).optional(),
    members: z.array(z.object({ name: copy(80), role: copy(80), bio: copy(220).optional() })).min(1).max(8),
  }),
  z.object({
    type: z.literal("stats"),
    heading: copy(120).optional(),
    items: z.array(z.object({ value: copy(20), label: copy(60) })).min(1).max(4),
  }),
  z.object({
    type: z.literal("text"),
    heading: copy(120),
    body: copy(1200),
  }),
  z.object({
    type: z.literal("cta"),
    heading: copy(120),
    body: copy(300),
    ctaLabel: copy(40),
    ctaPageId: identifier.optional(),
  }),
  z.object({
    type: z.literal("contact"),
    heading: copy(120),
    body: copy(300),
    entityId: identifier,
    submitLabel: copy(40).optional(),
    details: z.array(z.object({ label: copy(40), value: copy(120) })).max(4).optional(),
  }),
]);

export const APP_SECTION_TYPES = ["hero", "features", "gallery", "team", "stats", "text", "cta", "contact"] as const;

export const appPageSchema = z.object({
  id: identifier,
  title: z.string().min(1).max(80),
  path: z.string().regex(/^\/[a-z0-9-]*(\/[a-z0-9-]+)*$/),
  layout: z.enum(["dashboard", "table", "form", "detail", "empty", "landing"]),
  entityId: identifier.optional(),
  sections: z.array(appSectionSchema).max(10).optional(),
});

export const appNavigationItemSchema = z.object({
  label: z.string().min(1).max(80),
  pageId: identifier,
  icon: z.string().min(1).max(40),
});

export const appActionSchema = z.object({
  id: identifier,
  label: z.string().min(1).max(80),
  kind: z.enum(["create", "update", "delete", "navigate", "custom"]),
  pageId: identifier.optional(),
  entityId: identifier.optional(),
});

export const appPermissionsSchema = z.object({
  public: z.boolean().default(false),
  roles: z.array(z.enum(["owner", "member", "admin"])).min(1).max(3),
});

export const appThemeSchema = z.object({
  themeId: designThemeIdSchema.default("amplify-nordic"),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  surface: z.enum(["light", "dark"]),
  radius: z.enum(["sharp", "soft", "round"]),
});

export const appSpecSchema = z.object({
  schemaVersion: z.literal(1),
  appType: appTypeSchema,
  name: z.string().min(1).max(120),
  pages: z.array(appPageSchema).min(1).max(30),
  navigation: z.array(appNavigationItemSchema).max(20),
  entities: z.array(appEntitySchema).max(30),
  actions: z.array(appActionSchema).max(50),
  permissions: appPermissionsSchema,
  theme: appThemeSchema,
  designSystem: designSystemSchema.default(defaultDesignSystem),
  visualKit: visualKitSchema.default(defaultVisualKit),
  /** Phase 31: design skill (DESIGN.md + Visual Kit). Absent on legacy specs → derived from theme. */
  design: designSpecSchema.optional(),
}).superRefine((spec, ctx) => {
  const pageIds = new Set(spec.pages.map(page => page.id));
  const entityIds = new Set(spec.entities.map(entity => entity.id));
  if (pageIds.size !== spec.pages.length) ctx.addIssue({ code: "custom", path: ["pages"], message: "Síðu-ID verða að vera einstök." });
  for (const item of spec.navigation) {
    if (!pageIds.has(item.pageId)) ctx.addIssue({ code: "custom", path: ["navigation"], message: `Navigation vísar í óþekkta síðu: ${item.pageId}` });
  }
  for (const page of spec.pages) {
    if (page.entityId && !entityIds.has(page.entityId)) ctx.addIssue({ code: "custom", path: ["pages"], message: `Síða vísar í óþekkt entity: ${page.entityId}` });
    for (const section of page.sections ?? []) {
      if ("ctaPageId" in section && section.ctaPageId && !pageIds.has(section.ctaPageId)) ctx.addIssue({ code: "custom", path: ["pages"], message: `Kafli vísar í óþekkta síðu: ${section.ctaPageId}` });
      if (section.type === "contact" && !entityIds.has(section.entityId)) ctx.addIssue({ code: "custom", path: ["pages"], message: `Samskiptaform vísar í óþekkt entity: ${section.entityId}` });
    }
  }
});

export type AppSpec = z.infer<typeof appSpecSchema>;
export type AppType = z.infer<typeof appTypeSchema>;
export type AppPage = z.infer<typeof appPageSchema>;
export type AppSection = z.infer<typeof appSectionSchema>;
export type AppEntity = z.infer<typeof appEntitySchema>;
export type AppField = z.infer<typeof appFieldSchema>;
export type AppAction = z.infer<typeof appActionSchema>;

export const entityRecordDataSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

function normalizeOptionLabel(value: string) {
  return value.normalize("NFC").trim().toLocaleLowerCase("is").replace(/\s+/g, " ");
}
/** Exact option value first; generated forms that send the visible label are mapped to its value. */
export function findSelectOption<T extends { label: string; value: string }>(options: T[], value: string): T | undefined {
  const exact = options.find(option => option.value === value);
  if (exact) return exact;
  const wanted = normalizeOptionLabel(value);
  return options.find(option => normalizeOptionLabel(option.label) === wanted || normalizeOptionLabel(option.value) === wanted);
}
export function validateEntityRecord(spec: AppSpec, entityId: string, rawData: unknown): Record<string, string | number | boolean | null> {
  const entity = spec.entities.find(item => item.id === entityId);
  if (!entity) throw new Error("Entity fannst ekki í app-spec.");
  const data = { ...entityRecordDataSchema.parse(rawData) };
  const fieldMap = new Map(entity.fields.map(field => [field.id, field]));
  for (const key of Object.keys(data)) {
    if (!fieldMap.has(key)) throw new Error(`Óþekkt field í ${entityId}: ${key}`);
  }
  for (const field of entity.fields) {
    const value = data[field.id];
    if (field.required && (value === undefined || value === null || value === "")) throw new Error(`${field.label} er nauðsynlegt.`);
    if (value === undefined || value === null || value === "") continue;
    const valid = field.type === "number" || field.type === "currency" ? typeof value === "number" || (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
      : field.type === "boolean" ? typeof value === "boolean"
        : typeof value === "string";
    if (!valid) throw new Error(`${field.label} er með ógilt snið.`);
    if (field.type === "select" && field.options) {
      const option = findSelectOption(field.options, String(value));
      if (!option) throw new Error(`${field.label} inniheldur óheimilt gildi.`);
      data[field.id] = option.value;
    }
  }
  return data;
}

/**
 * True for specs saved before Amplify generated pages from the AI suggestion:
 * one overview page, no content sections and no data entities.
 */
export function isPlaceholderSpec(spec: AppSpec): boolean {
  return spec.entities.length === 0
    && spec.pages.length === 1
    && !spec.pages.some(page => (page.sections?.length ?? 0) > 0);
}

export const inquiryEntity: AppEntity = {
  access: "submit-only",
  id: "inquiry",
  label: "Fyrirspurn",
  pluralLabel: "Fyrirspurnir",
  fields: [
    { id: "name", label: "Nafn", type: "text", required: true },
    { id: "email", label: "Netfang", type: "email", required: true },
    { id: "phone", label: "Sími", type: "phone", required: false },
    { id: "message", label: "Skilaboð", type: "textarea", required: true },
  ],
};

export function createGeneratedAppSpec(appType: AppSpec["appType"], name: string): AppSpec {
  const shared = {
    schemaVersion: 1 as const,
    name,
    theme: { themeId: "amplify-nordic" as const, accent: "#9fbe5c", surface: "light" as const, radius: "soft" as const },
    designSystem: defaultDesignSystem,
    visualKit: defaultVisualKit,
  };
  if (appType === "booking") {
    return {
      ...shared,
      appType,
      pages: [
        { id: "overview", title: "Yfirlit", path: "/", layout: "dashboard" },
        { id: "sessions", title: "Tímar", path: "/times", layout: "table", entityId: "booking" },
        { id: "customers", title: "Viðskiptavinir", path: "/customers", layout: "table", entityId: "customer" },
      ],
      navigation: [
        { label: "Yfirlit", pageId: "overview", icon: "layout-dashboard" },
        { label: "Tímar", pageId: "sessions", icon: "calendar" },
        { label: "Viðskiptavinir", pageId: "customers", icon: "users" },
      ],
      entities: [
        { id: "booking", label: "Tími", pluralLabel: "Tímar", fields: [{ id: "title", label: "Heiti", type: "text", required: true }, { id: "date", label: "Dagsetning", type: "datetime", required: true }] },
        { id: "customer", label: "Viðskiptavinur", pluralLabel: "Viðskiptavinir", fields: [{ id: "name", label: "Nafn", type: "text", required: true }, { id: "email", label: "Netfang", type: "email", required: false }] },
      ],
      actions: [{ id: "create-booking", label: "Nýr tími", kind: "create", entityId: "booking" }, { id: "book", label: "Bóka", kind: "custom", entityId: "booking" }],
      permissions: { public: false, roles: ["owner", "member"] },
    };
  }
  if (appType === "website") {
    return {
      ...shared,
      appType,
      pages: [
        {
          id: "home", title: "Forsíða", path: "/", layout: "landing", sections: [
            { type: "hero", eyebrow: name, heading: name, body: "Vefsíða byggð með Amplify.", ctaLabel: "Hafa samband", ctaPageId: "contact" },
          ],
        },
        {
          id: "contact", title: "Samband", path: "/contact", layout: "landing", sections: [
            { type: "contact", heading: "Hafðu samband", body: "Sendu okkur línu og við svörum fljótt.", entityId: "inquiry", submitLabel: "Senda fyrirspurn" },
          ],
        },
      ],
      navigation: [
        { label: "Forsíða", pageId: "home", icon: "home" },
        { label: "Samband", pageId: "contact", icon: "mail" },
      ],
      entities: [inquiryEntity],
      actions: [{ id: "open-contact", label: "Hafa samband", kind: "navigate", pageId: "contact" }],
      permissions: { public: true, roles: ["owner"] },
    };
  }
  return {
    ...shared,
    appType,
    pages: [{ id: "overview", title: "Yfirlit", path: "/", layout: "dashboard" }],
    navigation: [{ label: "Yfirlit", pageId: "overview", icon: "layout-dashboard" }],
    entities: [],
    actions: [{ id: "view-suggestion", label: "Skoða tillögu", kind: "custom", pageId: "overview" }],
    permissions: { public: false, roles: ["owner"] },
  };
}
