/**
 * Design floor lint for website / web-app builds (not games) with an automatic repair loop.
 *
 * Idea and gate list come from the Hallmark experiment (github.com/Nutlope/hallmark, MIT): on 8 real
 * Amplify builds its render-tier sloplint found focus rings below 3:1 (6/8 sites), text below 4.5:1
 * (4/8), horizontal scroll at 320 px (3/8) and 10 px text (7/8). This module re-implements just those
 * measurable gates on our own Chromium/CDP client (no puppeteer, no taste rules) and feeds the
 * findings back into one automatic edit round, keeping whichever attempt has fewer FAILs.
 */
import { randomBytes } from "node:crypto";
import { buildCodeFrameDocument } from "../../shared/codeFrame";
import { findChrome, launchBrowser, openPage, type Page } from "../gameQa/chrome";
import { DESIGN_PAGE_SCRIPT } from "./pageScript";

export type DesignFinding = {
  gate: "34" | "40" | "75" | "26a" | "49a";
  severity: "fail" | "reflex";
  where: string;
  evidence: string;
};
export type DesignLintResult = {
  ran: boolean;
  skipped?: string;
  findings: DesignFinding[];
  fails: number;
  reflex: number;
  durationMs: number;
};

type PageData = {
  vw: number;
  scrollW: number;
  scrollable: boolean;
  overflow: Array<{ sel: string; right: number }>;
  small: Array<{ sel: string; fs: number; text: string; len: number }>;
  contrast: Array<{ sel: string; text: string; ratio: number; need: number; fg: string; bg: string }>;
  focus: Array<{ sel: string; ratio: number; kind: string; width: number; ring: string; bg: string }>;
  wrap: Array<{ sel: string; text: string; lines: number }>;
};

export const DESIGN_VIEWPORTS = [
  { width: 320, height: 640, name: "320px" },
  { width: 768, height: 900, name: "768px" },
  { width: 1440, height: 900, name: "1440px" },
] as const;

export function designLintEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.DESIGN_LINT !== "off";
}

/** Pure: turns the per-viewport page measurements into deduplicated findings. */
export function analyzeDesign(byViewport: Array<{ name: string; data: PageData }>): DesignFinding[] {
  const out: DesignFinding[] = [];
  const seen = new Set<string>();
  const add = (finding: DesignFinding) => {
    const key = `${finding.gate}|${finding.where}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(finding);
  };
  for (const { name, data } of byViewport) {
    if (data.scrollW > data.vw + 1) {
      const offenders = data.overflow.map(o => `${o.sel} (right edge ${o.right}px)`).join(", ");
      add({
        gate: "34",
        severity: data.scrollable ? "fail" : "reflex",
        where: `[${name}] page`,
        evidence: `${data.scrollable ? "horizontal scroll" : "content clipped by overflow-x:hidden"}: content is ${data.scrollW}px wide in a ${data.vw}px viewport${offenders ? `; widest: ${offenders}` : ""}`,
      });
    }
    for (const item of data.small) {
      const prose = item.len >= 40;
      if (item.fs < 11 || (prose && item.fs < 12)) {
        add({ gate: "75", severity: item.fs < 11 ? "fail" : "reflex", where: `${item.sel} "${item.text}"`, evidence: `[${name}] text at ${item.fs}px (minimum 12px for running text, 11px for labels; 16px for body)` });
      }
    }
    for (const item of data.contrast) {
      add({ gate: "40", severity: "fail", where: `${item.sel} "${item.text}"`, evidence: `[${name}] contrast ${item.ratio}:1 (needs ${item.need}:1): text ${item.fg} on ${item.bg}` });
    }
    for (const item of data.focus) {
      add({
        gate: "26a",
        severity: "fail",
        where: item.sel,
        evidence: item.kind === "none"
          ? `[${name}] no visible keyboard focus indicator (no outline, ring or colour change on :focus-visible)`
          : `[${name}] focus ${item.kind} ${item.ring} is ${item.ratio}:1 against ${item.bg} (needs 3:1)`,
      });
    }
    // A wrapped label at phone width is normal for long copy; at 768 px and up it is a layout defect.
    if (name !== "320px") {
      for (const item of data.wrap) add({ gate: "49a", severity: "fail", where: `${item.sel} "${item.text}"`, evidence: `[${name}] control label wraps onto ${item.lines} lines` });
    }
  }
  return out;
}

export function summarizeDesign(findings: DesignFinding[], durationMs = 0): DesignLintResult {
  return {
    ran: true,
    findings,
    fails: findings.filter(f => f.severity === "fail").length,
    reflex: findings.filter(f => f.severity === "reflex").length,
    durationMs,
  };
}

function skippedResult(reason: string): DesignLintResult {
  return { ran: false, skipped: reason, findings: [], fails: 0, reflex: 0, durationMs: 0 };
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

async function loadDocument(page: Page, url: string, html: string) {
  await page.send("Fetch.enable", { patterns: [{ urlPattern: url, requestStage: "Request" }] });
  page.on("Fetch.requestPaused", params => {
    void page.send("Fetch.fulfillRequest", {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/html; charset=utf-8" }, { name: "Cache-Control", value: "no-store" }],
      body: Buffer.from(html, "utf8").toString("base64"),
    }).catch(() => undefined);
  });
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  const loaded = new Promise<void>(resolve => {
    const off = page.on("Page.loadEventFired", () => {
      off();
      resolve();
    });
  });
  await page.send("Page.navigate", { url });
  await Promise.race([loaded, sleep(15_000)]);
}

async function measure(page: Page): Promise<PageData | null> {
  try {
    const result = await page.send<{ result?: { value?: string }; exceptionDetails?: unknown }>("Runtime.evaluate", { expression: DESIGN_PAGE_SCRIPT, returnByValue: true }, 20_000);
    if (result.exceptionDetails || typeof result.result?.value !== "string") return null;
    return JSON.parse(result.result.value) as PageData;
  } catch {
    return null;
  }
}

export type DesignLintInput = { bundle: string; css: string; title?: string; origin: string; chrome?: string | null };

/** Opens the compiled build at 320 / 768 / 1440 px and measures it. Never throws: failures become `skipped`. */
export function lintDesign(input: DesignLintInput): Promise<DesignLintResult> {
  const chrome = input.chrome === undefined ? findChrome() : input.chrome;
  if (!chrome) return Promise.resolve(skippedResult("no-browser"));
  return serial(async () => {
    const started = Date.now();
    let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
    try {
      browser = await launchBrowser(chrome);
      const page = await openPage(browser.cdp);
      const html = buildCodeFrameDocument({ bundle: input.bundle, css: input.css, origin: input.origin, title: input.title ?? "Site" });
      const url = `${input.origin}/__amplify_qa__/${randomBytes(12).toString("hex")}`;
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await loadDocument(page, url, html);
      await sleep(2_500);
      // :focus-visible only matches script focus after keyboard use, so press Tab once like a keyboard user.
      for (const type of ["keyDown", "keyUp"] as const) await page.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 }).catch(() => undefined);
      const byViewport: Array<{ name: string; data: PageData }> = [];
      for (const viewport of DESIGN_VIEWPORTS) {
        await page.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
        await sleep(700);
        const data = await measure(page);
        if (data) byViewport.push({ name: viewport.name, data });
      }
      if (!byViewport.length) return skippedResult("measure-failed");
      return summarizeDesign(analyzeDesign(byViewport), Date.now() - started);
    } catch (error) {
      return skippedResult(`error: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`);
    } finally {
      browser?.close();
    }
  });
}

/** Is attempt B better than attempt A? Fewer FAILs first, then fewer REFLEX findings. */
export function designBetter(b: DesignLintResult, a: DesignLintResult) {
  if (b.fails !== a.fails) return b.fails < a.fails;
  return b.reflex < a.reflex;
}

export function needsDesignRepair(result: DesignLintResult) {
  return result.ran && result.fails > 0;
}

const FIX_RECIPES: Record<DesignFinding["gate"], string> = {
  "26a": "Fókus: hringurinn teiknast UTAN við hnappinn, yfir bakgrunni foreldrisins, ekki yfir hnappnum sjálfum. Veldu lit á móti bakgrunni síðunnar þar sem þátturinn stendur: á ljósri síðu dökkur litur (t.d. textalitur síðunnar), á dökkri síðu ljós litur; aldrei sami litur og bakgrunnur síðunnar. Settu eina sameiginlega reglu í CSS: `:focus-visible { outline: 2px solid <litur>; outline-offset: 2px }`. Fjarlægðu `outline-none`/`focus:outline-none` nema `focus-visible:ring-2` með sýnilegum lit komi í staðinn, og láttu `focus-visible:outline-*`/`ring-*` klasa á einstökum hnöppum ekki yfirskrifa regluna með röngum lit.",
  "40": "Litamunur: ljósaðu eða dekktu textalitinn (eða bakgrunninn) þar til hlutfallið nær lágmarkinu. Ekki nota `opacity` eða grá-á-grátt fyrir texta; texti yfir mynd þarf dökka yfirlagningu.",
  "34": "Lárétt skrun: finndu þáttinn sem fer yfir breidd skjásins og gefðu honum `max-w-full`, `min-w-0` og `break-words`; grid/flex-börn þurfa `min-w-0`; fastar breiddir í px verða `w-full max-w-[...]`; breiðar töflur fara í `overflow-x-auto` umbúðir.",
  "75": "Textastærð: keyrandi texti í minnst 16px (`text-base`), aukatexti í minnst 14px (`text-sm`), merkimiðar aldrei undir 12px (`text-xs`). Ekkert `text-[10px]` eða `text-[11px]`.",
  "49a": "Hnappatexti: styttu textann, minnkaðu láréttan padding eða notaðu `whitespace-nowrap` með `min-w-fit`; röð hnappa fær `flex-wrap gap-3` svo heill hnappur færist í næstu línu í stað þess að textinn brotni.",
};

/** Icelandic edit request for generateAppEdit (site builds are Icelandic; the copy language stays as it is). */
export function designRepairRequest(result: DesignLintResult): string {
  const fails = result.findings.filter(f => f.severity === "fail");
  const gates = Array.from(new Set(fails.map(f => f.gate)));
  const lines = [
    "Sjálfvirk hönnunarskoðun (mæld í raunverulegum vafra á 320, 768 og 1440 px) fann galla sem raunverulegur notandi lendir í. Lagaðu ÖLL atriðin hér að neðan án þess að breyta útliti, efni, litapallettu, uppsetningu eða virkni að öðru leyti:",
    ...fails.slice(0, 14).map((f, i) => `${i + 1}. [${f.gate}] ${f.where} — ${f.evidence}`),
    "",
    "Aðferðir:",
    ...gates.map(g => `- ${FIX_RECIPES[g]}`),
    "Notaðu sameiginlegar CSS-reglur eða litla tilbreytingu á núverandi klösum frekar en að endurskrifa heilar skrár.",
  ];
  return lines.join("\n");
}

/**
 * Lint → one automatic edit → lint again, up to `maxRounds`. The better attempt wins; an edit that
 * throws or makes things worse ends the loop and keeps the previous result.
 */
export async function improveDesign<R extends { bundle: string; css: string }>(input: {
  result: R;
  first: DesignLintResult;
  edit: (request: string, current: R) => Promise<R | null>;
  lint: (candidate: R) => Promise<DesignLintResult>;
  onStage?: (stage: "fixing" | "linting") => Promise<void> | void;
  log?: (message: string) => void;
  maxRounds?: number;
}): Promise<{ result: R; lint: DesignLintResult; rounds: number; improved: boolean }> {
  let best = { result: input.result, lint: input.first };
  let improved = false;
  let rounds = 0;
  for (let round = 0; round < (input.maxRounds ?? 2); round++) {
    if (!needsDesignRepair(best.lint)) break;
    rounds += 1;
    input.log?.(`design round ${rounds}: ${best.lint.fails} FAIL, ${best.lint.reflex} REFLEX`);
    for (const line of best.lint.findings.filter(f => f.severity === "fail").slice(0, 4)) input.log?.(`design FAIL [${line.gate}] ${line.where}: ${line.evidence.slice(0, 160)}`);
    await input.onStage?.("fixing");
    const edited = await input.edit(designRepairRequest(best.lint), best.result).catch(error => {
      input.log?.(`design edit failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (!edited) break;
    await input.onStage?.("linting");
    const next = await input.lint(edited);
    input.log?.(`design round ${rounds}: ${next.ran ? `${next.fails} FAIL, ${next.reflex} REFLEX` : `skipped (${next.skipped})`}`);
    if (!next.ran) break;
    if (designBetter(next, best.lint)) {
      best = { result: edited, lint: next };
      improved = true;
    } else {
      break; // a repair that did not help will not help twice
    }
  }
  return { ...best, rounds, improved };
}
