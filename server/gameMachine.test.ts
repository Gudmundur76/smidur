import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GAME_LEADERBOARD_ENTITY } from "../shared/games";
import { detectGenre, GAME_GENRES } from "../shared/gameGenres";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { planDesign, injectDesignPlan } from "./design";
import { compileProject } from "./codegen/compile";
import { buildCreatePrompt, buildEditPrompt } from "./codegen/prompt";
import { enforcePublicReadRateLimit, PublicReadRateLimitError, visitorKey } from "./publicSubmit";
import { buildExportDocument } from "./exportStatic";

const THEME = { name: "x", background: "#000000", surface: "#000000", text: "#ffffff", muted: "#cccccc", accent: "#ffffff", displayFont: "serif" } as const;
const LEADERBOARD_ENTITY = { id: "leikstig", label: "Stigatafla", fields: [{ id: "leikmadur", label: "Leikmaður", type: "text", required: true }, { id: "stig", label: "Stig", type: "number", required: true }] };

describe("leikstig-fyrirlagið í leikjaspec", () => {
  it("leikur án gagnalíkans fær stigatöflu-fyrirlag með leikmaður + stig", () => {
    const spec = injectDesignPlan(planDesign("3D leikur um geimskip", null), "Geimurinn");
    expect(spec.designSystem.game).toBe(true);
    const entity = spec.entities.find(item => item.id === "leikstig");
    expect(entity).toBeDefined();
    expect(entity?.fields.map(field => field.id).sort()).toEqual(["leikmadur", "stig"].sort());
    expect(entity?.fields.find(field => field.id === "stig")?.type).toBe("number");
    expect(GAME_LEADERBOARD_ENTITY.id).toBe("leikstig");
  });

  it("vefir fá ekkert leikstig-fyrirlag", () => {
    const spec = injectDesignPlan(planDesign("Vefsíða fyrir bókhaldsstofu", null), "Bókhald");
    expect(spec.entities.some(item => item.id === "leikstig")).toBe(false);
  });
});

describe("tegundavélin (gameGenres)", () => {
  it("greinir tegundir úr hugmyndatextanum", () => {
    expect(detectGenre("3D leikur þar sem þú stjórnar geimskipi")?.id).toBe("space");
    expect(detectGenre("endless runner með hoppum")?.id).toBe("runner");
    expect(detectGenre("pallaleikur eins og Mario")?.id).toBe("platformer");
    expect(detectGenre("minnisleikur með spilum")?.id).toBe("puzzle");
    expect(detectGenre("kappakstursleikur með bílum")?.id).toBe("racing");
    expect(detectGenre("turn-vörn gegn bylgjum")?.id).toBe("defense");
  });

  it("skilar null fyrir vefi og óskýra hugmyndir", () => {
    expect(detectGenre("Vefsíða fyrir arkitektastofu")).toBeNull();
    expect(detectGenre("Leikur um ketti")).toBeNull();
    expect(detectGenre(null)).toBeNull();
  });

  it("greinir FPS-hugmyndir og veitir pointer-lock leiðbeiningar", () => {
    const fps = detectGenre("3D FPS skotleikur í gámahöfn");
    expect(fps?.id).toBe("fps");
    expect(fps?.guidance).toContain("pointer lock");
    expect(fps?.guidance).toContain("Raycaster");
    expect(fps?.guidance).toContain("Bylgja");
    expect(detectGenre("first-person shooter with mercenaries")?.id).toBe("fps");
  });

  it("create-prompt fyrir FPS inniheldur tegundareglurnar", () => {
    const prompt = buildCreatePrompt({ prompt: "FPS skotleikur í höfn", suggestion: "x", name: "Höfnin", theme: THEME, entities: [LEADERBOARD_ENTITY], assets: [], game: true });
    expect(prompt).toContain("TEGUND — FPS SKOTLEIKUR");
    expect(prompt).toContain("STIGATAFLA");
  });

  it("Phase 46: FX/gamepad API er skjalfest í addendum og runtime hefur það", () => {
    const games = readFileSync(join(process.cwd(), "shared/games.ts"), "utf8");
    expect(games).toContain("createFX(scene, THREE)");
    expect(games).toContain("fx.burst");
    expect(games).toContain("fx.hitStop");
    expect(games).toContain("getGamepad()");
    expect(games).toContain("createPool(");
    const runtime = readFileSync(join(process.cwd(), "client/src/runtime/game.tsx"), "utf8");
    for (const member of ["export function createFX", "export function createPool", "export function getGamepad", '"shot"', '"shotgun"', '"explosion"', '"reload"', '"heal"']) {
      expect(runtime).toContain(member);
    }
  });

  it("ramminn leyfir pointer lock (FPS músaskoðun)", () => {
    const codeFrame = readFileSync(join(process.cwd(), "shared/codeFrame.ts"), "utf8");
    expect(codeFrame).toContain("allow-pointer-lock");
  });

  it("allar tegundir hafa íslenskar leikjaleiðbeiningar með stýringu og lykkju", () => {
    for (const genre of GAME_GENRES) {
      expect(genre.guidance).toContain(`TEGUND — ${genre.label.toUpperCase()}`);
      expect(genre.guidance.length).toBeGreaterThan(150);
    }
  });
});

describe("leikja-promptar með stigatöflu", () => {
  const base = { suggestion: "Geimskotaleikur", name: "Geimurinn", theme: THEME, assets: [] };

  it("create-prompt: stigatöflureglur, list/submit köll og tegundaleiðbeiningar", () => {
    const prompt = buildCreatePrompt({ ...base, prompt: "3D leikur þar sem þú stjórnar geimskipi", entities: [LEADERBOARD_ENTITY], game: true });
    expect(prompt).toContain("STIGATAFLA");
    expect(prompt).toContain('submit("leikstig"');
    expect(prompt).toContain('list("leikstig")');
    expect(prompt).toContain("TEGUND — GEIMSKOTALEIKUR");
    expect(prompt).not.toContain("notar ekki submit()");
  });

  it("create-prompt án gagnalíkans bannar submit/list enn", () => {
    const prompt = buildCreatePrompt({ ...base, prompt: "3D leikur", entities: [], game: true });
    expect(prompt).toContain("notar ekki submit() eða list()");
    expect(prompt).not.toContain("STIGATAFLA");
  });

  it("edit-prompt heldur stigatöflureglum í leikjaverkefni", () => {
    const files = [{ path: "src/App.tsx", content: "export default function App() { return <main />; }\n" }];
    const edit = buildEditPrompt({ request: "Bættu við erfiðari borðum", originalPrompt: "3D leikur", files, theme: THEME, entities: [LEADERBOARD_ENTITY], game: true });
    expect(edit).toContain("STIGATAFLA");
    expect(edit).toContain('list("leikstig")');
  });

  it("vefur með fyrirlögum er óbreyttur (engin leikjastigatafla)", () => {
    const prompt = buildCreatePrompt({ ...base, prompt: "Bókunarvefur fyrir jógastofu", entities: [{ id: "timi", label: "Tími", fields: [{ id: "nafn", label: "Nafn", type: "text", required: true }] }] });
    expect(prompt).not.toContain("STIGATAFLA");
    expect(prompt).toContain("GAGNALÍKAN (fyrir submit, data og useList)");
  });
});

describe("list() í runtime og export", () => {
  it("vendor sdk býður list() og hlustar á amplify:list-result", () => {
    const vendor = readFileSync(join(process.cwd(), "client/src/runtime/vendor.tsx"), "utf8");
    expect(vendor).toContain("amplify:list");
    expect(vendor).toContain("amplify:list-result");
    expect(vendor).toMatch(/const sdk = \{ Link, navigate, useRoute, submit, list, auth, data,( device,)? useUser, useList, RequireUser(, payments, usePaymentReturn)?(, telegram)? \};/);
    expect(vendor).toContain("__AMPLIFY_EXPORT_LIST_URL__");
    expect(vendor).toContain("__AMPLIFY_EXPORT_SLUG__");
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(36);
  });

  it("CodeFrame milliliður amplify:list til hýsilsíðunnar", () => {
    const frame = readFileSync(join(process.cwd(), "client/src/components/code/CodeFrame.tsx"), "utf8");
    expect(frame).toContain('"amplify:list"');
    expect(frame).toContain("amplify:list-result");
    expect(frame).toContain("onList");
  });

  it("leikur með submit + list þýðist gegn sdk-globalinu", async () => {
    const result = await compileProject([
      {
        path: "src/App.tsx",
        content: [
          'import { useEffect, useState } from "react";',
          'import { submit, list } from "@amplify/sdk";',
          "type Entry = { data: { leikmadur?: unknown; stig?: unknown } };",
          "export default function App() {",
          "  const [top, setTop] = useState<Entry[]>([]);",
          "  useEffect(() => {",
          '    list("leikstig").then(r => { if (r.ok && r.entries) setTop(r.entries as Entry[]); });',
          "  }, []);",
          "  const save = async () => {",
          '    await submit("leikstig", { leikmadur: "Sigga", stig: 1200 });',
          "  };",
          "  return <main><h1>Stigatafla</h1><ol>{top.map((e, i) => <li key={i}>{String(e.data.leikmadur)} {Number(e.data.stig)}</li>)}</ol><button onClick={save}>Vista stig</button></main>;",
          "}",
          "",
        ].join("\n"),
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle).not.toMatch(/from\s*["']@amplify\/sdk["']/);
  });

  it("útflutningsskjal fær slug og list-url þegar verkefnið er útgefið", () => {
    const html = buildExportDocument({ title: "Leikur", bundle: "console.log(1)", css: "", submitBase: "https://amplify.is", publicSlug: "geimurinn-a1b2", images: new Map() });
    expect(html).toContain('__AMPLIFY_EXPORT_SLUG__ = "geimurinn-a1b2"');
    expect(html).toContain('__AMPLIFY_EXPORT_LIST_URL__ = "https://amplify.is/api/public/entries?slug=geimurinn-a1b2"');
    const unpublished = buildExportDocument({ title: "Leikur", bundle: "x", css: "", submitBase: "https://amplify.is", publicSlug: null, images: new Map() });
    expect(unpublished).toContain("__AMPLIFY_EXPORT_LIST_URL__ = null");
  });
});

describe("opinber les-hráðatakmarkanir", () => {
  it("leyfir 30 leitir per heimamaður per glugga, hafnar 31.", () => {
    const now = 1_000_000;
    for (let i = 0; i < 30; i += 1) enforcePublicReadRateLimit("1.2.3.4", "test-app-x1", now + i);
    expect(() => enforcePublicReadRateLimit("1.2.3.4", "test-app-x1", now + 31)).toThrow(PublicReadRateLimitError);
    // annar heimamaður er óháður
    expect(() => enforcePublicReadRateLimit("5.6.7.8", "test-app-x1", now + 32)).not.toThrow();
  });

  it("visitorKey notar IP-töluna frá proxy-þjóninum, ekki þá sem sendandinn skrifar sjálfur", () => {
    expect(visitorKey({ headers: { "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "9.9.9.9, 203.0.113.9" } })).toBe("203.0.113.9");
    expect(visitorKey({ headers: { "x-forwarded-for": "9.9.9.9, 203.0.113.9" } })).toBe("203.0.113.9");
    expect(visitorKey({ headers: {}, socket: { remoteAddress: "1.1.1.1" } })).toBe("1.1.1.1");
  });
});
