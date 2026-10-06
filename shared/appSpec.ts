import { z } from "zod";
import { defaultDesignSystem, designSystemSchema, designThemeIdSchema } from "./designEngine";
import { defaultVisualKit, visualKitSchema } from "./visualKit";

const identifier = z.string().regex(/^[a-z][a-z0-9-]{1,48}$/, "ID má aðeins innihalda lowercase stafi, tölur og bandstrik.");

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
});

export const appPageSchema = z.object({
  id: identifier,
  title: z.string().min(1).max(80),
  path: z.string().regex(/^\/[a-z0-9-]*(\/[a-z0-9-]+)*$/),
  layout: z.enum(["dashboard", "table", "form", "detail", "empty"]),
  entityId: identifier.optional(),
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
  appType: z.enum(["booking", "generic"]),
  name: z.string().min(1).max(120),
  pages: z.array(appPageSchema).min(1).max(30),
  navigation: z.array(appNavigationItemSchema).max(20),
  entities: z.array(appEntitySchema).max(30),
  actions: z.array(appActionSchema).max(50),
  permissions: appPermissionsSchema,
  theme: appThemeSchema,
  designSystem: designSystemSchema.default(defaultDesignSystem),
  visualKit: visualKitSchema.default(defaultVisualKit),
}).superRefine((spec, ctx) => {
  const pageIds = new Set(spec.pages.map(page => page.id));
  const entityIds = new Set(spec.entities.map(entity => entity.id));
  for (const item of spec.navigation) {
    if (!pageIds.has(item.pageId)) ctx.addIssue({ code: "custom", path: ["navigation"], message: `Navigation vísar í óþekkta síðu: ${item.pageId}` });
  }
  for (const page of spec.pages) {
    if (page.entityId && !entityIds.has(page.entityId)) ctx.addIssue({ code: "custom", path: ["pages"], message: `Síða vísar í óþekkt entity: ${page.entityId}` });
  }
});

export type AppSpec = z.infer<typeof appSpecSchema>;
export type AppPage = z.infer<typeof appPageSchema>;
export type AppEntity = z.infer<typeof appEntitySchema>;
export type AppField = z.infer<typeof appFieldSchema>;
export type AppAction = z.infer<typeof appActionSchema>;

export const entityRecordDataSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

export function validateEntityRecord(spec: AppSpec, entityId: string, rawData: unknown): Record<string, string | number | boolean | null> {
  const entity = spec.entities.find(item => item.id === entityId);
  if (!entity) throw new Error("Entity fannst ekki í app-spec.");
  const data = entityRecordDataSchema.parse(rawData);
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
    if (field.type === "select" && field.options && !field.options.some(option => option.value === String(value))) throw new Error(`${field.label} inniheldur óheimilt gildi.`);
  }
  return data;
}

export function createGeneratedAppSpec(appType: AppSpec["appType"], name: string): AppSpec {
  if (appType === "booking") {
    return {
      schemaVersion: 1,
      appType,
      name,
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
      theme: { themeId: "amplify-nordic", accent: "#9fbe5c", surface: "light", radius: "soft" },
      designSystem: defaultDesignSystem,
      visualKit: defaultVisualKit,
    };
  }
  return {
    schemaVersion: 1,
    appType,
    name,
    pages: [{ id: "overview", title: "Yfirlit", path: "/", layout: "dashboard" }],
    navigation: [{ label: "Yfirlit", pageId: "overview", icon: "layout-dashboard" }],
    entities: [],
    actions: [{ id: "view-suggestion", label: "Skoða tillögu", kind: "custom", pageId: "overview" }],
    permissions: { public: false, roles: ["owner"] },
    theme: { themeId: "amplify-nordic", accent: "#9fbe5c", surface: "light", radius: "soft" },
    designSystem: defaultDesignSystem,
    visualKit: defaultVisualKit,
  };
}
