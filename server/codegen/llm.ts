import { AI_QUOTA_MESSAGE, isAiQuotaExhausted, reportAiQuotaExhausted } from "../aiQuota";
/**
 * Chat-completions client for code generation (Manus LLM proxy). No streaming on the proxy,
 * so each call waits for the full answer; timeouts are generous but bounded.
 */
export const CODEGEN_PRIMARY_MODEL = "claude-sonnet-4-6";
export const CODEGEN_FALLBACK_MODEL = "gemini-3-flash-preview";
export const CODEGEN_MODELS = [CODEGEN_PRIMARY_MODEL, CODEGEN_FALLBACK_MODEL] as const;

const MAX_OUTPUT_TOKENS = 32_000;
const TIMEOUT_MS = 200_000;

export class CodegenModelError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
    this.name = "CodegenModelError";
  }
}

export type ModelReply = { text: string; model: string; finishReason: string | null; outputTokens: number | null };

type ChatResponse = {
  choices?: Array<{ finish_reason?: string | null; message?: { content?: unknown } }>;
  usage?: { completion_tokens?: number };
};

function readContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map(part => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "")).join("");
  }
  return "";
}

export async function callCodegenModel(
  input: { model: string; system: string; user: string },
  fetchImpl: typeof fetch = fetch,
): Promise<ModelReply> {
  const apiUrl = process.env.MANUS_API_URL;
  const apiKey = process.env.MANUS_API_KEY;
  if (!apiUrl || !apiKey) throw new CodegenModelError("Kóðagerð er ekki stillt á þjóninum.", false);

  let response: Response;
  try {
    response = await fetchImpl(`${apiUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: input.model,
        // Claude and Gemini on the proxy use max_tokens (never max_completion_tokens).
        max_tokens: MAX_OUTPUT_TOKENS,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.user },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new CodegenModelError(timedOut ? `${input.model} svaraði ekki innan tímamarka.` : `${input.model}: tenging mistókst.`);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    console.warn(`[Codegen] ${input.model} HTTP ${response.status}: ${detail}`);
    if (isAiQuotaExhausted(response.status, detail)) {
      reportAiQuotaExhausted("kóðagerð");
      // Every model shares the same quota, so trying the fallback model would only fail again.
      throw new CodegenModelError(AI_QUOTA_MESSAGE, false);
    }
    throw new CodegenModelError(`${input.model} skilaði villu (${response.status}).`);
  }
  const payload = (await response.json().catch(() => null)) as ChatResponse | null;
  const choice = payload?.choices?.[0];
  const text = readContent(choice?.message?.content).trim();
  const finishReason = choice?.finish_reason ?? null;
  if (finishReason === "length") throw new CodegenModelError(`${input.model} kláraði ekki kóðann (úttak of langt).`);
  if (!text) throw new CodegenModelError(`${input.model} skilaði tómu svari.`);
  return { text, model: input.model, finishReason, outputTokens: payload?.usage?.completion_tokens ?? null };
}
