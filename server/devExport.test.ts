import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { buildDeveloperExport, BUILD_SCRIPT } from "./devExport";

const files = [
  { path: "src/App.tsx", content: 'import { createStage2D } from "@amplify/game/2d";\nimport "./index.css";\nconst a = "https://amplify.is/manus-storage/visual-kit/hero_1a2b3c4d.webp";\nexport default function App(){ return null; }' },
  { path: "src/index.css", content: "body{margin:0}" },
  { path: "notes/ignored.md", content: "not source" },
];
const png = new Uint8Array([1, 2, 3]);

describe("buildDeveloperExport", () => {
  it("ships src, build script, libs and a playable build with local asset paths", async () => {
    const result = await buildDeveloperExport({
      title: "My Game", bundle: 'x("/manus-storage/visual-kit/hero_1a2b3c4d.webp")', css: "", submitBase: "https://amplify.is", publicSlug: "my-game", lang: "en", files,
      sign: async key => `https://signed.test/${key}`,
      fetchImpl: async () => new Response(png, { headers: { "content-type": "image/webp" } }),
      libs: { "libs/game-2d.js": new Uint8Array([9]) },
    });
    const zip = unzipSync(result.zip);
    const names = Object.keys(zip);
    expect(names).toEqual(expect.arrayContaining([
      "My-Game/src/App.tsx", "My-Game/src/index.css", "My-Game/build.mjs", "My-Game/package.json", "My-Game/README.md",
      "My-Game/index.template.html", "My-Game/libs/game-2d.js", "My-Game/play/index.html", "My-Game/play/assets/hero_1a2b3c4d.webp",
    ].map(n => n.replace("My-Game", names[0].split("/")[0]))));
    const root = names[0].split("/")[0];
    expect(names.some(n => n.includes("ignored.md"))).toBe(false);
    expect(strFromU8(zip[`${root}/src/App.tsx`])).toContain('"assets/hero_1a2b3c4d.webp"');
    expect(strFromU8(zip[`${root}/src/App.tsx`])).not.toContain("amplify.is/manus-storage");
    expect(strFromU8(zip[`${root}/index.template.html`])).toContain("/*__AMPLIFY_BUNDLE__*/");
    expect(strFromU8(zip[`${root}/README.md`])).toContain("npm run build");
    expect(JSON.parse(strFromU8(zip[`${root}/package.json`])).scripts.build).toBe("node build.mjs");
    expect(strFromU8(zip[`${root}/play/index.html`])).not.toContain("/*__AMPLIFY_BUNDLE__*/");
  });
  it("build script keeps the same import allow-list as Amplify's compiler", () => {
    for (const spec of ["react", "react/jsx-runtime", "@amplify/sdk", "@amplify/motion", "@amplify/game", "@amplify/game/2d", "@amplify/game/render", "@amplify/game/assets"]) expect(BUILD_SCRIPT).toContain(`"${spec}"`);
  });
});
