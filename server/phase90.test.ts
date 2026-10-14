/**
 * Phase 90 — more 2D genres in "@amplify/game/2d": top-down pathfinding, shmup bullets and
 * patterns, puzzle grids/matching, tweens/timelines, 3D elements (mode-7, three layer) and the
 * genre guidance for the 2D look.
 */
import { describe, expect, it } from "vitest";
import {
  bulletPatterns, collapseGrid, createBulletPool, createFlowField, createGrid, createTilemap, createTimeline,
  createTweens, ease, findMatches, findPath, sortByY,
} from "../client/src/runtime/twod";
import { detectGenre, genreGuidance, GAME_GENRES } from "../shared/gameGenres";
import { gameRuntimeAddendum, GAME_RULES_2D } from "../shared/games";
import { buildCreatePrompt } from "./codegen/prompt";
import { compileProject } from "./codegen/compile";

const MAZE = createTilemap({
  tileSize: 10,
  rows: [
    "#######",
    "#.....#",
    "#.###.#",
    "#.#...#",
    "#.#.###",
    "#...#.#",
    "#######",
  ],
});

describe("Phase 90 — top-down navigation", () => {
  it("findPath walks around walls without cutting corners", () => {
    const path = findPath(MAZE, { x: 15, y: 15 }, { x: 35, y: 35 });
    expect(path.length).toBeGreaterThan(0);
    expect(path.at(-1)).toEqual({ x: 35, y: 35 });
    for (const p of path) expect(MAZE.isSolid(Math.floor(p.x / 10), Math.floor(p.y / 10))).toBe(false);
    const diag = findPath(MAZE, { x: 15, y: 15 }, { x: 35, y: 35 }, { diagonal: true });
    expect(diag.length).toBeLessThanOrEqual(path.length);
  });
  it("findPath returns [] for walls and unreachable cells", () => {
    expect(findPath(MAZE, { x: 15, y: 15 }, { x: 25, y: 25 })).toEqual([]);   // wall
    expect(findPath(MAZE, { x: 15, y: 15 }, { x: 55, y: 55 })).toEqual([]);   // sealed pocket
  });
  it("flow field points every reachable cell toward the target", () => {
    const field = createFlowField(MAZE);
    field.update(35, 35);
    expect(field.distance(35, 35)).toBe(0);
    expect(field.distance(55, 55)).toBe(Infinity);
    // walk from the far corner following dir() — must arrive
    let x = 15, y = 55, steps = 0;
    while (field.distance(x, y) > 0 && steps++ < 40) {
      const d = field.dir(x, y);
      x += Math.round(d.x) * 10; y += Math.round(d.y) * 10;
      expect(MAZE.isSolid(Math.floor(x / 10), Math.floor(y / 10))).toBe(false);
    }
    expect(field.distance(x, y)).toBe(0);
    expect(field.dir(35, 35)).toEqual({ x: 0, y: 0 });
  });
  it("sortByY orders by foot position", () => {
    expect(sortByY([{ y: 3 }, { y: 1 }, { y: 2 }]).map(i => i.y)).toEqual([1, 2, 3]);
  });
});

describe("Phase 90 — shmup bullets", () => {
  it("pools bullets, moves them, culls off-screen and collides by owner", () => {
    const pool = createBulletPool(4);
    pool.spawn({ x: 0, y: 0, vx: 100, vy: 0, owner: "player" });
    pool.spawn({ x: 50, y: 0, vx: 0, vy: 0, owner: "enemy" });
    pool.spawn({ x: 0, y: 0, vx: -10000, vy: 0, owner: "enemy" });
    expect(pool.count).toBe(3);
    pool.update(0.1, { left: -10, top: -10, right: 200, bottom: 200 });
    expect(pool.count).toBe(2);   // the fast one left the bounds
    let damage = 0;
    expect(pool.hit(10, 0, 2, "player", b => (damage += b.damage))).toBe(1);
    expect(damage).toBe(1);
    expect(pool.hit(50, 0, 2, "player")).toBe(0);   // wrong owner
    expect(pool.hit(50, 0, 2, "enemy")).toBe(1);
    expect(pool.count).toBe(0);
  });
  it("never allocates past max and reuses dead slots", () => {
    const pool = createBulletPool(2);
    expect(pool.spawn({ x: 0, y: 0 })).not.toBeNull();
    expect(pool.spawn({ x: 0, y: 0 })).not.toBeNull();
    expect(pool.spawn({ x: 0, y: 0 })).toBeNull();
    pool.clear();
    expect(pool.count).toBe(0);
    pool.fire(0, 0, bulletPatterns.ring(2, 50));
    expect(pool.count).toBe(2);
  });
  it("turning bullets keep their speed", () => {
    const pool = createBulletPool(1);
    const b = pool.spawn({ x: 0, y: 0, vx: 100, vy: 0, turn: 2 })!;
    pool.update(0.5);
    expect(Math.hypot(b.vx, b.vy)).toBeCloseTo(100, 3);
    expect(b.vy).toBeGreaterThan(0);
  });
  it("patterns produce the right counts and speeds", () => {
    expect(bulletPatterns.ring(12, 100)).toHaveLength(12);
    for (const v of bulletPatterns.spread(Math.PI / 2, 5, 1, 80)) expect(Math.hypot(v.x, v.y)).toBeCloseTo(80);
    const [aim] = bulletPatterns.aimed({ x: 0, y: 0 }, { x: 0, y: 10 }, 50);
    expect(aim.x).toBeCloseTo(0); expect(aim.y).toBeCloseTo(50);
    expect(bulletPatterns.spiral(1, 3, 10)[0]).not.toEqual(bulletPatterns.spiral(0, 3, 10)[0]);
  });
});

describe("Phase 90 — puzzle grid", () => {
  it("finds horizontal and vertical runs, ignores empties", () => {
    const rows = ["AAAB", "CDBB", "CDEB", "CDEF"];
    const grid = createGrid<string | null>(4, 4, (c, r) => rows[r][c]);
    const m = findMatches(grid);
    expect(m.runs).toHaveLength(4);   // AAA, C col, D col, B col
    expect(m.cells).toHaveLength(12);
    grid.set(0, 0, null); grid.set(1, 0, null); grid.set(2, 0, null);
    expect(findMatches(grid).runs.some(run => run.some(p => p.r === 0 && p.c < 3))).toBe(false);
  });
  it("collapses columns and reports the holes to refill", () => {
    const grid = createGrid<string | null>(2, 3, null);
    grid.set(0, 0, "A"); grid.set(1, 1, "B");
    const { moves, holes } = collapseGrid(grid);
    expect(grid.get(0, 2)).toBe("A");
    expect(grid.get(1, 2)).toBe("B");
    expect(moves).toEqual([{ c: 0, from: 0, to: 2 }, { c: 1, from: 1, to: 2 }]);
    expect(holes).toHaveLength(4);
  });
  it("swap, neighbors and clone", () => {
    const grid = createGrid(3, 3, (c, r) => r * 3 + c);
    grid.swap({ c: 0, r: 0 }, { c: 2, r: 2 });
    expect(grid.get(0, 0)).toBe(8);
    expect(grid.neighbors(0, 0)).toHaveLength(2);
    expect(grid.neighbors(1, 1, true)).toHaveLength(8);
    const copy = grid.clone(); copy.set(0, 0, 99);
    expect(grid.get(0, 0)).toBe(8);
  });
});

describe("Phase 90 — tweens and timelines", () => {
  it("tweens a property with easing and fires onDone once", () => {
    const tweens = createTweens();
    const gem = { y: 0 };
    let done = 0;
    tweens.to(gem, "y", 100, 1, { ease: ease.linear, onDone: () => done++ });
    tweens.update(0.5);
    expect(gem.y).toBeCloseTo(50);
    expect(tweens.busy).toBe(true);
    tweens.update(1);
    expect(gem.y).toBe(100);
    expect(done).toBe(1);
    expect(tweens.busy).toBe(false);
  });
  it("easings start at 0 and end at 1", () => {
    for (const fn of Object.values(ease)) { expect(fn(0)).toBeCloseTo(0, 5); expect(fn(1)).toBeCloseTo(1, 5); }
  });
  it("timeline runs steps in order and loops", () => {
    const log: string[] = [];
    const t = createTimeline([{ at: 2, run: () => log.push("b") }, { at: 1, run: () => log.push("a") }], { loop: 3 });
    t.update(1.5); t.update(1);
    expect(log).toEqual(["a", "b"]);
    t.update(1); t.update(0.6);
    expect(log).toEqual(["a", "b", "a"]);
  });
});

describe("Phase 90 — 2D genre guidance", () => {
  it("detects top-down and keeps the old genres", () => {
    expect(detectGenre("A top-down roguelite dungeon crawler")?.id).toBe("topdown");
    expect(detectGenre("Vampire Survivors style horde game")?.id).toBe("topdown");
    expect(detectGenre("pallaleikur eins og Mario")?.id).toBe("platformer");
  });
  it("every genre has 2D guidance that names the new runtime helpers", () => {
    for (const genre of GAME_GENRES) expect(genre.guidance2d, genre.id).toBeTruthy();
    expect(genreGuidance("vertical space shooter", "2d")).toContain("createBulletPool");
    expect(genreGuidance("match-3 puzzle with runes", "2d")).toContain("findMatches");
    expect(genreGuidance("kart racing", "2d")).toContain("drawMode7");
    expect(genreGuidance("kart racing", "3d")).not.toContain("drawMode7");
    expect(genreGuidance("space shooter", "2d")).not.toContain("PerspectiveCamera");
  });
  it("the 2D system prompt documents the genre tools and uses 2D guidance", () => {
    const addendum = gameRuntimeAddendum("2d");
    for (const api of ["createFlowField(", "findPath(", "createBulletPool(", "bulletPatterns.ring(", "createStarfield(", "createGrid(", "fitGrid(", "findMatches(", "collapseGrid(", "createTweens(", "createTimeline(", "drawMode7(", "createThreeLayer(", "sortByY("]) {
      expect(addendum, api).toContain(api);
    }
    expect(GAME_RULES_2D).toContain("top-down");
    const prompt = buildCreatePrompt({
      prompt: "A vertical space shooter with boss waves",
      suggestion: "Shmup",
      name: "Star Runes",
      theme: { primary: "#C9A24B", background: "#0b0f12", surface: "#141a1c", text: "#e8e1d1", muted: "#9aa3a0", radius: 8, fontDisplay: "Inter", fontBody: "Inter" } as never,
      entities: [],
      assets: [],
      game: true,
      gameArt: { dimension: "2d", style2d: "painted", characters: ["a ship"], zones: [{ name: "Void", preset: "night" }] },
    } as any);
    expect(prompt).toContain("2D SHMUP");
    expect(prompt).not.toContain("PerspectiveCamera; skipið");
  });
});

describe("Phase 90 — compiles a game using the genre helpers", () => {
  it("bundles shmup + puzzle + mode-7 + three layer imports", async () => {
    const app = `import { useEffect, useRef } from "react";
import * as THREE from "three";
import { createStage2D, createBulletPool, bulletPatterns, createStarfield, createGrid, fitGrid, findMatches, collapseGrid, createTweens, ease, createTimeline, drawMode7, createThreeLayer, createFlowField, createTilemap, sortByY } from "@amplify/game/2d";
import { useGameLoop } from "@amplify/game";
export default function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  const s = useRef<any>(null);
  useEffect(() => {
    const stage = createStage2D({ canvas: ref.current!, height: 360 });
    const map = createTilemap({ tileSize: 16, rows: ["####", "#..#", "####"] });
    const layer = createThreeLayer(THREE, { width: 128, height: 128 });
    layer.scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: "#c9a24b" })));
    s.current = { stage, bullets: createBulletPool(), stars: createStarfield(stage), grid: createGrid(6, 6, () => "A"), tweens: createTweens(), field: createFlowField(map), layer,
      script: createTimeline([{ at: 1, run: () => s.current.bullets.fire(0, 0, bulletPatterns.ring(12, 100)) }]) };
    return () => { layer.dispose(); stage.dispose(); };
  }, []);
  useGameLoop(dt => {
    const g = s.current; if (!g) return;
    g.script.update(dt); g.bullets.update(dt, g.stage.view()); g.stars.update(dt); g.tweens.update(dt);
    const m = findMatches(g.grid); if (m.cells.length) collapseGrid(g.grid);
    g.stage.begin(); g.stars.draw();
    drawMode7(g.stage, null, { x: 0, y: 0, angle: 0 }, { fog: "#0d1b24" });
    const layout = fitGrid(g.stage, 6, 6);
    g.stage.world((ctx: CanvasRenderingContext2D) => { g.bullets.draw(ctx); g.layer.render(); g.layer.draw(ctx, layout.ox, layout.oy); });
    sortByY([{ y: ease.outBack(0.5) }]);
    g.stage.end();
  }, true);
  return <canvas ref={ref} data-label="SHMUP RUNES" style={{ position: "fixed", inset: 0, width: "100%", height: "100%" }} />;
}
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    if (!result.ok) throw new Error(JSON.stringify(result).slice(0, 1500));
    expect(result.bundle).toContain("SHMUP RUNES");
  }, 90_000);
});
