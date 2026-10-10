import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGeneratedAppSpec } from "../shared/appSpec";
import { buildCodeFrameDocument, CODE_FRAME_SANDBOX, escapeInlineScript } from "../shared/codeFrame";
import { toEntityData } from "../shared/entityData";
import { compileProject } from "./codegen/compile";
import { CodeOutputError, mergeFiles, parseCodeOutput } from "./codegen/files";
import { buildRuntimeFixRequest, generateNewApp } from "./codegen/generate";
import { CODEGEN_FALLBACK_MODEL, CODEGEN_PRIMARY_MODEL, CodegenModelError } from "./codegen/llm";
import { enforcePublicSubmitRateLimit, PublicSubmitRateLimitError, publicSubmitInputSchema } from "./publicSubmit";

// The default model chain depends on the environment (OpenRouter key); pin every test to the Manus-only chain.
beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("CODEGEN_MODELS", "");
});
afterEach(() => { vi.unstubAllEnvs(); });
const APP = `import { useState } from "react";
import { Sparkles } from "lucide-react";
import { submit } from "@amplify/sdk";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));

export default function App() {
  const [sent, setSent] = useState(false);
  return (
    <main className="p-8">
      <Sparkles aria-hidden="true" />
      <button onClick={() => submit("inquiry", { name: "Anna", email: "anna@example.is", message: "Halló" }).then(() => setSent(true))}>Senda</button>
      {sent && <p>Takk!</p>}
    </main>
  );
}
`;

const reply = (files: Record<string, string>, plan = "Plan") =>
  `<plan>${plan}</plan>\n${Object.entries(files).map(([path, content]) => `<file path="${path}">\n${content}\n</file>`).join("\n")}`;

describe("codegen output parsing", () => {
  it("parses plan, files and deletes and strips code fences", () => {
    const parsed = parseCodeOutput(`<plan>Ný forsíða</plan>\n<file path="src/App.tsx">\n\`\`\`tsx\n${APP}\`\`\`\n</file>\n<delete path="src/Old.tsx" />`);
    expect(parsed.plan).toBe("Ný forsíða");
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0].content.startsWith("import { useState }")).toBe(true);
    expect(parsed.deletes).toEqual(["src/Old.tsx"]);
  });

  it("rejects paths outside src/ and path traversal instead of rewriting them", () => {
    expect(() => parseCodeOutput(`<file path="../server/db.ts">x</file>`)).toThrow(CodeOutputError);
    expect(() => parseCodeOutput(`<file path="/etc/passwd">x</file>`)).toThrow(CodeOutputError);
    expect(() => parseCodeOutput(`<file path="src/../../x.ts">x</file>`)).toThrow(CodeOutputError);
  });

  it("never deletes the entry file and requires src/App.tsx after merging", () => {
    expect(parseCodeOutput(`<delete path="src/App.tsx" />`).deletes).toEqual([]);
    expect(() => mergeFiles([], { plan: "", files: [{ path: "src/Other.tsx", content: "x" }], deletes: [] })).toThrow(/App\.tsx vantar/);
  });
});

describe("codegen compiler", () => {
  it("bundles React/SDK as globals and tree-shakes lucide icons", async () => {
    const result = await compileProject([{ path: "src/App.tsx", content: APP }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle).not.toMatch(/from\s*["']lucide-react["']/);
    expect(result.bundle).not.toMatch(/require\(["']react["']\)/);
    expect(result.bundle.length).toBeLessThan(120_000);
  }, 30_000);

  it("rejects packages outside the allowlist with an Icelandic message", async () => {
    const result = await compileProject([{ path: "src/App.tsx", content: `import axios from "axios";\nexport default function App() { return <div>{String(axios)}</div>; }\n` }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toMatch(/ekki leyfður/);
  }, 30_000);

  it("reports syntax errors with file and line", async () => {
    const result = await compileProject([{ path: "src/App.tsx", content: "export default function App() { return <div>; }\n" }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toMatch(/src\/App\.tsx:\d+/);
  }, 30_000);
});

describe("sandboxed code frame document", () => {
  it("uses an opaque-origin sandbox and a CSP limited to same-origin media fetches", () => {
    expect(CODE_FRAME_SANDBOX).not.toMatch(/allow-same-origin/);
    const html = buildCodeFrameDocument({ bundle: "console.log(1)", css: "", origin: "https://amplify.example" });
    // Phase 44: same-origin fetch is allowed for Visual Kit GLB models via /api/media (opaque origin, no cookies).
    expect(html).toContain("connect-src 'self' https://amplify.example");
    expect(html).not.toMatch(/connect-src[^;]*('none'|\*)/);
    expect(html).toContain("https://amplify.example/runtime/");
  });

  it("escapes closing script tags inside the bundle", () => {
    expect(escapeInlineScript(`a("</script><script>alert(1)</script>")`)).not.toMatch(/<\/script>/i);
    const count = (html: string) => html.match(/<\/script>/gi)?.length ?? 0;
    const baseline = buildCodeFrameDocument({ bundle: "x=1", css: "", origin: "https://amplify.example" });
    const html = buildCodeFrameDocument({ bundle: `x="</script><img src=x>"`, css: "", origin: "https://amplify.example" });
    expect(count(html)).toBe(count(baseline));
    expect(html).not.toContain(`x="</script>`);
  });

  it("rejects non-http origins", () => {
    expect(() => buildCodeFrameDocument({ bundle: "", css: "", origin: "javascript:alert(1)" })).toThrow();
  });
});

describe("codegen pipeline", () => {
  const spec = createGeneratedAppSpec("website", "Arkitektastofa");
  const ok = { ok: true as const, bundle: "bundle", css: "", warnings: [] };

  it("runs exactly one automatic fix round when the first output does not compile", async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce({ text: reply({ "src/App.tsx": "broken" }), model: CODEGEN_PRIMARY_MODEL, finishReason: "stop", outputTokens: 10 })
      .mockResolvedValueOnce({ text: reply({ "src/App.tsx": APP }), model: CODEGEN_PRIMARY_MODEL, finishReason: "stop", outputTokens: 10 });
    const compile = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, errors: ["src/App.tsx:1:1: Unexpected"] })
      .mockResolvedValueOnce(ok);
    const stages: string[] = [];
    const result = await generateNewApp({ prompt: "Vefsíða fyrir arkitektastofu", suggestion: "Forsíða", name: "Arkitektastofa", spec }, stage => { stages.push(stage); }, { callModel, compile });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(String(callModel.mock.calls[1][0].user)).toContain("Unexpected");
    expect(stages).toEqual(["generating", "compiling", "fixing", "compiling"]);
    expect(result.model).toBe(CODEGEN_PRIMARY_MODEL);
  });

  it("falls back to the secondary model when the primary output stays broken", async () => {
    const callModel = vi.fn(async ({ model }: { model: string }) => ({ text: reply({ "src/App.tsx": APP }), model, finishReason: "stop", outputTokens: 10 }));
    const compile = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, errors: ["e1"] })
      .mockResolvedValueOnce({ ok: false as const, errors: ["e2"] })
      .mockResolvedValueOnce(ok);
    const result = await generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, { callModel, compile });
    expect(result.model).toBe(CODEGEN_FALLBACK_MODEL);
    expect(callModel).toHaveBeenCalledTimes(3);
  });

  it("does not retry with another model on non-retryable provider errors", async () => {
    const callModel = vi.fn().mockRejectedValue(new CodegenModelError("Óheimilt", false));
    await expect(generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, { callModel, compile: vi.fn() })).rejects.toThrow("Óheimilt");
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it("bounds runtime error text sent back to the model", () => {
    const request = buildRuntimeFixRequest("x".repeat(2000), Array.from({ length: 40 }, (_, i) => `at line ${i}`).join("\n"));
    expect(request.length).toBeLessThan(1600);
    expect(request).not.toContain("at line 10");
  });
});

describe("form data from generated apps", () => {
  it("keeps only primitive values within entity limits", () => {
    const data = toEntityData({ name: "Anna", age: 31, ok: true, empty: null, nested: { a: 1 }, nan: Number.NaN, long: "x".repeat(5000), skip: undefined });
    expect(data).toEqual({ name: "Anna", age: 31, ok: true, empty: null, nested: "{\"a\":1}", nan: null, long: "x".repeat(2000) });
    expect(Object.keys(toEntityData(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, i]))))).toHaveLength(30);
  });

  it("validates public submissions and rate limits per visitor and app", () => {
    expect(publicSubmitInputSchema.safeParse({ slug: "arkitekt-1", entityId: "inquiries", data: { name: "Anna" } }).success).toBe(true);
    expect(publicSubmitInputSchema.safeParse({ slug: "../x", entityId: "inquiries", data: {} }).success).toBe(false);
    const now = 1_000_000;
    let blocked = false;
    for (let i = 0; i < 50; i += 1) {
      try {
        enforcePublicSubmitRateLimit("visitor-test", "arkitekt-1", now + i);
      } catch (error) {
        expect(error).toBeInstanceOf(PublicSubmitRateLimitError);
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);
    expect(() => enforcePublicSubmitRateLimit("visitor-other", "arkitekt-1", now)).not.toThrow();
  });
});

describe("AI usage quota exhausted (HTTP 412)", () => {
  it("stops code generation immediately with a clear Icelandic message instead of trying the fallback model", async () => {
    const { callCodegenModel } = await import("./codegen/llm");
    const { AI_QUOTA_MESSAGE } = await import("./aiQuota");
    vi.stubEnv("MANUS_API_URL", "https://forge.example");
    vi.stubEnv("MANUS_API_KEY", "test-key");
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: 9, message: "your account has hit a usage exhausted" }), { status: 412 }));
    const error = await callCodegenModel({ model: CODEGEN_PRIMARY_MODEL, system: "s", user: "u" }, fetchImpl as unknown as typeof fetch).catch(e => e);
    expect(error).toBeInstanceOf(CodegenModelError);
    expect(error.retryable).toBe(false);
    expect(error.message).toBe(AI_QUOTA_MESSAGE);

    const callModel = vi.fn().mockRejectedValue(new CodegenModelError(AI_QUOTA_MESSAGE, false));
    await expect(generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec: createGeneratedAppSpec("website", "n") }, () => undefined, { callModel, compile: vi.fn() })).rejects.toThrow(AI_QUOTA_MESSAGE);
    expect(callModel).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  it("notifies the owner at most once per hour", async () => {
    const { reportAiQuotaExhausted, isAiQuotaExhausted } = await import("./aiQuota");
    expect(isAiQuotaExhausted(412)).toBe(true);
    expect(isAiQuotaExhausted(500, "your account has hit a usage exhausted")).toBe(true);
    expect(isAiQuotaExhausted(500, "boom")).toBe(false);
    const t = 5_000_000_000_000;
    expect(reportAiQuotaExhausted("test", t)).toBe(true);
    expect(reportAiQuotaExhausted("test", t + 60_000)).toBe(false);
    expect(reportAiQuotaExhausted("test", t + 61 * 60_000)).toBe(true);
  });
});
