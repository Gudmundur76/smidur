import { z } from "zod";
import {
  COPY_LIMITS,
  MARKETING_GOALS,
  MARKETING_TONES,
  MASTER_FAMILY_LABELS,
  marketingCopySchema,
  type MarketingBrand,
  type MarketingBrief,
  type MarketingCopy,
  type MasterFamily,
} from "../../shared/marketing";
import { planningChat, type PlanningDeps, type PlanningUsage } from "../planningLlm";

/**
 * Campaign copy (Icelandic, channel character limits) and the English scene
 * description used to generate text-free master photographs.
 */

export type CopyContext = { projectName: string; projectPrompt: string; brief: MarketingBrief; brand: Pick<MarketingBrand, "wordmark"> };
export type GeneratedCopy = { copy: MarketingCopy; imageIdea: string; model: string; usage: PlanningUsage };

/** Shortens at a word boundary so a limit never cuts a word in half. */
export function clipToLimit(value: string, limit: number) {
  const clean = value.replace(/\s+/g, " ").trim().replace(/^["„“]+|["“”]+$/g, "");
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit + 1);
  const boundary = cut.lastIndexOf(" ");
  return (boundary > limit * 0.5 ? cut.slice(0, boundary) : clean.slice(0, limit)).replace(/[\s,;:–—-]+$/, "");
}

const rawCopySchema = z.object({
  headline: z.string(),
  headlineOptions: z.array(z.string()).optional(),
  subline: z.string().optional(),
  cta: z.string(),
  primaryText: z.string().optional(),
  shortHeadline: z.string().optional(),
  description: z.string().optional(),
  emailSubject: z.string().optional(),
  preheader: z.string().optional(),
  imageIdea: z.string().optional(),
});

/** Parses the model reply, clips every field to its channel limit and validates the result. */
export function parseCopyReply(content: string): { copy: MarketingCopy; imageIdea: string } {
  const json = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  const raw = rawCopySchema.parse(JSON.parse(json));
  const clip = (value: string | undefined, limit: number) => clipToLimit(value ?? "", limit);
  const headline = clip(raw.headline, COPY_LIMITS.headline);
  const copy = marketingCopySchema.parse({
    headline,
    headlineOptions: (raw.headlineOptions ?? []).map(option => clip(option, COPY_LIMITS.headline)).filter(option => option && option !== headline).slice(0, 3),
    subline: clip(raw.subline, COPY_LIMITS.subline),
    cta: clip(raw.cta, COPY_LIMITS.cta),
    primaryText: clip(raw.primaryText, COPY_LIMITS.primaryText),
    shortHeadline: clip(raw.shortHeadline || raw.headline, COPY_LIMITS.shortHeadline),
    description: clip(raw.description, COPY_LIMITS.description),
    emailSubject: clip(raw.emailSubject, COPY_LIMITS.emailSubject),
    preheader: clip(raw.preheader, COPY_LIMITS.preheader),
  });
  return { copy, imageIdea: clipToLimit(raw.imageIdea ?? "", 400) };
}

const SYSTEM_PROMPT = `Þú ert reyndur íslenskur auglýsingatextahöfundur. Þú skrifar stuttan, skýran og sannfærandi texta á vandaðri íslensku fyrir raunverulegar auglýsingar á samfélagsmiðlum, Google Ads og í fréttabréfum.

Reglur:
- Skrifaðu á eðlilegri, málfræðilega réttri íslensku með réttum beygingum og íslenskum gæsalöppum („…“) ef þær þarf.
- Virtu stafamörkin nákvæmlega; styttri texti er betri en lengri.
- Ekki lofa neinu sem kemur ekki fram í lýsingunni (engin uppdiktuð verð, prósentur, verðlaun, umsagnir eða tímamörk).
- Fyrirsögn á mynd er stutt og myndræn (helst 2–6 orð). Hnappur (CTA) er sögn í boðhætti, t.d. „Bóka tíma“ eða „Skoða vörur“.
- Engin myllumerki (#) og engin emoji.
- imageIdea er á ensku: lýsing á einni ljósmynd sem hentar herferðinni (umhverfi, viðfangsefni, birta, stemning). Engin orð, skilti eða merki í myndinni.

Svaraðu eingöngu með JSON-hlut með þessum lyklum:
{"headline": "≤${COPY_LIMITS.headline} stafir", "headlineOptions": ["2–3 aðrar fyrirsagnir ≤${COPY_LIMITS.headline} stafir"], "subline": "≤${COPY_LIMITS.subline} stafir", "cta": "≤${COPY_LIMITS.cta} stafir", "primaryText": "meginmál Meta-auglýsingar ≤${COPY_LIMITS.primaryText} stafir", "shortHeadline": "Google Ads fyrirsögn ≤${COPY_LIMITS.shortHeadline} stafir", "description": "≤${COPY_LIMITS.description} stafir", "emailSubject": "≤${COPY_LIMITS.emailSubject} stafir", "preheader": "≤${COPY_LIMITS.preheader} stafir", "imageIdea": "English photo scene, max 60 words"}`;

export function buildCopyMessages(context: CopyContext) {
  const goal = MARKETING_GOALS.find(item => item.id === context.brief.goal)?.label ?? context.brief.goal;
  const tone = MARKETING_TONES.find(item => item.id === context.brief.tone)?.label ?? context.brief.tone;
  const lines = [
    `Fyrirtæki eða verkefni: ${context.brand.wordmark || context.projectName}`,
    `Lýsing á starfseminni: ${context.projectPrompt.slice(0, 900)}`,
    `Markmið herferðar: ${goal}`,
    context.brief.offer ? `Tilboð eða skilaboð: ${context.brief.offer}` : "",
    context.brief.audience ? `Markhópur: ${context.brief.audience}` : "",
    `Tónn: ${tone}`,
    context.brief.mustInclude ? `Verður að koma fram: ${context.brief.mustInclude}` : "",
    context.brief.website ? `Vefslóð: ${context.brief.website}` : "",
    context.brief.imageDirection ? `Myndastefna (notandi): ${context.brief.imageDirection}` : "",
  ].filter(Boolean);
  return [
    { role: "system" as const, content: SYSTEM_PROMPT },
    { role: "user" as const, content: `${lines.join("\n")}\n\nSkrifaðu texta herferðarinnar.` },
  ];
}

export async function generateMarketingCopy(
  context: CopyContext,
  deps: PlanningDeps = {},
  usage?: { ownerOpenId: string; projectId?: number | null },
): Promise<GeneratedCopy> {
  const reply = await planningChat(
    {
      purpose: "Auglýsingatexti",
      messages: buildCopyMessages(context),
      maxTokens: 1800,
      json: true,
      parse: parseCopyReply,
      signal: AbortSignal.timeout(75_000),
      attemptTimeoutMs: 40_000,
      ...(usage ? { usage: { ...usage, category: "marketing_copy" } } : {}),
    },
    deps,
  );
  return { ...reply.value, model: reply.model, usage: reply.usage };
}

const COMPOSITION: Record<MasterFamily, string> = {
  portrait: "Vertical 4:5 frame. Place the main subject in the upper half; keep the lower third calm, softly lit and uncluttered so a headline can sit on it.",
  tall: "Tall 9:16 frame for a phone story. Keep the subject in the middle band; keep the top 15% and the lower half calm and simple for text.",
  wide: "Wide 16:9 frame. Place the subject in the right half; keep the left 45% calm, softly lit and uncluttered for a headline.",
};

/** English prompt for a text-free master photograph of one aspect family. */
export function buildMasterPrompt(input: { projectName: string; projectPrompt: string; brief: MarketingBrief; brand: Pick<MarketingBrand, "background" | "accent">; family: MasterFamily }) {
  const scene = input.brief.imageDirection.trim() || `A scene that represents this business: ${input.projectPrompt.slice(0, 300)}`;
  return [
    `Professional advertising photograph for "${input.projectName}".`,
    `Scene: ${scene}`,
    COMPOSITION[input.family],
    `Authentic, premium editorial look with natural light, realistic materials and true-to-life colours; Icelandic or Nordic setting when a location is visible. Subtle colour harmony with ${input.brand.background} and ${input.brand.accent}.`,
    "Absolutely no text, letters, numbers, logos, watermarks, signs, captions, borders or user-interface elements anywhere in the image.",
    `(${MASTER_FAMILY_LABELS[input.family].ratio})`,
  ].join("\n");
}
