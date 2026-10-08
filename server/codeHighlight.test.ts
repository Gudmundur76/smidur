import { describe, expect, it } from "vitest";
import { EDITABLE_CODE_PATH, ENTRY_CODE_FILE, highlightCode } from "../shared/codeHighlight";
import { CODE_PATH } from "./codegen/files";

const rebuild = (lines: ReturnType<typeof highlightCode>) => lines.map(line => line.map(token => token.text).join("")).join("\n");

describe("highlightCode", () => {
  it("keeps the exact source text, line by line", () => {
    const source = [
      'import { useState } from "react";',
      "",
      "export default function App() {",
      "  const [count, setCount] = useState(0); // teljari",
      "  return <button className=\"btn\" onClick={() => setCount(count + 1)}>Smelltu {count}</button>;",
      "}",
      "",
    ].join("\n");
    const lines = highlightCode(source, "src/App.tsx");
    expect(lines).toHaveLength(source.split("\n").length);
    expect(rebuild(lines)).toBe(source);
  });

  it("classifies keywords, strings, comments, numbers, tags and attributes", () => {
    const [line] = highlightCode('const name = "Amplify"; // 42 <div>', "src/a.ts");
    expect(line.find(token => token.text === "const")?.type).toBe("keyword");
    expect(line.find(token => token.text === '"Amplify"')?.type).toBe("string");
    expect(line.find(token => token.text.startsWith("//"))?.type).toBe("comment");
    const jsx = highlightCode('<section id="hero" data-x={1}>', "src/b.tsx")[0];
    expect(jsx.find(token => token.text === "<section")?.type).toBe("tag");
    expect(jsx.find(token => token.text.includes("id"))?.type).toBe("attr");
    expect(jsx.find(token => token.text === "1")?.type).toBe("number");
  });

  it("treats HTML and script-like content as inert text tokens", () => {
    const hostile = 'const s = "<img src=x onerror=alert(1)>";\n<script>alert("x")</script>';
    const lines = highlightCode(hostile, "src/x.tsx");
    expect(rebuild(lines)).toBe(hostile);
    for (const token of lines.flat()) {
      expect(typeof token.text).toBe("string");
      expect(Object.keys(token).sort()).toEqual(["text", "type"]);
    }
    expect(lines[0].find(token => token.text.includes("onerror"))?.type).toBe("string");
  });

  it("splits multi-line comments and template strings across lines without losing text", () => {
    const source = "/* lína 1\nlína 2 */\nconst t = `a\nb`;";
    const lines = highlightCode(source, "src/c.ts");
    expect(lines).toHaveLength(4);
    expect(lines[1][0]).toEqual({ type: "comment", text: "lína 2 */" });
    expect(lines[3][0]).toEqual({ type: "string", text: "b`" });
    expect(rebuild(lines)).toBe(source);
  });

  it("highlights CSS properties, at-rules, colours and units", () => {
    const source = "@media (max-width: 720px) {\n  .hero { color: #c9f66b; padding: 2rem; }\n}";
    const lines = highlightCode(source, "src/styles.css");
    expect(rebuild(lines)).toBe(source);
    const flat = lines.flat();
    expect(flat.find(token => token.text === "@media")?.type).toBe("keyword");
    expect(flat.find(token => token.text === "color")?.type).toBe("property");
    expect(flat.find(token => token.text === "#c9f66b")?.type).toBe("number");
    expect(flat.find(token => token.text === "2rem")?.type).toBe("number");
  });

  it("handles empty input and unterminated strings", () => {
    expect(highlightCode("", "src/App.tsx")).toEqual([[]]);
    const lines = highlightCode('const a = "opinn\nconst b = 1;', "src/App.tsx");
    expect(rebuild(lines)).toBe('const a = "opinn\nconst b = 1;');
  });
});

describe("editor path rule", () => {
  it("matches the server's code path rule exactly", () => {
    expect(EDITABLE_CODE_PATH.source).toBe(CODE_PATH.source);
    expect(ENTRY_CODE_FILE).toBe("src/App.tsx");
  });

  it.each([
    ["src/App.tsx", true],
    ["src/components/Verdskra.tsx", true],
    ["src/a/b/c/d.ts", true],
    ["src/styles.css", true],
    ["src/a/b/c/d/e.tsx", false],
    ["../src/App.tsx", false],
    ["src/../App.tsx", false],
    ["src/App.js", false],
    ["src/my file.tsx", false],
    ["public/index.html", false],
  ])("%s → %s", (path, allowed) => {
    expect(EDITABLE_CODE_PATH.test(path)).toBe(allowed);
  });
});
