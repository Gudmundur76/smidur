import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { ENV } from "./_core/env";
import { planDesign } from "./design";

const REQUEST_TIMEOUT_MS = 45_000;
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

export function createSuggestionToken(ownerOpenId: string, prompt: string, suggestion: string, now = Date.now()) {
  const payload = {
    exp: now + SUGGESTION_TOKEN_TTL_MS,
    ownerHash: hashValue(ownerOpenId),
    promptHash: hashValue(prompt),
    suggestionHash: hashValue(suggestion),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", getSigningSecret()).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export function verifySuggestionToken(token: string, ownerOpenId: string, prompt: string, suggestion: string, now = Date.now()) {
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
    };
    return Boolean(
      payload.exp && payload.exp > now &&
      payload.ownerHash === hashValue(ownerOpenId) &&
      payload.promptHash === hashValue(prompt) &&
      payload.suggestionHash === hashValue(suggestion),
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
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Hugmynd notanda:\n${prompt}` },
        ],
        temperature: 0.35,
        max_tokens: 900,
      }),
      signal: controller.signal,
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new TRPCError({
        code: response.status === 429 ? "TOO_MANY_REQUESTS" : "INTERNAL_SERVER_ERROR",
        message: response.status === 429
          ? "Smiðsgreind er upptekin í augnablikinu. Prófaðu aftur eftir smástund."
          : "Smiðsgreind náði ekki að vinna úr hugmyndinni. Prófaðu aftur.",
      });
    }

    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Smiðsgreind skilaði engu svari. Prófaðu að orða hugmyndina aðeins öðruvísi.",
      });
    }

    const suggestion = content.trim();
    return {
      suggestion,
      suggestionToken: createSuggestionToken(ownerOpenId, prompt, suggestion),
      designPlan: planDesign(prompt, suggestion),
    };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new TRPCError({ code: "TIMEOUT", message: "Smiðsgreind tók of langan tíma. Prófaðu aftur." });
    }
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Ekki tókst að ná sambandi við Smiðsgreind. Prófaðu aftur.",
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }
}
