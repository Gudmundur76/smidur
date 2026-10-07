import { AI_QUOTA_MESSAGE, isAiQuotaExhausted, reportAiQuotaExhausted } from "./aiQuota";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { ENV } from "./_core/env";
import { designPlanSchema, planDesign } from "./design";

const REQUEST_TIMEOUT_MS = 45_000;
// GPT-5 models reason before answering; max_tokens would let reasoning consume the whole budget.
const SUGGESTION_COMPLETION_TOKENS = 4000;
const PLANNER_COMPLETION_TOKENS = 2000;
const LLM_REASONING = { effort: "low" } as const;
const SUGGESTION_TOKEN_TTL_MS = 10 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 5;

const systemPrompt = `
Þú ert Smiðsgreind, íslenskur product architect og UX leiðbeinandi innan Amplify.
Notandinn lýsir hugmynd að vef eða appi á íslensku. Skilaðu stuttri, gagnlegri byggingartillögu á íslensku.
Notaðu nákvæmlega þessa uppbyggingu:

HUGMYND
Ein setning sem endurspeglar það sem notandinn vill byggja.

FYRSTA ÚTGÁFA
3–5 hnitmiðaðir eiginleikar sem gera fyrstu útgáfuna nothæfa.

SKJÁR OG FLÆÐI
Stutt lýsing á helstu skjám og notendaflæði.

GAGNAGRUNNUR
Helstu gagnahlutir sem kerfið þarf, ef við á.

NÆSTA SKREF
Ein skýr spurning eða ákvörðun sem þarf að taka áður en bygging hefst.

Ekki skrifa kóða. Ekki lofa tengingum sem notandinn bað ekki um. Vertu skýr, hvetjandi og forðastu tæknilegt orðagjálfur.
`;

const designPlannerPrompt = `
Þú ert UX Planner innan íslenska app-byggjarans Amplify.
Greindu notendaprompt og textatillögu og skilaðu eingöngu JSON objecti með þessum lyklum:
{
  "appType": "website" (kynningar- eða fyrirtækjavefur), "booking" (bókanir) eða "generic" (gagnaapp),
  "themeId": "amplify-nordic", "amplify-ember" eða "amplify-editorial",
  "locale": "is-IS",
  "components": array með 3–12 gildum úr: navbar, hero, card, button, form, table, detail, tabs, modal, alert, empty-state, footer,
  "rationale": stutt skýring á íslensku, mest 400 stafir
}
Veldu aðeins gildi úr listunum. Ekki bæta við öðrum lyklum. Hafðu íslenskt locale alltaf.
`;

type RateLimitEntry = { windowStart: number; count: number };
const rateLimitEntries = new Map<string, RateLimitEntry>();

export function enforceAiRateLimit(identity: string, now = Date.now()) {
  const existing = rateLimitEntries.get(identity);
  if (!existing || now - existing.windowStart >= RATE_LIMIT_WINDOW_MS) {
    rateLimitEntries.set(identity, { windowStart: now, count: 1 });
    if (rateLimitEntries.size > 10_000) {
      for (const [key, entry] of rateLimitEntries) {
        if (now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) rateLimitEntries.delete(key);
      }
    }
    return;
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Þú hefur náð hámarki á AI-byggingum í bili. Prófaðu aftur eftir smástund.",
    });
  }

  existing.count += 1;
}

function hashValue(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

function getSigningSecret() {
  if (!ENV.cookieSecret) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Öryggisstilling Amplify er ekki tilbúin í þessu vinnuumhverfi.",
    });
  }
  return ENV.cookieSecret;
}

function parseJsonObject(value: string) {
  const unfenced = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const firstBrace = unfenced.indexOf("{");
  const lastBrace = unfenced.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error("Planner skilaði ekki JSON objecti.");
  return JSON.parse(unfenced.slice(firstBrace, lastBrace + 1));
}

async function refineDesignPlan(prompt: string, suggestion: string, fallback: ReturnType<typeof planDesign>, signal: AbortSignal) {
  const apiUrl = process.env.MANUS_API_URL;
  const apiKey = process.env.MANUS_API_KEY;
  if (!apiUrl || !apiKey) return fallback;

  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.MANUS_LLM_MODEL ?? "gpt-5-mini",
        messages: [
          { role: "system", content: designPlannerPrompt },
          { role: "user", content: `PROMPT:\n${prompt}\n\nTILLAGA:\n${suggestion}` },
        ],
        max_completion_tokens: PLANNER_COMPLETION_TOKENS,
        reasoning: LLM_REASONING,
        response_format: { type: "json_object" },
      }),
      signal,
    });
    if (!response.ok) {
      console.warn("[AI Planner] Provider returned non-success status", response.status);
      if (isAiQuotaExhausted(response.status)) reportAiQuotaExhausted("hönnunaráætlun");
      return fallback;
    }
    const rawBody = await response.text();
    let body: unknown = {};
    try { body = JSON.parse(rawBody); } catch { return fallback; }
    const plannerChoice = (body as { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }> })?.choices?.[0];
    const content = plannerChoice?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      console.warn("[AI Planner] Provider returned empty content", { finishReason: plannerChoice?.finish_reason ?? null });
      return fallback;
    }
    return designPlanSchema.parse(parseJsonObject(content));
  } catch (error) {
    console.warn("[AI Planner] Refinement failed", error instanceof Error ? error.name : "unknown");
    return fallback;
  }
}

export function createSuggestionToken(ownerOpenId: string, prompt: string, suggestion: string, now = Date.now(), designPlanPayload = "") {
  const payload = {
    exp: now + SUGGESTION_TOKEN_TTL_MS,
    ownerHash: hashValue(ownerOpenId),
    promptHash: hashValue(prompt),
    suggestionHash: hashValue(suggestion),
    designPlanHash: hashValue(designPlanPayload),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", getSigningSecret()).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export function verifySuggestionToken(token: string, ownerOpenId: string, prompt: string, suggestion: string, now = Date.now(), designPlanPayload?: string) {
  try {
    const [encodedPayload, encodedSignature] = token.split(".");
    if (!encodedPayload || !encodedSignature) return false;
    const expectedSignature = createHmac("sha256", getSigningSecret()).update(encodedPayload).digest("base64url");
    const provided = Buffer.from(encodedSignature);
    const expected = Buffer.from(expectedSignature);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;

    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as {
      exp?: number;
      ownerHash?: string;
      promptHash?: string;
      suggestionHash?: string;
      designPlanHash?: string;
    };
    return Boolean(
      payload.exp && payload.exp > now &&
      payload.ownerHash === hashValue(ownerOpenId) &&
      payload.promptHash === hashValue(prompt) &&
      payload.suggestionHash === hashValue(suggestion) &&
      (designPlanPayload === undefined || payload.designPlanHash === hashValue(designPlanPayload ?? "")),
    );
  } catch {
    return false;
  }
}

export async function generateBuildSuggestion(prompt: string, ownerOpenId: string) {
  const apiUrl = process.env.MANUS_API_URL;
  const apiKey = process.env.MANUS_API_KEY;

  if (!apiUrl || !apiKey) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Smiðsgreind er ekki tengd í þessu vinnuumhverfi enn.",
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.MANUS_LLM_MODEL ?? "gpt-5-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Hugmynd notanda:\n${prompt}` },
        ],
        max_completion_tokens: SUGGESTION_COMPLETION_TOKENS,
        reasoning: LLM_REASONING,
      }),
      signal: controller.signal,
    });

    const rawBody = await response.text();
    let body: unknown = {};
    try {
      body = JSON.parse(rawBody);
    } catch {
      console.warn("[AI] Provider returned invalid JSON", response.status);
    }
    if (!response.ok) {
      console.warn("[AI] Provider request failed", response.status);
      if (isAiQuotaExhausted(response.status, rawBody)) {
        reportAiQuotaExhausted("Smiðsgreind");
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: AI_QUOTA_MESSAGE });
      }
      throw new TRPCError({
        code: response.status === 429 ? "TOO_MANY_REQUESTS" : "INTERNAL_SERVER_ERROR",
        message: response.status === 429
          ? "Smiðsgreind er upptekin í augnablikinu. Prófaðu aftur eftir smástund."
          : "Smiðsgreind náði ekki að vinna úr hugmyndinni. Prófaðu aftur.",
      });
    }

    const choice = (body as { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }> })?.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      console.warn("[AI] Provider returned empty content", { finishReason: choice?.finish_reason ?? null });
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Smiðsgreind skilaði engu svari. Prófaðu að orða hugmyndina aðeins öðruvísi.",
      });
    }

    const suggestion = content.trim();
    const deterministicPlan = planDesign(prompt, suggestion);
    const designPlan = await refineDesignPlan(prompt, suggestion, deterministicPlan, controller.signal);
    return {
      suggestion,
      suggestionToken: createSuggestionToken(ownerOpenId, prompt, suggestion, Date.now(), JSON.stringify(designPlan)),
      designPlan,
    };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    if (error instanceof DOMException && error.name === "AbortError" || error instanceof Error && error.name === "AbortError") {
      throw new TRPCError({ code: "TIMEOUT", message: "Smiðsgreind tók of langan tíma. Prófaðu aftur." });
    }
    console.error("[AI] Build suggestion failed", error instanceof Error ? error.name : "unknown");
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Ekki tókst að ná sambandi við Smiðsgreind. Prófaðu aftur.",
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }
}
