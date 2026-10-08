import { createHash, randomUUID } from "node:crypto";
import { generateTextFreeImage } from "./imageProvider";
import { storagePut } from "./storage";
import { visualAssetSchema, visualTemplate, type VisualAssetRole, type VisualTemplateId } from "../shared/visualKit";
import { designPalette, resolveDesign, usageRole, visualRecipe, type VisualUsage } from "../shared/designSkills";
import type { AppSpec } from "../shared/appSpec";

const visualRateLimit = new Map<string, { windowStart: number; count: number }>();
const VISUAL_RATE_WINDOW_MS = 60_000;
const VISUAL_RATE_MAX = 3;

export function enforceVisualAssetRateLimit(identity: string, now = Date.now()) {
  const current = visualRateLimit.get(identity);
  if (!current || now - current.windowStart >= VISUAL_RATE_WINDOW_MS) {
    visualRateLimit.set(identity, { windowStart: now, count: 1 });
    return;
  }
  if (current.count >= VISUAL_RATE_MAX) throw new Error("Þú hefur náð hámarki á myndagerð í bili. Prófaðu aftur eftir smástund.");
  current.count += 1;
}

/** English composition guidance for the image model (the stored crop notes stay in Icelandic). */
const COMPOSITION_EN: Record<VisualUsage, { use: string; composition: string }> = {
  hero: { use: "website hero image", composition: "Main subject in the right 55% of the frame; keep the left 40% calm, even and low-detail so an HTML headline can sit there. Must also crop well to the centre 70% on mobile." },
  atmosphere: { use: "full-width section background", composition: "Wide composition with the focal point in the upper third; keep the lower 45% even and calm for text over a gradient." },
  detail: { use: "detail image for a services/product section", composition: "Subject centred in a 4:5 portrait frame; keep the top 18% calm." },
  social: { use: "square social media post", composition: "Centred square composition; keep the bottom 28% calm for a caption overlay." },
};

function usageForRole(role: VisualAssetRole): VisualUsage | undefined {
  if (role === "hero") return "hero";
  if (role === "background") return "atmosphere";
  if (role === "product") return "detail";
  if (role === "social") return "social";
  return undefined;
}

/**
 * Generates one Visual Kit image in the project's design skill. With `recipeId` the skill's recipe
 * (usage, aspect, subject, crop) drives the image; with `templateId` the legacy template does.
 */
export async function generateVisualAsset(input: {
  projectName: string;
  projectPrompt: string;
  spec: AppSpec;
  templateId?: VisualTemplateId;
  recipeId?: VisualUsage;
  brief?: string;
  /** Deterministic id (idempotent requests); random when omitted. */
  assetId?: string;
}) {
  const design = resolveDesign(input.spec);
  const recipe = input.recipeId ? visualRecipe(design, input.recipeId) : null;
  const template = visualTemplate(recipe?.templateId ?? input.templateId ?? "realistic-photography");
  const usage: VisualUsage | undefined = recipe?.id ?? usageForRole(template.role);
  const aspect = recipe?.aspect ?? "16:9";
  const crop = recipe?.crop ?? template.crop;
  const brief = (input.brief?.trim() || input.projectPrompt).slice(0, 600);
  const composition = usage ? COMPOSITION_EN[usage] : null;
  const prompt = [
    "Create one original, production-ready image for an Icelandic brand's website and marketing.",
    `Brand: ${input.projectName}. What they do: ${brief}`,
    `Use: ${composition?.use ?? template.label}. ${recipe ? `Subject: ${recipe.subject}.` : `Template: ${template.description}`}`,
    `Design skill "${design.name}": ${design.visual.direction}`,
    `Materials: ${design.visual.materials}. Lighting: ${design.visual.lighting}.`,
    `Palette guide for light, props and colour grading (never flat swatches): ${designPalette(design).join(", ")}.`,
    `Composition: ${composition?.composition ?? `${template.crop.desktop}. Keep ${template.crop.textSafe}.`}`,
    "If a place is visible it should feel authentically Icelandic, without clichés.",
    `Avoid: ${design.visual.avoid}. Never render text, letters, numbers, logos, watermarks, UI or buttons.`,
  ].join("\n");

  // OpenRouter chain first (sharper, true aspect ratios), Manus Image API as the fallback inside the provider.
  const generated = await generateTextFreeImage({ prompt, aspect, quality: "standard" });
  const id = input.assetId ?? `asset-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const stored = await storagePut(`visual-kit/${id}.jpg`, generated.buffer, "image/jpeg");
  const label = recipe ? `${recipe.label} · ${design.name}` : template.label;
  return visualAssetSchema.parse({
    id,
    role: usage ? usageRole(usage) : template.role,
    templateId: template.id,
    label: label.slice(0, 80),
    prompt: prompt.slice(0, 1200),
    alt: `${recipe?.label ?? template.label} fyrir ${input.projectName}`.slice(0, 240),
    crop,
    variationBudget: "Ein grunnmynd; næsta variation má breyta í ljósi, crop eða efnisáferð.",
    status: "generated",
    src: stored.url,
    usage,
    aspect,
  });
}

/** Server-side deadline for one Visual Kit image (provider + storage). */
export const VISUAL_GENERATION_TIMEOUT_MS = 200_000;

export function withVisualTimeout<T>(promise: Promise<T>, ms = VISUAL_GENERATION_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Myndgerð tók of langan tíma.")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Stable asset id for an idempotent request key (matches the Visual Kit id pattern). */
export function visualAssetIdFor(projectId: number, requestKey: string): string {
  return `asset-${createHash("sha256").update(`${projectId}:${requestKey}`).digest("hex").slice(0, 16)}`;
}
