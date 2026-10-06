import { randomUUID } from "node:crypto";
import { generateImage, listImageModels } from "./_core/imageGeneration";
import { visualAssetSchema, visualTemplate, type VisualTemplateId } from "../shared/visualKit";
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

function chooseAvailableImageModel(models: Array<{ model?: string; id?: string }>) {
  return models.find(model => model.id === "gpt-image-2" || model.id?.includes("gpt-image-2"))?.model;
}

export async function generateVisualAsset(input: { projectName: string; projectPrompt: string; spec: AppSpec; templateId: VisualTemplateId; brief?: string }) {
  const template = visualTemplate(input.templateId);
  const brief = input.brief?.trim() || input.projectPrompt;
  const prompt = [
    "Create one original production-ready visual asset for an Icelandic digital product.",
    `Project: ${input.projectName}. User brief: ${brief}`,
    `Art direction: ${input.spec.visualKit.direction}`,
    `Template direction: ${template.label}. ${template.description}`,
    `Use palette only as a visual guide: ${input.spec.visualKit.palette.join(", ")}.`,
    `Composition: ${template.crop.desktop}. Mobile crop: ${template.crop.mobile}. Keep ${template.crop.textSafe}.`,
    "Do not render UI copy, logos, buttons, watermarks or legible text inside the image. Keep typography as HTML overlay space.",
    "Premium Nordic editorial lighting, tactile material detail, restrained contrast, no stock-photo look.",
  ].join("\n");

  let model: string | undefined;
  try {
    model = chooseAvailableImageModel((await listImageModels()).models);
  } catch {
    model = undefined;
  }
  const result = await generateImage({ prompt, ...(model ? { model } : {}) });
  if (!result.url) throw new Error("Myndagerð skilaði ekki varanlegu asset-slóðinni.");
  return visualAssetSchema.parse({
    id: `asset-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    role: template.role,
    templateId: template.id,
    label: template.label,
    prompt,
    alt: `${template.label} fyrir ${input.projectName}`,
    crop: template.crop,
    variationBudget: "Ein grunnmynd; næsta variation má breyta í ljósi, crop eða efnisáferð.",
    status: "generated",
    src: result.url,
  });
}
