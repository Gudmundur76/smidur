import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGeneratedAppSpec, validateEntityRecord, type AppSpec } from "../shared/appSpec";
import { buildCodeFrameDocument } from "../shared/codeFrame";
import { checkSubmitContract } from "./codegen/contract";
import { CodeOutputError } from "./codegen/files";
import { codegenContextFromSpec, generateNewApp } from "./codegen/generate";
import { CODEGEN_FALLBACK_MODEL, CODEGEN_PRIMARY_MODEL } from "./codegen/llm";
import { buildCreatePrompt, type CodegenEntity } from "./codegen/prompt";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));

beforeEach(() => {
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("CODEGEN_MODELS", "");
});
afterEach(() => { vi.unstubAllEnvs(); });

const INQUIRY: CodegenEntity = {
  id: "inquiry",
  label: "Fyrirspurn eða pöntun",
  fields: [
    { id: "name", label: "Fullt nafn", type: "text", required: true },
    { id: "email", label: "Netfang", type: "email", required: true },
    { id: "type", label: "Tegund erindis", type: "select", required: true, options: [
      { label: "Pöntun á afmælistertu", value: "cake" },
      { label: "Almenn fyrirspurn", value: "general" },
    ] },
    { id: "message", label: "Skilaboð", type: "textarea" },
  ],
};

const file = (content: string, path = "src/pages/Contact.tsx") => ({ path, content });

describe("submit contract check", () => {
  it("accepts a payload that matches the data model, with nested values, comments and templates", () => {
    const issues = checkSubmitContract([file(`
      const res = await submit("inquiry", {
        // visitor details
        name: form.name.trim(),
        email,
        type: "cake",
        message: \`Tegund: \${flavor}, stærð: {12}, áletrun: "\${text}"\`,
      });`)], [INQUIRY]);
    expect(issues).toEqual([]);
  });

  it("flags a select value that is neither an option value nor its label, listing allowed values", () => {
    const issues = checkSubmitContract([file(`submit("inquiry", { name, email, type: "Tertupöntun", message })`, "src/pages/OrderCake.tsx")], [INQUIRY]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("src/pages/OrderCake.tsx");
    expect(issues[0]).toContain('"Tertupöntun"');
    expect(issues[0]).toContain('"cake" (Pöntun á afmælistertu)');
  });

  it("accepts an option label because the server maps it to the value", () => {
    expect(checkSubmitContract([file(`submit("inquiry", { name, email, type: " almenn  fyrirspurn " })`)], [INQUIRY])).toEqual([]);
  });

  it("flags unknown entities, unknown fields and missing required fields", () => {
    const issues = checkSubmitContract([
      file(`submit("contact", { name })`),
      file(`submit('inquiry', { name, email, type: "general", phone: "555" })`, "src/a.tsx"),
      file(`submit("inquiry", { name, type: "general" })`, "src/b.tsx"),
    ], [INQUIRY]);
    expect(issues).toHaveLength(3);
    expect(issues[0]).toContain('óþekkt entity. Leyfð entity: "inquiry"');
    expect(issues[1]).toContain('óþekktan reit "phone"');
    expect(issues[2]).toContain('vantar skyldureiti: "email"');
  });

  it("does not judge spread payloads, dynamic values or non-script files", () => {
    const issues = checkSubmitContract([
      file(`submit("inquiry", { ...form, type: selected })`),
      file(`submit("inquiry", payload)`),
      file(`submit("inquiry", { name, email, type: \`\${kind}\` })`),
      file(`submit("contact", { name })`, "src/index.css"),
    ], [INQUIRY]);
    expect(issues).toEqual([]);
  });
});

describe("contract check in the generation pipeline", () => {
  const spec: AppSpec = { ...createGeneratedAppSpec("website", "Bakarí"), entities: [{ ...INQUIRY, pluralLabel: "Fyrirspurnir" } as AppSpec["entities"][number]] };
  const ok = { ok: true as const, bundle: "bundle", css: "", warnings: [] };
  const app = (type: string) => `import { submit } from "@amplify/sdk";
export default function App() {
  return <button onClick={() => submit("inquiry", { name: "Anna", email: "a@b.is", type: "${type}" })}>Senda</button>;
}`;
  const reply = (content: string) => `<plan>Plan</plan>\n<file path="src/App.tsx">\n${content}\n</file>`;

  it("passes allowed select values to the model in the create prompt", () => {
    const context = codegenContextFromSpec(spec);
    const prompt = buildCreatePrompt({ prompt: "p", suggestion: "s", name: "n", ...context });
    expect(prompt).toContain('leyfð gildi: "cake" = „Pöntun á afmælistertu“ | "general" = „Almenn fyrirspurn“');
  });

  it("runs the repair pass with the contract issue when compiled code sends an invalid select value", async () => {
    const callModel = vi.fn()
      .mockResolvedValueOnce({ text: reply(app("Tertupöntun")), model: CODEGEN_PRIMARY_MODEL, finishReason: "stop", outputTokens: 10 })
      .mockResolvedValueOnce({ text: reply(app("cake")), model: CODEGEN_PRIMARY_MODEL, finishReason: "stop", outputTokens: 10 });
    const compile = vi.fn().mockResolvedValue(ok);
    const stages: string[] = [];
    const result = await generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, stage => { stages.push(stage); }, { callModel, compile });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(String(callModel.mock.calls[1][0].user)).toContain('"Tertupöntun"');
    expect(stages).toEqual(["generating", "compiling", "fixing", "compiling"]);
    expect(result.files.find(item => item.path === "src/App.tsx")?.content).toContain('type: "cake"');
  });

  it("moves to the next model when the repaired code still breaks the contract", async () => {
    const callModel = vi.fn(async ({ model }: { model: string }) => ({
      text: reply(app(model === CODEGEN_FALLBACK_MODEL ? "general" : "Rangt")),
      model,
      finishReason: "stop",
      outputTokens: 10,
    }));
    const result = await generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, { callModel, compile: vi.fn().mockResolvedValue(ok) });
    expect(result.model).toBe(CODEGEN_FALLBACK_MODEL);
    expect(callModel).toHaveBeenCalledTimes(3);
  });

  it("reports the contract failure when every model keeps sending invalid values", async () => {
    const callModel = vi.fn(async ({ model }: { model: string }) => ({ text: reply(app("Rangt")), model, finishReason: "stop", outputTokens: 10 }));
    await expect(generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, { callModel, compile: vi.fn().mockResolvedValue(ok) }))
      .rejects.toThrow(CodeOutputError);
  });
});

describe("server-side select validation", () => {
  const spec: AppSpec = { ...createGeneratedAppSpec("website", "Bakarí"), entities: [{ ...INQUIRY, pluralLabel: "Fyrirspurnir" } as AppSpec["entities"][number]] };

  it("keeps exact option values and maps visible labels to their values", () => {
    expect(validateEntityRecord(spec, "inquiry", { name: "Anna", email: "a@b.is", type: "cake" }).type).toBe("cake");
    expect(validateEntityRecord(spec, "inquiry", { name: "Anna", email: "a@b.is", type: "Almenn fyrirspurn" }).type).toBe("general");
    expect(validateEntityRecord(spec, "inquiry", { name: "Anna", email: "a@b.is", type: "  PÖNTUN Á  AFMÆLISTERTU " }).type).toBe("cake");
  });

  it("still rejects values outside the options", () => {
    expect(() => validateEntityRecord(spec, "inquiry", { name: "Anna", email: "a@b.is", type: "Tertupöntun" })).toThrow("Tegund erindis inniheldur óheimilt gildi.");
  });
});

describe("generated app initial route", () => {
  it("injects the route as data instead of calling history APIs in the opaque-origin frame", () => {
    const html = buildCodeFrameDocument({ bundle: "", css: "", origin: "https://amplify.is", initialRoute: "/panta</script><script>alert(1)" });
    expect(html).not.toContain("replaceState");
    expect(html).toContain('globalThis.__AMPLIFY_INITIAL_ROUTE__ = "/panta\\u003c/script>\\u003cscript>alert(1)";');
    expect(html).not.toContain("</script><script>alert(1)");
  });
});
