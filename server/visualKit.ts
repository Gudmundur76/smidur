import { createHash, randomUUID } from "node:crypto";
import { generateTextFreeImage } from "./imageProvider";
import { storagePut } from "./storage";
import { visualAssetSchema, visualTemplate, type VisualAsset, type VisualAssetRole, type VisualTemplateId } from "../shared/visualKit";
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

const SHOT_EN: Partial<Record<VisualUsage, string>> = {
  hero: "establishing wide shot",
  atmosphere: "medium shot deeper inside the same world",
  detail: "close insert shot of one telling detail",
  social: "square still from the same scene",
};
/** Continuity note for the shots of one cinematic pack. */
export function sequenceLine(sequence: { index: number; total: number }, usage: VisualUsage | undefined) {
  const total = Math.max(1, Math.min(6, Math.round(sequence.total)));
  const index = Math.max(1, Math.min(total, Math.round(sequence.index)));
  return `Sequence: shot ${index} of ${total} for the same film-like website — keep the same world, location style, colour grade, light direction, lens look and grain as the other shots; only the framing changes (${SHOT_EN[usage ?? "hero"] ?? "film still"}).`;
}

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
  /** Deadline signal from withVisualDeadline: cancels the provider call and prevents storage. */
  signal?: AbortSignal;
  /** Deterministic id (idempotent requests); random when omitted. */
  assetId?: string;
  /** Part of a multi-shot cinematic pack: keep one world, grade and light across the shots. */
  sequence?: { index: number; total: number };
}): Promise<{ asset: VisualAsset; usage: { provider: "openrouter" | "manus"; model: string; costUsd: number | null; ms: number } }> {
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
    ...(input.sequence ? [sequenceLine(input.sequence, usage)] : []),
    "If a place is visible it should feel authentically Icelandic, without clichés.",
    `Avoid: ${design.visual.avoid}. Never render text, letters, numbers, logos, watermarks, UI or buttons.`,
  ].join("\n");

  // OpenRouter chain first (sharper, true aspect ratios), Manus Image API as the fallback inside the provider.
  const generated = await generateTextFreeImage({ prompt, aspect, quality: "standard", signal: input.signal });
  const id = input.assetId ?? `asset-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  // Past the deadline nothing is stored, so a refunded image never leaves an orphaned file behind.
  if (input.signal?.aborted) throw new Error(VISUAL_TIMEOUT_MESSAGE);
  const stored = await storagePut(`visual-kit/${id}.jpg`, generated.buffer, "image/jpeg");
  const label = recipe ? `${recipe.label} · ${design.name}` : template.label;
  const asset = visualAssetSchema.parse({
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
  return {
    asset,
    usage: {
      provider: generated.model.startsWith("openrouter:") ? "openrouter" : "manus",
      model: generated.model,
      costUsd: generated.costUsd,
      ms: generated.ms,
    },
  };
}

/** Server-side deadline for one Visual Kit image (provider + storage). */
export const VISUAL_GENERATION_TIMEOUT_MS = 200_000;

/** Extra time a cancelled generation gets to settle (e.g. an upload already in flight) before we stop waiting. */
export const VISUAL_SETTLE_GRACE_MS = 45_000;
const VISUAL_TIMEOUT_MESSAGE = "Myndgerð tók of langan tíma.";
/**
 * Runs one image generation under a deadline. At `ms` the AbortSignal cancels the provider request and
 * prevents storage; we then *wait for the work to settle* before the caller refunds, so a refund is never
 * issued while a provider call is still running. Only a hung upload reaches the hard backstop.
 */
export async function withVisualDeadline<T>(run: (signal: AbortSignal) => Promise<T>, ms = VISUAL_GENERATION_TIMEOUT_MS, graceMs = VISUAL_SETTLE_GRACE_MS): Promise<T> {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), ms);
  let backstop: NodeJS.Timeout | undefined;
  const hardStop = new Promise<never>((_, reject) => {
    backstop = setTimeout(() => reject(new Error(VISUAL_TIMEOUT_MESSAGE)), ms + graceMs);
  });
  try {
    return await Promise.race([run(controller.signal), hardStop]);
  } catch (error) {
    if (controller.signal.aborted) throw new Error(VISUAL_TIMEOUT_MESSAGE);
    throw error;
  } finally {
    clearTimeout(deadline);
    clearTimeout(backstop);
  }
}

/** Stable asset id for an idempotent request key (matches the Visual Kit id pattern). */
export function visualAssetIdFor(projectId: number, requestKey: string): string {
  return `asset-${createHash("sha256").update(`${projectId}:${requestKey}`).digest("hex").slice(0, 16)}`;
}

/**
 * Phase 62: one AI-generated, seamlessly tileable material texture for game worlds
 * (concrete, rusted metal, wood, wet asphalt…). Rendered by the top image chain
 * (Seedream 4.5 / GPT-Image-2 / Flux 2 Pro) and stored for TextureLoader use.
 */
export async function generateGameTexture(input: { subject: string; assetId: string; signal?: AbortSignal }): Promise<VisualAsset> {
  const prompt = `Seamless tileable material texture, top-down orthographic view, flat even lighting, no shadows, no seams, photorealistic PBR albedo map of ${input.subject}, high surface detail, uniform scale, full-frame square`;
  const generated = await generateTextFreeImage({ prompt, aspect: "1:1", quality: "standard", ...(input.signal ? { signal: input.signal } : {}) });
  // Phase 66: past the deadline nothing is stored (mirrors generateVisualAsset).
  if (input.signal?.aborted) throw new Error(VISUAL_TIMEOUT_MESSAGE);
  const stored = await storagePut(`visual-kit/${input.assetId}.png`, generated.buffer, "image/png");
  return visualAssetSchema.parse({
    id: input.assetId,
    role: "texture",
    templateId: "game-texture",
    label: input.subject.slice(0, 80),
    prompt,
    alt: `Vefja-mynd: ${input.subject}`,
    crop: { desktop: "center", mobile: "center", textSafe: "center" },
    variationBudget: "eitt líkan",
    status: "generated",
    archived: false,
    kind: "texture",
    src: `/manus-storage/${stored.key}`,
    aspect: "1:1",
  });
}

/** Phase 76: one cinematic title-screen background for a game (16:9, no text). */
export async function generateGameKeyArt(input: { prompt: string; assetId: string; signal?: AbortSignal }): Promise<VisualAsset> {
  const prompt = `${input.prompt.slice(0, 850)}. Cinematic AAA video game key art, wide establishing composition with calm empty space on the left for a title, dramatic volumetric light, rich atmosphere, highly detailed photorealistic concept art. Absolutely no text, letters, logos, watermarks or UI.`.slice(0, 1200);
  const generated = await generateTextFreeImage({ prompt, aspect: "16:9", quality: "standard", ...(input.signal ? { signal: input.signal } : {}) });
  if (input.signal?.aborted) throw new Error(VISUAL_TIMEOUT_MESSAGE);
  const stored = await storagePut(`visual-kit/${input.assetId}.png`, generated.buffer, "image/png");
  return visualAssetSchema.parse({
    id: input.assetId,
    role: "hero",
    templateId: "realistic-photography",
    label: "Key art (title screen)",
    prompt,
    alt: "Key art leiksins fyrir titilskjá",
    crop: { desktop: "center", mobile: "center", textSafe: "left" },
    variationBudget: "eitt líkan",
    status: "generated",
    archived: false,
    kind: "image",
    usage: "hero",
    src: `/manus-storage/${stored.key}`,
    aspect: "16:9",
  });
}
