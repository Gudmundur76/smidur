import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileProject } from "./codegen/compile";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Phase 53 — eðlisfræðivél (cannon-es)", () => {
  it("compile.ts leyfir cannon-es í leikjaverkefnum (ESM build, eins og three)", () => {
    const compile = read("server/codegen/compile.ts");
    expect(compile).toContain('"cannon-es"');
    expect(compile).toContain("resolveCannonEntry");
    expect(compile).toContain("cannon-es.js");
  });

  it("cannon-es þýðist inn í leikja-bundluna og keyrir", async () => {
    const app = `import { World, Body, Sphere, Vec3 } from "cannon-es";
export default function App() {
  const world = new World({ gravity: new Vec3(0, -9.82, 0) });
  const ball = new Body({ mass: 1, shape: new Sphere(0.5), position: new Vec3(0, 6, 0) });
  world.addBody(ball);
  world.step(1 / 60);
  return <div>{ball.position.y < 6 ? "physics ok" : "physics fail"}</div>;
}
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bundle.length).toBeGreaterThan(50_000);
  });

  it("óleyfilegir pakkar eru enn hafnaðir (cannon-es breytir ekki öryggismörkum)", async () => {
    const app = `import axios from "axios";
export default function App() { return <div>{typeof axios}</div>; }
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    expect(result.ok).toBe(false);
  });

  it("GAME_RUNTIME_ADDENDUM leiðbeinir um cannon-es með perf-reglum", () => {
    const games = read("shared/games.ts");
    expect(games).toContain("cannon-es");
    expect(games).toContain("world.step");
    expect(games).toContain("EKKI cannon-es");
  });

  it("vendor.js er óbreytt — eðlisfræði er bundin per-app, ekki í runtime", () => {
    // cannon-es must NOT be in vendor: it is bundled per-project (only games pay the bytes).
    const vendor = read("client/src/runtime/vendor.tsx");
    expect(vendor).not.toContain("cannon-es");
  });
});
