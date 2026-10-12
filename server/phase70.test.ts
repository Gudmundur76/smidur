import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createGeneratedAppSpec } from "../shared/appSpec";
import {
  decodeSelectionRequest,
  describeSelection,
  encodeSelectionRequest,
  normalizeSelection,
  rankSelectionFiles,
  selectionLabel,
} from "../shared/elementSelection";
import { applyEditBlocks, CodeEditApplyError, mergeFiles, parseCodeOutput } from "./codegen/files";
import { generateAppEdit } from "./codegen/generate";
import { extractDraftProgress } from "./codegen/progress";
import { CODEGEN_EDIT_RULES } from "./codegen/prompt";

const APP = `import { Hero } from "./components/Hero";\nexport default function App() {\n  return <main><Hero /></main>;\n}\n`;
const HERO = `export function Hero() {\n  return (\n    <section className="hero">\n      <h1 className="hero-title">Byggjum framtíðina</h1>\n      <a href="/hafa-samband">Hafa samband</a>\n    </section>\n  );\n}\n`;
const BASE = [
  { path: "src/App.tsx", content: APP },
  { path: "src/components/Hero.tsx", content: HERO },
  { path: "src/components/Footer.tsx", content: `export function Footer() {\n  return <footer className="footer">© Stofan</footer>;\n}\n` },
];

describe("Phase 70 — markvissar <edit> breytingar", () => {
  it("þáttar edit-blokkir og beitir þeim án þess að snerta aðrar línur", () => {
    const raw = `<plan>Breyti fyrirsögn</plan>\n<edit path="src/components/Hero.tsx">\n<search>\n      <h1 className="hero-title">Byggjum framtíðina</h1>\n</search>\n<replace>\n      <h1 className="hero-title text-6xl">Hönnun sem endist</h1>\n</replace>\n</edit>`;
    const parsed = parseCodeOutput(raw);
    expect(parsed.files).toHaveLength(0);
    expect(parsed.edits).toHaveLength(1);
    const merged = mergeFiles(BASE, parsed);
    const hero = merged.find(file => file.path === "src/components/Hero.tsx")!.content;
    expect(hero).toContain("Hönnun sem endist");
    expect(hero).not.toContain("Byggjum framtíðina");
    expect(hero).toContain('<a href="/hafa-samband">Hafa samband</a>');
    expect(merged.find(file => file.path === "src/App.tsx")!.content).toBe(APP);
  });

  it("styður margar blokkir í röð og hunsar bil í línulok", () => {
    const next = applyEditBlocks("src/components/Hero.tsx", HERO.replace("</h1>", "</h1>   "), [
      { search: `      <h1 className="hero-title">Byggjum framtíðina</h1>`, replace: `      <h1 className="hero-title">A</h1>` },
      { search: `Hafa samband</a>`, replace: `Bóka fund</a>` },
    ]);
    expect(next).toContain(">A</h1>");
    expect(next).toContain("Bóka fund</a>");
  });

  it("hafnar leitartexta sem finnst ekki eða er tvíræður", () => {
    expect(() => applyEditBlocks("src/x.tsx", "a\nb\n", [{ search: "c", replace: "d" }])).toThrow(CodeEditApplyError);
    expect(() => applyEditBlocks("src/x.tsx", "a\na\n", [{ search: "a", replace: "d" }])).toThrow(/2 sinnum/);
    expect(() => mergeFiles(BASE, { plan: "", files: [], deletes: [], edits: [{ path: "src/Nytt.tsx", blocks: [{ search: "x", replace: "y" }] }] })).toThrow(/ekki til/);
  });

  it("framvinda sýnir skrár sem eru í <edit>", () => {
    const draft = extractDraftProgress(`<plan>p</plan><edit path="src/components/Hero.tsx"><search>a</search><replace>b</replace></edit><edit path="src/App.tsx"><search>`);
    expect(draft.files.map(file => [file.path, file.state])).toEqual([["src/components/Hero.tsx", "done"], ["src/App.tsx", "writing"]]);
  });

  it("generateAppEdit biður um heila skrá ef leitarblokk passar ekki", async () => {
    const spec = createGeneratedAppSpec("website", "Arkitektastofa");
    const bad = `<edit path="src/components/Hero.tsx"><search>\nEkki til\n</search><replace>\nx\n</replace></edit>`;
    const good = `<file path="src/components/Hero.tsx">${HERO.replace("Byggjum framtíðina", "Ný fyrirsögn")}</file>`;
    const callModel = vi.fn()
      .mockResolvedValueOnce({ text: bad, model: "m", finishReason: "stop", outputTokens: 5 })
      .mockResolvedValueOnce({ text: good, model: "m", finishReason: "stop", outputTokens: 5 });
    const compile = vi.fn(async () => ({ ok: true as const, bundle: "b", css: "", errors: [] }));
    const result = await generateAppEdit({ request: "Breyttu fyrirsögn", originalPrompt: "p", files: BASE, spec }, () => undefined, { callModel, compile: compile as never, models: ["m"] });
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(String(callModel.mock.calls[1][0].user)).toContain('<file path="src/components/Hero.tsx">');
    expect(result.files.find(file => file.path === "src/components/Hero.tsx")!.content).toContain("Ný fyrirsögn");
  });

  it("reglurnar kenna edit-sniðið", () => {
    expect(CODEGEN_EDIT_RULES).toContain("<edit path=");
    expect(CODEGEN_EDIT_RULES).toContain("VALINN HLUTA");
  });
});

describe("Phase 70 — Velja hluta", () => {
  const raw = { tag: "H1", text: "  Byggjum   framtíðina ", classes: ["hero-title", "bad class<script>"], ancestors: ["section.hero"], route: "/", attributes: { "aria-label": "Fyrirsögn", onclick: "x" } };

  it("normalizeSelection hreinsar ótraust gögn", () => {
    const selection = normalizeSelection(raw)!;
    expect(selection.tag).toBe("h1");
    expect(selection.text).toBe("Byggjum framtíðina");
    expect(selection.classes).toEqual(["hero-title"]);
    expect(selection.attributes).toEqual({ "aria-label": "Fyrirsögn" });
    expect(normalizeSelection({ tag: "<img onerror>" })).toBeNull();
    expect(normalizeSelection("x")).toBeNull();
    expect(selectionLabel(selection)).toBe("<h1> „Byggjum framtíðina“");
  });

  it("raðar skrám eftir texta og klösum og lýsir valinu", () => {
    const selection = normalizeSelection(raw)!;
    expect(rankSelectionFiles(selection, BASE)[0]).toBe("src/components/Hero.tsx");
    const block = describeSelection(selection, BASE);
    expect(block).toContain("VALINN HLUTI");
    expect(block).toContain("Líklegast skilgreint í: src/components/Hero.tsx");
  });

  it("encode/decode heldur texta notanda aðskildum frá vali", () => {
    const selection = normalizeSelection(raw)!;
    const stored = encodeSelectionRequest("Gerðu þetta stærra", selection);
    const decoded = decodeSelectionRequest(stored);
    expect(decoded.text).toBe("Gerðu þetta stærra");
    expect(decoded.selection).toEqual(selection);
    expect(decodeSelectionRequest("Venjuleg beiðni")).toEqual({ text: "Venjuleg beiðni", selection: null });
    expect(encodeSelectionRequest("x", null)).toBe("x");
  });

  it("generateAppEdit setur valinn hluta og líklega skrá í promptið", async () => {
    const spec = createGeneratedAppSpec("website", "Arkitektastofa");
    const callModel = vi.fn().mockResolvedValue({ text: `<edit path="src/components/Hero.tsx"><search>\nByggjum framtíðina\n</search><replace>\nStærra\n</replace></edit>`, model: "m", finishReason: "stop", outputTokens: 5 });
    const compile = vi.fn(async () => ({ ok: true as const, bundle: "b", css: "", errors: [] }));
    await generateAppEdit({ request: encodeSelectionRequest("Gerðu þetta stærra", normalizeSelection(raw)), originalPrompt: "p", files: BASE, spec }, () => undefined, { callModel, compile: compile as never, models: ["m"] });
    const user = String(callModel.mock.calls[0][0].user);
    expect(user).toContain("Gerðu þetta stærra");
    expect(user).toContain("Líklegast skilgreint í: src/components/Hero.tsx");
    expect(user).not.toContain("[[VALINN HLUTI]]");
  });

  it("runtime og CodeFrame tala amplify:inspect / amplify:select", () => {
    const vendor = readFileSync(join(process.cwd(), "client/src/runtime/vendor.tsx"), "utf8");
    const inspect = readFileSync(join(process.cwd(), "client/src/runtime/inspect.ts"), "utf8");
    const frame = readFileSync(join(process.cwd(), "client/src/components/code/CodeFrame.tsx"), "utf8");
    expect(vendor).toContain('"amplify:inspect"');
    expect(inspect).toContain('"amplify:select"');
    expect(frame).toContain("normalizeSelection(message.selection)");
  });
});
