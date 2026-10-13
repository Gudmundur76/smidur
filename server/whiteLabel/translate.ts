import { planningChat, type PlanningDeps } from "../planningLlm";
import { WL_MESSAGES_EN, sanitizeWlMessages, type WlMessageKey } from "../../shared/whiteLabelMessages";

const SYSTEM = `You translate the interface of a website/app/game builder product.
Return ONLY a JSON object with exactly the same keys as the input and translated string values.
Rules:
- Translate into the requested language naturally, as a native product designer would write UI copy. Short, clear, no marketing fluff.
- Keep placeholders such as {count} exactly as written.
- Keep "Amplify" and "2D"/"3D" unchanged. Keep the brand name of the partner unchanged.
- Buttons stay short (1-3 words). Do not add punctuation that the English source does not have.
- No markdown, no comments, no extra keys.`;

export type TranslateResult = { messages: Partial<Record<WlMessageKey, string>>; translated: number; total: number };

/** Machine-translates the English dictionary; keys that fail validation fall back to English at render time. */
export async function translateWlMessages(input: { locale: string; languageName: string; brandName: string; ownerOpenId?: string }, deps?: PlanningDeps): Promise<TranslateResult> {
  const total = Object.keys(WL_MESSAGES_EN).length;
  if (/^en(?:-|$)/i.test(input.locale)) return { messages: {}, translated: total, total };
  const reply = await planningChat<Partial<Record<WlMessageKey, string>>>({
    purpose: "white-label translation",
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `TARGET LANGUAGE: ${input.languageName} (${input.locale})\nPARTNER BRAND: ${input.brandName}\nSTRINGS:\n${JSON.stringify(WL_MESSAGES_EN)}` },
    ],
    maxTokens: 4000,
    json: true,
    parse: content => {
      const unfenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const start = unfenced.indexOf("{");
      const end = unfenced.lastIndexOf("}");
      if (start < 0 || end <= start) throw new Error("no json");
      const messages = sanitizeWlMessages(JSON.parse(unfenced.slice(start, end + 1)));
      if (Object.keys(messages).length < total * 0.8) throw new Error("incomplete translation");
      return messages;
    },
    attemptTimeoutMs: 60_000,
    signal: AbortSignal.timeout(150_000),
    ...(input.ownerOpenId ? { usage: { ownerOpenId: input.ownerOpenId, projectId: null, projectBuildId: null, category: "marketing_copy" as const } } : {}),
  }, deps);
  return { messages: reply.value, translated: Object.keys(reply.value).length, total };
}
