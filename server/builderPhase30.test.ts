import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { briefFromSuggestion, changedFiles, createProgressReporter, emptyProgress, extractDraftProgress, sanitizeProgress, type BuildProgress } from "./codegen/progress";
import { enforceManualSaveRateLimit, ManualSaveRateLimitError, resetManualSaveRateLimitForTests, saveManualCode, validateManualFiles, type ManualSaveDeps } from "./codegen/manualSave";

const APP = { path: "src/App.tsx", content: "export default function App() {\n  return <main>Halló</main>;\n}\n" };

describe("extractDraftProgress (streamed reply)", () => {
  it("reads a partial plan and marks the open file as writing", () => {
    const text = '<plan>Ég bý til forsíðu og verðskrá</plan>\n<file path="src/App.tsx">export default function App() {}</file>\n<file path="src/components/Verd.tsx">export const x';
    const progress = extractDraftProgress(text);
    expect(progress.plan).toBe("Ég bý til forsíðu og verðskrá");
    expect(progress.files).toEqual([
      { path: "src/App.tsx", state: "done", bytes: Buffer.byteLength("export default function App() {}") },
      { path: "src/components/Verd.tsx", state: "writing", bytes: Buffer.byteLength("export const x") },
    ]);
  });

  it("shows an unterminated plan while it streams", () => {
    expect(extractDraftProgress("<plan>Skipulag í vinnslu").plan).toBe("Skipulag í vinnslu");
    expect(extractDraftProgress("ekkert ennþá")).toEqual({ plan: "", files: [] });
  });

  it("ignores unsafe paths and reports deletions", () => {
    const text = '<file path="../etc/passwd">x</file><file path="src/ok.ts">y</file><delete path="src/old.tsx" /><delete path="/abs.ts"/>';
    const progress = extractDraftProgress(text);
    expect(progress.files.map(file => [file.path, file.state])).toEqual([["src/ok.ts", "done"], ["src/old.tsx", "deleted"]]);
  });
});

describe("sanitizeProgress", () => {
  it("drops invalid values before they reach the browser", () => {
    const progress = sanitizeProgress({
      phase: "hacking",
      plan: 42,
      files: [{ path: "src/App.tsx", state: "done", bytes: "12" }, { path: "<script>", state: "done", bytes: 1 }, { path: "src/x.ts", state: "evil", bytes: 1 }],
      fixFiles: "nope",
      attempt: -3,
    });
    expect(progress).toEqual({ phase: "writing", plan: "", files: [{ path: "src/App.tsx", state: "done", bytes: 12 }], fixFiles: [], brief: undefined, attempt: 1 });
    expect(sanitizeProgress(null)).toBeNull();
    expect(sanitizeProgress("text")).toBeNull();
  });

  it("caps long plans", () => {
    const progress = sanitizeProgress({ ...emptyProgress("planning"), plan: "a".repeat(5_000), brief: "b".repeat(5_000) });
    expect(progress?.phase).toBe("planning");
    expect(progress?.plan.length).toBeLessThanOrEqual(600);
    expect(progress?.brief?.length).toBeLessThanOrEqual(420);
  });
});

describe("createProgressReporter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("throttles writes and always delivers the latest state", async () => {
    const writes: BuildProgress[] = [];
    const reporter = createProgressReporter(async progress => { writes.push(progress); }, 1_000);
    const at = (plan: string) => ({ ...emptyProgress("writing"), plan });
    reporter.update(at("1"));
    await vi.advanceTimersByTimeAsync(0);
    reporter.update(at("2"));
    reporter.update(at("3"));
    await vi.advanceTimersByTimeAsync(200);
    expect(writes.map(write => write.plan)).toEqual(["1"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(writes.map(write => write.plan)).toEqual(["1", "3"]);
    reporter.update(at("4"));
    await reporter.flush();
    expect(writes.map(write => write.plan)).toEqual(["1", "3", "4"]);
    reporter.dispose();
  });

  it("keeps going when a write fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let calls = 0;
    const reporter = createProgressReporter(async () => { calls += 1; if (calls === 1) throw new Error("db down"); }, 10);
    reporter.update(emptyProgress());
    await vi.advanceTimersByTimeAsync(0);
    reporter.update(emptyProgress("compiling"));
    await vi.advanceTimersByTimeAsync(20);
    await reporter.flush();
    expect(calls).toBe(2);
    warn.mockRestore();
  });
});

describe("changedFiles", () => {
  it("lists added, changed and deleted files only", () => {
    const base = [APP, { path: "src/a.ts", content: "a" }, { path: "src/gone.ts", content: "x" }];
    const result = [APP, { path: "src/a.ts", content: "a2" }, { path: "src/new.ts", content: "ný" }];
    expect(changedFiles(base, result)).toEqual([
      { path: "src/a.ts", state: "done", bytes: 2 },
      { path: "src/new.ts", state: "done", bytes: Buffer.byteLength("ný") },
      { path: "src/gone.ts", state: "deleted", bytes: 0 },
    ]);
  });
});

function makeDeps(overrides: Partial<ManualSaveDeps> = {}) {
  const save = vi.fn<ManualSaveDeps["save"]>(async () => ({ version: 4, buildId: 77 }) as Awaited<ReturnType<ManualSaveDeps["save"]>>);
  const compile = vi.fn<ManualSaveDeps["compile"]>(async () => ({ ok: true, bundle: "bundle", css: "", warnings: [] }) as Awaited<ReturnType<ManualSaveDeps["compile"]>>);
  const deps: ManualSaveDeps = {
    getFiles: vi.fn(async () => ({ version: 3, kind: "code", files: [APP] })) as unknown as ManualSaveDeps["getFiles"],
    getSpec: vi.fn(async () => null) as unknown as ManualSaveDeps["getSpec"],
    compile,
    save,
    ...overrides,
  };
  return { deps, save, compile };
}

describe("saveManualCode", () => {
  const input = (files: Array<{ path: string; content: string }>, summary?: string) => ({ projectId: 9, baseVersion: 3, files, summary });

  it("compiles and stores a free manual version with a change summary", async () => {
    const { deps, save, compile } = makeDeps();
    const edited = { path: "src/App.tsx", content: "export default function App() {\r\n  return <main>Nýtt</main>;\r\n}\r\n" };
    const result = await saveManualCode("user-1", input([edited, { path: "src/components/Ny.tsx", content: "export const Ny = 1;\n" }]), deps);
    expect(result).toEqual({ ok: true, version: 4, buildId: 77, changed: 2, warnings: [] });
    expect(compile).toHaveBeenCalledTimes(1);
    const saved = save.mock.calls[0][0];
    expect(saved).toMatchObject({ actorOpenId: "user-1", projectId: 9, baseVersion: 3, bundle: "bundle", summary: "Handvirk breyting á 2 skrám." });
    // CRLF is normalised before compiling and storing.
    expect(saved.files.find(file => file.path === "src/App.tsx")?.content).not.toContain("\r");
    const progress = sanitizeProgress(saved.progress);
    expect(progress?.files.map(file => file.path)).toEqual(["src/App.tsx", "src/components/Ny.tsx"]);
    expect(progress?.plan).toBe("Handvirk breyting á 2 skrám.");
  });

  it("does not save when the code does not compile", async () => {
    const { deps, save } = makeDeps({ compile: vi.fn(async () => ({ ok: false, errors: ["src/App.tsx:2: Unexpected token"] })) as unknown as ManualSaveDeps["compile"] });
    const result = await saveManualCode("user-1", input([{ path: "src/App.tsx", content: "export default function App( {" }]), deps);
    expect(result).toEqual({ ok: false, errors: ["src/App.tsx:2: Unexpected token"] });
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects projects without src/App.tsx, duplicates and unchanged code before compiling", async () => {
    const { deps, save, compile } = makeDeps();
    expect((await saveManualCode("u", input([{ path: "src/Other.tsx", content: "x" }]), deps)).ok).toBe(false);
    expect((await saveManualCode("u", input([APP, APP]), deps)).ok).toBe(false);
    const unchanged = await saveManualCode("u", input([APP]), deps);
    expect(unchanged).toEqual({ ok: false, errors: ["Engar breytingar til að vista."] });
    expect(compile).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses to save on top of a version that is not code", async () => {
    const { deps, save } = makeDeps({ getFiles: vi.fn(async () => ({ version: 3, kind: "spec", files: null })) as unknown as ManualSaveDeps["getFiles"] });
    const result = await saveManualCode("u", input([{ path: "src/App.tsx", content: "export default () => null;" }]), deps);
    expect(result.ok).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("validates file paths and sizes", () => {
    expect(validateManualFiles([APP])).toEqual([]);
    expect(validateManualFiles([APP, { path: "src/big.ts", content: "x".repeat(70_000) }])[0]).toContain("src/big.ts");
  });
});

describe("enforceManualSaveRateLimit", () => {
  beforeEach(() => resetManualSaveRateLimitForTests());

  it("allows 12 saves per minute per user", () => {
    const now = 1_000_000;
    for (let index = 0; index < 12; index += 1) enforceManualSaveRateLimit("u1", now + index);
    expect(() => enforceManualSaveRateLimit("u1", now + 100)).toThrow(ManualSaveRateLimitError);
    expect(() => enforceManualSaveRateLimit("u2", now + 100)).not.toThrow();
    expect(() => enforceManualSaveRateLimit("u1", now + 60_001)).not.toThrow();
  });
});

describe("briefFromSuggestion", () => {
  it("keeps the plan's lines but drops Markdown markers and blank lines", () => {
    const brief = briefFromSuggestion("## HUGMYND\n\nKynningarsíða fyrir **kaffihús**.\n\n- Forsíða\n* Matseðill\n");
    expect(brief).toBe("HUGMYND\nKynningarsíða fyrir kaffihús.\n• Forsíða\nMatseðill");
  });
  it("is capped with an ellipsis", () => {
    const brief = briefFromSuggestion("orð ".repeat(400));
    expect(brief.length).toBeLessThanOrEqual(600);
    expect(brief.endsWith("…")).toBe(true);
  });
});
