import { z } from "zod";
import { designThemeIdSchema, type DesignThemeId } from "./designEngine";
import { DEFAULT_LOCALE, localeSchema } from "./locales";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Litur verður að vera hex-litur.");
/** Only project storage paths may be used as image sources (no remote/third-party URLs). */
export const STORAGE_SRC_PATTERN = /^\/manus-storage\/[A-Za-z0-9._\/-]{1,400}$/;
export function safeStorageSrc(src: unknown): string | undefined {
  return typeof src === "string" && STORAGE_SRC_PATTERN.test(src) && !src.includes("..") ? src : undefined;
}

const visualId = z.string().regex(/^[a-z][a-z0-9-]{1,48}$/, "Visual ID er ógilt.");

export const visualAssetRoleSchema = z.enum(["hero", "product", "brand", "social", "background", "icon", "texture", "sprite"]);
export type VisualAssetRole = z.infer<typeof visualAssetRoleSchema>;

export const visualAssetStatusSchema = z.enum(["planned", "generated", "failed"]);
export type VisualAssetStatus = z.infer<typeof visualAssetStatusSchema>;

export const visualTemplateIdSchema = z.enum([
  "ui-screenshot-system",
  "product-commerce-visual",
  "brand-identity-package",
  "brand-touchpoint-board",
  "architecture-space",
  "realistic-photography",
  "game-3d-model",
  "game-texture",
  "game-sprite",
]);
export type VisualTemplateId = z.infer<typeof visualTemplateIdSchema>;

export const visualCropSchema = z.object({
  desktop: z.string().min(1).max(120),
  mobile: z.string().min(1).max(120),
  textSafe: z.string().min(1).max(120),
});

export const visualAssetSchema = z.object({
  id: visualId,
  role: visualAssetRoleSchema,
  templateId: visualTemplateIdSchema,
  label: z.string().min(1).max(80),
  prompt: z.string().min(1).max(1200),
  alt: z.string().min(1).max(240),
  crop: visualCropSchema,
  variationBudget: z.string().min(1).max(240),
  status: visualAssetStatusSchema.default("planned"),
  archived: z.boolean().default(false),
  /** Phase 44: GLB 3D models live alongside images; renderers must check kind before <img>. */
  kind: z.enum(["image", "model", "texture", "sprite"]).default("image"),
  /** Phase 79: 2D game art — cut-out character/prop (transparent PNG) or a parallax layer. */
  spriteKind: z.enum(["hero", "enemy", "boss", "prop", "far", "mid"]).optional(),
  /** Phase 48: animation clip names for rigged GLB models (parsed from the GLB at registration). */
  clips: z.array(z.string().max(64)).max(16).optional(),
  /** Phase 82: 3D-rendered animation atlas of a 2D character (WebP sheet + atlas JSON). */
  atlasSrc: z.string().max(2048).optional().transform(value => safeStorageSrc(value)),
  atlasMeta: z.string().max(2048).optional().transform(value => safeStorageSrc(value)),
  /** Non-storage sources are dropped on parse (defence in depth for every renderer). */
  src: z.string().max(2048).optional().transform(value => safeStorageSrc(value)),
  /** Phase 31: where the asset is meant to be used in the app (design skill recipe). */
  usage: z.enum(["hero", "atmosphere", "detail", "social"]).optional(),
  aspect: z.enum(["16:9", "4:5", "1:1", "9:16"]).optional(),
  /** Phase 34: copied from the customer's existing website (original URL, for attribution only — never rendered). */
  importedFrom: z.string().url().max(2048).optional(),
  importedKind: z.enum(["logo", "photo", "partner", "icon"]).optional(),
  /** Wikimedia Commons photos: licence and author, which the generated site must print. */
  credit: z.object({
    title: z.string().max(160),
    author: z.string().max(160),
    license: z.string().max(80),
    licenseUrl: z.string().max(2048),
    sourceUrl: z.string().url().max(2048),
  }).optional(),
});
export type VisualAsset = z.infer<typeof visualAssetSchema>;
export const VISUAL_KIT_MAX_ASSETS = 12;
/**
 * Keeps a Visual Kit within its asset limit when new assets are added: planned/failed assets without an
 * image go first, then archived ones, then the oldest images. Input order is oldest first.
 */
export function capVisualAssets<T extends { src?: string; archived?: boolean }>(assets: T[], max = VISUAL_KIT_MAX_ASSETS): T[] {
  const result = [...assets];
  const drop = (predicate: (asset: T) => boolean) => {
    for (let index = 0; index < result.length && result.length > max; ) {
      if (predicate(result[index])) result.splice(index, 1);
      else index += 1;
    }
  };
  drop(asset => !asset.src);
  drop(asset => Boolean(asset.archived));
  return result.slice(result.length - Math.min(result.length, max));
}

export const visualKitSchema = z.object({
  locale: localeSchema.default(DEFAULT_LOCALE),
  themeId: designThemeIdSchema.default("amplify-nordic"),
  direction: z.string().min(1).max(280),
  palette: z.array(hexColor).min(1).max(5),
  assets: z.array(visualAssetSchema).max(VISUAL_KIT_MAX_ASSETS).default([]),
});
export type VisualKit = z.infer<typeof visualKitSchema>;

export const VISUAL_TEMPLATES: ReadonlyArray<{
  id: VisualTemplateId;
  role: VisualAssetRole;
  label: string;
  category: string;
  description: string;
  crop: VisualCrop;
}> = [
  { id: "ui-screenshot-system", role: "hero", label: "UI Screenshot System", category: "App og dashboard", description: "Sýnir appið sem skýra, trúverðuga vöru — ekki bara mockup.", crop: { desktop: "Aðalflötur í miðju 70%", mobile: "Miðlægur crop með 12% safe margin", textSafe: "Neðri 34% fyrir HTML-texta" } },
  { id: "product-commerce-visual", role: "product", label: "Product Commerce Visual", category: "Vörur og netverslun", description: "Vörumynd með skýrri efniskennd, ljósi og söluáherslu.", crop: { desktop: "Vara í hægri 55%", mobile: "Vara miðjuð með þröngum crop", textSafe: "Vinstri 38% fyrir HTML-texta" } },
  { id: "brand-identity-package", role: "brand", label: "Brand Identity Package", category: "Merki og vörumerki", description: "Fyrsta sjónræna stefnan: merki, letur, litir og notkun.", crop: { desktop: "Board í 2×2 kerfi", mobile: "Eitt identity panel í einu", textSafe: "Allur texti HTML nema final logo asset" } },
  { id: "brand-touchpoint-board", role: "social", label: "Brand Touchpoint Board", category: "Herferðir og social", description: "Sama vörumerki yfir vef, færslur og auglýsingaflöt.", crop: { desktop: "3 touchpoints í láréttri röð", mobile: "Einn touchpoint í hverjum swipe", textSafe: "Efri 25% fyrir yfirskrift" } },
  { id: "architecture-space", role: "background", label: "Architecture & Space", category: "Rými og arkitektúr", description: "Rými sem gefur þjónustu, stað eða appi sterkt samhengi.", crop: { desktop: "Focal point í hægri 55%", mobile: "Lóðrétt crop kringum focal point", textSafe: "Vinstri 40% lág-detail og dökk" } },
  { id: "realistic-photography", role: "hero", label: "Realistic Photography", category: "Ljósmynd og realism", description: "Trúverðug, cinematic mynd með raunverulegu ljósi og áferð.", crop: { desktop: "Viðfang í hægri 55%", mobile: "Andlit eða vara innan miðju 70%", textSafe: "Vinstri 40% lág-detail" } },
];

type VisualCrop = z.infer<typeof visualCropSchema>;

export const defaultVisualKit: VisualKit = {
  locale: "is-IS",
  themeId: "amplify-nordic",
  direction: "Nordic editorial: rólegt ljós, skýr hierarchy og ein ríkjandi sjónræn áhersla.",
  palette: ["#f4f6ef", "#273125", "#9fbe5c"],
  assets: [],
};

export function visualTemplate(id: VisualTemplateId) {
  return VISUAL_TEMPLATES.find(template => template.id === id) ?? VISUAL_TEMPLATES[0];
}

export function visualKitPalette(themeId: DesignThemeId): string[] {
  if (themeId === "amplify-editorial") return ["#181a1b", "#f3f0e7", "#d7e76f"];
  if (themeId === "amplify-ember") return ["#f8f1e9", "#3a2922", "#d8784b"];
  return defaultVisualKit.palette;
}
