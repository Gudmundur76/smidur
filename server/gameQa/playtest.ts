/**
 * Phase 97 — automatic playtest of a generated game, run by the build worker before the user sees it.
 *
 * Desktop pass (1280×720): load → title screenshot → press Start (button click, Enter, Space) →
 * ~14 s of scripted keyboard/mouse play → gameplay screenshot, fps, runtime errors, failed assets.
 * Mobile pass (844×390 touch, 2× CPU throttle): load → tap Start → tap on-screen controls → fps and
 * a phone screenshot. Hard failures are things a player would hit immediately (crash, blank screen,
 * frozen game, unplayable frame rate); everything else is a warning. All findings are English
 * imperative sentences because they are fed straight into a repair prompt.
 */
import { TOUCH_PROBE, analyzeTouchControls, type TouchButtonInfo } from "./touchControls";
import sharp from "sharp";
import { buildCodeFrameDocument } from "../../shared/codeFrame";
import { findChrome, launchBrowser, openPage, type Page } from "./chrome";
import { randomBytes } from "node:crypto";
import { analyzeLayout, LAYOUT_PROBE, type LayoutFindings, type LayoutSnapshot } from "./layout";
import { analyzeGoal, analyzePause, analyzeProgress, analyzeRestart, analyzeTouch, COMPLETE_TEXT, emptyDeep, findGoal, mergeDeep, NEXT_RE, OVER_TEXT, RETRY_RE, type DeepReport, type TouchProbe } from "./deep";
import { analyzePlatformer, PLATFORMER_ARM, PLATFORMER_SNAPSHOT, type PlatformerSample } from "./platformerQa";
import { analyzePointer, demoteMovementFindings, type PointerProbe, type QaMode } from "./deep";
import { analyzeTafl, TAFL_SNAPSHOT, taflCell, type TaflSample, type TaflSnapshot, analyzeRunner, analyzeRunnerTouch, RUNNER_AIRBORNE, RUNNER_ARM, RUNNER_JUMP_BUTTONS, RUNNER_PAUSE_BOT, RUNNER_SNAPSHOT, type RunnerSample, PORTRAIT_FILL_PROBE, portraitFillWarning } from "./runnerQa";
import { analyzeGameplay, type GameplayReport, type MoveProbe, type QaSample } from "./gameplay";
import { NAN_READ, NAN_TRAP, analyzeNanDraws, type NanInfo } from "./canvasNan";

export type PlaytestShot = { label: "title" | "play" | "mobile" | "portrait" | "portrait-folded" | "gap"; jpeg: Buffer };
export type PlaytestReport = {
  ran: boolean;
  skipped?: string;
  ok: boolean;
  hard: string[];
  warnings: string[];
  errors: string[];
  started: boolean;
  /** Phase 101: the phone pass visibly left the title screen after a tap (null = no phone pass). */
  mobileStarted?: boolean | null;
  /** Phase 101: on the 844×390 phone pass the Start button sat outside the visible area. */
  mobileStartOffscreen?: boolean;
  blank: boolean;
  fps: { desktop: number | null; mobile: number | null };
  canvas: { desktop: string | null; mobile: string | null };
  /** Mean absolute luminance change title → gameplay (0–255). */
  changed: number;
  missingAssets: string[];
  durationMs: number;
  shots: PlaytestShot[];
  /** Phase 113: what the gameplay bot saw (telemetry from qaReport + movement probes). */
  gameplay?: GameplayReport;
  /** Phase 121: overlapping / covered / clipped controls found on desktop, landscape phone and portrait phone. */
  layout?: LayoutFindings;
  /** Phase 132: restart / goal / progress / pause / touch probes. */
  deep?: DeepReport;
};

export type PlaytestInput = { bundle: string; css: string; title?: string };
export type PlaytestOptions = {
  /** Origin the in-container browser loads the game from, e.g. http://127.0.0.1:3000 */
  origin: string;
  chrome?: string | null;
  desktopPlayMs?: number;
  mobilePlayMs?: number;
  mobile?: boolean;
  /** Phase 121: extra portrait-phone (390×844) layout pass; default on. */
  portrait?: boolean;
  /** Genre-aware QA: pointer games (tower defense, puzzle...) are driven by clicks, not by moving an avatar. */
  mode?: QaMode;
};

/** Thresholds (headless software rendering is slower than real devices; calibrated on FÚÞARK). */
export const QA_LIMITS = {
  hardDesktopFps: 8,
  hardMobileFps: 10,
  warnDesktopFps: 24,
  warnMobileFps: 12,
  frozenDiff: 2.5,
  blankStdev: 4,
};

const PROBE = `(() => {
  window.__AMPLIFY_SEED__ = 7;
  const qa = (window.__qa = { errors: [], consoleErrors: [], apiMisses: [], frames: [] });
  addEventListener("error", e => { if (e && e.message) qa.errors.push(String(e.message).slice(0, 300)); }, true);
  addEventListener("unhandledrejection", e => {
    const r = e && e.reason; qa.errors.push(("Unhandled promise rejection: " + String((r && (r.stack || r.message)) || r)).slice(0, 300));
  });
  const ce = console.error.bind(console);
  console.error = (...a) => { try { qa.consoleErrors.push(a.map(x => (x && x.message) || String(x)).join(" ").slice(0, 300)); } catch {} ce(...a); };
  const cw = console.warn.bind(console);
  console.warn = (...a) => { try { const line = String(a[0]); if (line.indexOf("[amplify/2d]") === 0 && qa.apiMisses.length < 6) qa.apiMisses.push(line.slice(13, 300)); } catch {} cw(...a); };
  const tick = t => { qa.frames.push(t); if (qa.frames.length > 30000) qa.frames.splice(0, 15000); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})();`;

const START_RE = "^(play|start|begin|new game|new run|continue|enter|tap to (start|play)|press (start|any key)|start game|play now|let'?s go|go|engage|launch|deploy|sortie|fight|race|ride|drive|fly|take ?off|embark|descend|dive|awaken|rise|explore|enter the|begin run|start run|start race|start mission|new mission)\\b";

/** Finds a visible start-like control and returns its centre (CSS px), or null. */
const FIND_START_SRC = `(() => {
  const LOOSE = __LOOSE__;
  const re = new RegExp(${JSON.stringify(START_RE)}, "i");
  const all = [...document.querySelectorAll("button, a, [role=button], .btn, [data-action]")];
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width >= 4 && r.height >= 4 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) >= 0.05; };
  const textOf = (el) => (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim();
  // Phase 115: explicit marker first, then start-like wording, then a lone primary/autofocused button.
  let els = [...document.querySelectorAll("[data-start]")].filter(visible);
  if (!els.length) els = all.filter((el) => re.test(textOf(el)));
  if (!els.length && LOOSE) {
    const a = document.activeElement;
    if (a && a !== document.body && a.matches && a.matches("button, [role=button], .btn") && visible(a)) els = [a];
  }
  if (!els.length && LOOSE) {
    const prim = all.filter((el) => visible(el) && /(^|[\s_-])(primary|cta|start|play)([\s_-]|$)/i.test(String(el.className || "")));
    if (prim.length === 1) els = prim;
  }
  for (const el of els) {
    const text = textOf(el) || "start";
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    if (r.width < 4 || r.height < 4 || s.visibility === "hidden" || s.display === "none" || Number(s.opacity) < 0.05) continue;
    const off = r.bottom > innerHeight + 1 || r.right > innerWidth + 1 || r.top < -1 || r.left < -1;
    if (off) {
      // Phase 101: report it (a player could not see it), then bring it into view so the test can continue.
      try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
      const q = el.getBoundingClientRect();
      return { x: q.left + q.width / 2, y: q.top + q.height / 2, text: text.slice(0, 40), off: true };
    }
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: text.slice(0, 40), off: false };
  }
  return null;
})()`;

const FIND_START = FIND_START_SRC.replace("__LOOSE__", "true");
/** Later rounds only follow explicit/start-worded controls, never a lone in-game primary button. */
const FIND_START_STRICT = FIND_START_SRC.replace("__LOOSE__", "false");

const PAGE_STATE = `(() => {
  const c = document.querySelector("canvas");
  return { text: (document.body && document.body.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 2000), canvas: c ? c.width + "x" + c.height : null };
})()`;

const TOUCH_TARGETS = `(() => [...document.querySelectorAll("[data-touch], .touch-btn, [class*=touch] button")]
  .map(el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, a: el.getAttribute("data-touch") || "" }; })
  .filter(r => r.w > 8 && r.h > 8).slice(0, 12))()`;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function fpsBetween(frames: number[], from: number, to: number): number | null {
  const window = frames.filter(t => t >= from && t <= to);
  if (window.length < 3) return window.length === 0 ? 0 : null;
  const span = window[window.length - 1] - window[0];
  return span > 0 ? Math.round(((window.length - 1) * 1000) / span * 10) / 10 : null;
}

async function evaluate<T>(page: Page, expression: string): Promise<T | null> {
  try {
    const result = await page.send<{ result?: { value?: T }; exceptionDetails?: unknown }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, 10_000);
    return result.exceptionDetails ? null : (result.result?.value ?? null);
  } catch {
    return null;
  }
}

async function screenshot(page: Page): Promise<Buffer | null> {
  try {
    const shot = await page.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 72 }, 15_000);
    return Buffer.from(shot.data, "base64");
  } catch {
    return null;
  }
}

const KEYS: Record<string, { key: string; code: string; vk: number }> = {
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  Space: { key: " ", code: "Space", vk: 32 },
  Enter: { key: "Enter", code: "Enter", vk: 13 },
  KeyW: { key: "w", code: "KeyW", vk: 87 },
  KeyA: { key: "a", code: "KeyA", vk: 65 },
  KeyS: { key: "s", code: "KeyS", vk: 83 },
  KeyD: { key: "d", code: "KeyD", vk: 68 },
  KeyJ: { key: "j", code: "KeyJ", vk: 74 },
  KeyK: { key: "k", code: "KeyK", vk: 75 },
  KeyX: { key: "x", code: "KeyX", vk: 88 },
  KeyZ: { key: "z", code: "KeyZ", vk: 90 },
  ShiftLeft: { key: "Shift", code: "ShiftLeft", vk: 16 },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  KeyP: { key: "p", code: "KeyP", vk: 80 },
  KeyR: { key: "r", code: "KeyR", vk: 82 },
};

async function key(page: Page, name: keyof typeof KEYS, type: "keyDown" | "keyUp") {
  const k = KEYS[name];
  await page.send("Input.dispatchKeyEvent", { type, key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, ...(type === "keyDown" && k.key.length === 1 ? { text: k.key } : {}) }).catch(() => undefined);
}
async function tap(page: Page, name: keyof typeof KEYS, holdMs = 90) {
  await key(page, name, "keyDown");
  await sleep(holdMs);
  await key(page, name, "keyUp");
}
async function click(page: Page, x: number, y: number) {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"] as const) {
    await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, buttons: type === "mousePressed" ? 1 : 0 }).catch(() => undefined);
    if (type === "mousePressed") await sleep(60);
  }
}
/**
 * A real finger tap: touchstart → touchend, after which Chrome synthesizes the click a phone would.
 * Phase 101b: Input.synthesizeTapGesture delivers pointer/touch events in headless Chrome but never the
 * follow-up click (verified on a bare <button onclick>), which wrongly failed games with a correct
 * Start button. Input.dispatchTouchEvent produces the click.
 */
async function tapGesture(page: Page, x: number, y: number) {
  await touch(page, x, y, 80);
}
async function touch(page: Page, x: number, y: number, holdMs = 120) {
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] }).catch(() => undefined);
  await sleep(holdMs);
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }).catch(() => undefined);
}

/**
 * The game document never touches HTTP: the browser asks for a loopback URL on the app origin and
 * the request is answered from memory (Fetch interception), so runtime, CSP and /manus-storage
 * assets behave exactly as on the share page while nothing is exposed on the server.
 */
async function loadGame(page: Page, url: string, html: string, failed: string[]) {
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
  await page.send("Network.enable").catch(() => undefined);
  page.on("Network.loadingFailed", params => {
    if (params?.canceled || params?.blockedReason === "inspector") return;
    if (failed.length < 20) failed.push(`${params?.errorText ?? "failed"} ${requestUrls.get(params?.requestId) ?? ""}`.trim());
  });
  const requestUrls = new Map<string, string>();
  page.on("Network.requestWillBeSent", params => {
    if (requestUrls.size < 600) requestUrls.set(params?.requestId, String(params?.request?.url ?? "").slice(0, 200));
  });
  page.on("Network.responseReceived", params => {
    const status = Number(params?.response?.status ?? 0);
    if (status >= 400 && failed.length < 20) failed.push(`HTTP ${status} ${String(params?.response?.url ?? "").slice(0, 200)}`);
  });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `${PROBE}\n${NAN_TRAP}` });
  const loaded = new Promise<void>(resolve => {
    const off = page.on("Page.loadEventFired", () => {
      off();
      resolve();
    });
  });
  await page.send("Page.navigate", { url });
  await Promise.race([loaded, sleep(15_000)]);
}

/** Starts the game the way a player would; returns true if any start action was taken. */
async function pressStart(page: Page, mode: "mouse" | "touch", width: number, height: number) {
  let acted = false;
  for (let round = 0; round < 3; round += 1) {
    const target = await evaluate<{ x: number; y: number; text: string }>(page, round === 0 ? FIND_START : FIND_START_STRICT);
    if (target) {
      if (mode === "touch") await tapGesture(page, target.x, target.y);
      else await click(page, target.x, target.y);
      acted = true;
      await sleep(1_400);
      continue;
    }
    if (round === 0) {
      // No visible button: many games start on a click/tap or Enter/Space.
      if (mode === "touch") await tapGesture(page, width / 2, height / 2);
      else await click(page, width / 2, height / 2);
      await tap(page, "Enter");
      await tap(page, "Space");
      acted = true;
      await sleep(1_200);
    }
    break;
  }
  return acted;
}

async function playDesktop(page: Page, ms: number, width: number, height: number) {
  const script: Array<() => Promise<void>> = [
    async () => { await key(page, "ArrowRight", "keyDown"); await key(page, "KeyD", "keyDown"); await sleep(1100); await key(page, "ArrowRight", "keyUp"); await key(page, "KeyD", "keyUp"); },
    async () => { await tap(page, "Space"); await tap(page, "ArrowUp"); await tap(page, "KeyW"); },
    async () => { await tap(page, "KeyJ"); await click(page, width * 0.6, height * 0.55); await tap(page, "KeyX"); },
    async () => { await key(page, "ArrowLeft", "keyDown"); await key(page, "KeyA", "keyDown"); await sleep(800); await key(page, "ArrowLeft", "keyUp"); await key(page, "KeyA", "keyUp"); },
    async () => { await tap(page, "KeyK"); await tap(page, "ShiftLeft"); await tap(page, "KeyZ"); await click(page, width * 0.4, height * 0.45); },
    async () => { await key(page, "ArrowDown", "keyDown"); await key(page, "KeyS", "keyDown"); await sleep(500); await key(page, "ArrowDown", "keyUp"); await key(page, "KeyS", "keyUp"); },
  ];
  const until = Date.now() + ms;
  for (let i = 0; Date.now() < until; i += 1) {
    await script[i % script.length]();
    await sleep(160);
  }
}

/** Pointer games: click each visible control, then spots across the playfield, and count real reactions. */
const PLAY_BUTTONS = `(() => [...document.querySelectorAll("button, [role=button]")].map(el => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, t: (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 40) }; }).filter(b => b.w > 8 && b.h > 8 && b.x > 0 && b.y > 0 && b.x < innerWidth && b.y < innerHeight && !/menu|quit|exit|home|restart|reset|main|settings|sound|mute|music|pause/i.test(b.t)).slice(0, 12))()`;
async function taflPlay(page: Page, ms: number): Promise<TaflSample> {
  const t: TaflSample = { hook: false, sawBoard: false, tries: 0, advanced: 0, aiExpected: 0, aiReplies: 0, illegalTried: 0, illegalAccepted: 0, ended: null, maxMoves: 0 };
  const until = Date.now() + ms;
  const snap = async () => (await evaluate<TaflSnapshot | undefined>(page, TAFL_SNAPSHOT)) as TaflSnapshot | undefined;
  const tap = async (cx: number, cy: number) => {
    const pt = await evaluate<{ x: number; y: number } | null>(page, taflCell(cx, cy));
    if (!pt || !Number.isFinite(pt.x)) return false;
    await click(page, pt.x, pt.y);
    return true;
  };
  let illegalDone = 0, guard = 0, preRestarted = false;
  while (Date.now() < until && guard++ < 400) {
    const s = await snap();
    if (s === undefined) { await sleep(400); continue; }
    t.hook = true;
    if (!s) { await sleep(400); continue; }
    t.sawBoard = true;
    t.maxMoves = Math.max(t.maxMoves, s.moves);
    if (s.winner && t.tries === 0 && !preRestarted) {
      // The game was already over when the bot arrived (another probe ended it): start a fresh one first.
      preRestarted = true;
      const b0 = await evaluate<{ x: number; y: number } | null>(page, `(() => { const b = [...document.querySelectorAll("button")].find(el => /play again|new game|rematch|try again|restart/i.test(el.textContent || "") && el.getBoundingClientRect().width > 0); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (b0) { await click(page, b0.x, b0.y); await sleep(1500); continue; }
    }
    if (s.winner) {
      t.ended = s.winner === "draw" ? "draw" : s.winner === "A" ? "raiders won" : "defenders won";
      const box = await evaluate<{ x: number; y: number } | null>(page, `(() => { const b = [...document.querySelectorAll("button")].find(el => /play again|new game|rematch|try again|restart/i.test(el.textContent || "") && el.getBoundingClientRect().width > 0); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!box) t.restart = "nobutton";
      else {
        await click(page, box.x, box.y);
        await sleep(1500);
        const fresh = await snap();
        t.restart = fresh && !fresh.winner && fresh.moves < 2 ? "ok" : "failed";
      }
      break;
    }
    const mine = s.human === "both" || s.human === s.turn;
    if (!mine) { await sleep(350); continue; }
    const legal = s.legal;
    if (!legal.length) { await sleep(300); continue; }
    if (illegalDone < 2) {
      // Tap a piece, then a cell that is not one of its targets: the board must not change.
      const from = legal[illegalDone % legal.length];
      const targets = new Set(legal.filter(m => m[0] === from[0] && m[1] === from[1]).map(m => m[2] + "," + m[3]));
      let bad: [number, number] | null = null;
      for (let k = 0; k < s.size * s.size && !bad; k += 1) { const cx = (k * 7 + illegalDone * 3) % s.size, cy = Math.floor((k * 7 + illegalDone * 3) / s.size) % s.size; if (!targets.has(cx + "," + cy) && (cx !== from[0] || cy !== from[1]) && cx !== from[0] && cy !== from[1]) bad = [cx, cy]; }
      illegalDone += 1;
      if (bad && (await tap(from[0], from[1]))) {
        await sleep(140);
        await tap(bad[0], bad[1]);
        await sleep(300);
        const after = await snap();
        t.illegalTried += 1;
        if (after && after.moves !== s.moves) t.illegalAccepted += 1;
        continue;
      }
    }
    const m = legal[Math.floor(Math.random() * legal.length)];
    const ok = (await tap(m[0], m[1])) && (await sleep(140), await tap(m[2], m[3]));
    await sleep(320);
    t.tries += 1;
    const after = await snap();
    if (ok && after && after.moves > s.moves) {
      t.advanced += 1;
      if (s.human !== "both" && !after.winner) {
        t.aiExpected += 1;
        const wait = Date.now() + 7000;
        let cur: TaflSnapshot = after;
        while (Date.now() < wait && cur && !cur.winner && cur.turn !== s.human) { await sleep(300); cur = (await snap()) as TaflSnapshot; }
        if (cur && (cur.turn === s.human || cur.winner) && cur.moves >= s.moves + 2) t.aiReplies += 1;
      }
    } else {
      // Deselect so the next try starts clean.
      await tap(m[0], m[1]);
    }
  }
  return t;
}

/** Buttons that end or leave the run: the generic bot must not press them or it kills the game it is testing. */
export const ENDS_RUN_BUTTON = /\b(yield|resign|give\s*up|surrender|quit|exit|abandon|forfeit|main\s*menu|menu)\b/i;
async function pointerPlay(page: Page, ms: number, width: number, height: number, idleDiff: number | null): Promise<PointerProbe> {
  const probe: PointerProbe = { clicks: 0, reactions: 0, textChanges: 0, scoreGain: null, controls: 0 };
  const firstScore = ((await evaluate<QaSample>(page, QA_LAST))?.score) ?? null;
  const until = Date.now() + ms;
  const spots: Array<[number, number]> = [];
  for (const fy of [0.3, 0.5, 0.7]) for (const fx of [0.2, 0.35, 0.5, 0.65, 0.8]) spots.push([fx, fy]);
  const seen = new Set<string>();
  const attempt = async (x: number, y: number) => {
    const before = await screenshot(page);
    const textBefore = await evaluate<string>(page, "document.body ? document.body.innerText.slice(0, 600) : ''");
    await click(page, x, y);
    await sleep(260);
    const after = await screenshot(page);
    const textAfter = await evaluate<string>(page, "document.body ? document.body.innerText.slice(0, 600) : ''");
    probe.clicks += 1;
    if ((textBefore ?? "") !== (textAfter ?? "")) probe.textChanges += 1;
    if (before && after && (await imageDiff(before, after)) > (idleDiff ?? 0) + 1.5) probe.reactions += 1;
  };
  for (let round = 0; Date.now() < until; round += 1) {
    const buttons = ((await evaluate<Array<{ x: number; y: number; t: string }>>(page, PLAY_BUTTONS)) ?? []).filter(b => !ENDS_RUN_BUTTON.test(b.t));
    const fresh = buttons.filter(b => !seen.has(b.t));
    const pick = fresh.length > 0 ? fresh[0] : buttons[round % Math.max(1, buttons.length)];
    if (pick) { seen.add(pick.t); probe.controls += 1; await attempt(pick.x, pick.y); }
    for (const [fx, fy] of spots.slice((round * 3) % spots.length, ((round * 3) % spots.length) + 3)) {
      if (Date.now() >= until) break;
      await attempt(width * fx, height * fy);
    }
    await sleep(120);
  }
  const lastScore = ((await evaluate<QaSample>(page, QA_LAST))?.score) ?? null;
  if (firstScore != null && lastScore != null) probe.scoreGain = lastScore - firstScore;
  return probe;
}

async function playTouch(page: Page, ms: number, width: number, height: number) {
  const targets = (await evaluate<Array<{ x: number; y: number; a: string }>>(page, TOUCH_TARGETS)) ?? [];
  const until = Date.now() + ms;
  for (let i = 0; Date.now() < until; i += 1) {
    if (targets.length > 0) {
      const t = targets[i % targets.length];
      await touch(page, t.x, t.y, /left|right|up|down|move/i.test(t.a) ? 700 : 120);
    } else {
      await touch(page, width * (0.3 + 0.4 * ((i * 37) % 10) / 10), height * 0.55, 200);
    }
    await sleep(140);
  }
}

const QA_LAST = "(() => { const b = window.__AMPLIFY_QA_STATE__; return b && b.last ? JSON.parse(JSON.stringify(b.last)) : null; })()";
const QA_ALL = "(() => { const b = window.__AMPLIFY_QA_STATE__; return b ? { calls: b.calls, samples: b.samples.slice(-1000) } : { calls: 0, samples: [] }; })()";

async function hold(page: Page, names: Array<keyof typeof KEYS>, ms: number) {
  for (const n of names) await key(page, n, "keyDown");
  await sleep(ms);
  for (const n of names) await key(page, n, "keyUp");
}


// ---------------------------------------------------------------- Phase 132: deeper probes
const VISIBLE_BUTTONS = `(() => [...document.querySelectorAll("button, a, [role=button], .btn, [data-action]")].map(el => {
  const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
  const ok = r.width >= 4 && r.height >= 4 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) >= 0.05 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  return ok ? { x: r.left + r.width / 2, y: r.top + r.height / 2, text: (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 40) } : null;
}).filter(Boolean).slice(0, 24))()`;
const JOYSTICK = `(() => { const el = document.querySelector('[data-joystick], [class*="joystick" i], [id*="joystick" i], [data-touch*="stick" i], [class*="thumbstick" i]'); if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 8 && r.height > 8 ? { x: r.left + r.width / 2, y: r.top + r.height / 2, r: Math.min(r.width, r.height) / 2 } : null; })()`;
type VisibleButton = { x: number; y: number; text: string };
const cleanLabel = (text: string) => text.replace(/^[^A-Za-z0-9]+/, "").trim();
const isOver = (s: QaSample | null) => Boolean(s && (s.state === "over" || s.alive === false));
async function lastSample(page: Page) {
  return evaluate<QaSample>(page, QA_LAST);
}
async function pageText(page: Page) {
  return (await evaluate<{ text: string }>(page, PAGE_STATE))?.text ?? "";
}
async function buttons(page: Page) {
  return (await evaluate<VisibleButton[]>(page, VISIBLE_BUTTONS)) ?? [];
}
/** Pause: Escape / P pauses, the same key resumes. Leaves the game running (restarts it if the key left the game). */
async function pauseProbe(page: Page, W: number, H: number): Promise<DeepReport> {
  const start = await lastSample(page);
  if (!start || (start.state !== "playing" && start.state !== undefined)) return emptyDeep();
  let afterFirst: QaSample | null = null;
  let afterSecond: QaSample | null = null;
  for (const name of ["Escape", "KeyP"] as const) {
    await tap(page, name);
    await sleep(600);
    afterFirst = await lastSample(page);
    if (afterFirst?.state === "paused") {
      await tap(page, name);
      await sleep(700);
      afterSecond = await lastSample(page);
      break;
    }
  }
  let moved: boolean | null = null;
  if (afterSecond?.state === "playing" && afterSecond.player) {
    await hold(page, ["ArrowRight", "KeyD"], 700);
    const later = await lastSample(page);
    moved = later?.player ? Math.hypot(later.player.x - afterSecond.player.x, later.player.y - afterSecond.player.y) > 1 : null;
  }
  const now = await lastSample(page);
  if (now && now.state !== "playing" && now.state !== "over") await pressStart(page, "mouse", W, H);
  return analyzePause({ afterFirst: afterFirst?.state ?? null, afterSecond: afterSecond?.state ?? null, movedAfterResume: moved });
}
/** Goal: if the screen shows a goal the bot has not reached, play on; then check the level really completes. */
async function goalProbe(page: Page, W: number, H: number, samples: QaSample[]): Promise<DeepReport> {
  let text = await pageText(page);
  const goal = findGoal(text);
  if (!goal) return emptyDeep();
  const best = () => samples.filter(x => typeof x.score === "number").reduce((m, x) => Math.max(m, x.score as number), 0);
  if (best() < goal.goal && (goal.shown ?? 0) < goal.goal) {
    await playDesktop(page, 16_000, W, H);
    const all = (await evaluate<{ calls: number; samples: QaSample[] }>(page, QA_ALL))?.samples ?? [];
    samples.splice(0, samples.length, ...all);
    text = await pageText(page);
  }
  await sleep(2_500);
  const later = await pageText(page);
  const last = await lastSample(page);
  const out = analyzeGoal({ samples, textEnd: text, textLater: later, stateLater: last?.state });
  if (COMPLETE_TEXT.test(later) || last?.state === "won") {
    const target = (await buttons(page)).find(b => NEXT_RE.test(cleanLabel(b.text)));
    if (target) {
      const before = await lastSample(page);
      const textBefore = await pageText(page);
      await click(page, target.x, target.y);
      await sleep(1_500);
      const after = await lastSample(page);
      return mergeDeep(out, analyzeProgress({ pressed: true, textBefore, textAfter: await pageText(page), before, after }));
    }
  }
  return out;
}
/** Restart: wait for game over (idle), press Try again, see whether the run really restarts with a reset player. */
async function restartProbe(page: Page, W: number, H: number, firstPlaying: QaSample | null): Promise<DeepReport> {
  let ended = false;
  const until = Date.now() + (firstPlaying ? 40_000 : 14_000);
  while (Date.now() < until) {
    const s = await lastSample(page);
    if (isOver(s) || (!s && OVER_TEXT.test(await pageText(page)))) {
      ended = true;
      break;
    }
    await sleep(500);
  }
  if (!ended) return analyzeRestart({ ended: false, buttons: [], pressed: false, soon: null, later: null, firstPlaying, textLater: "" });
  await sleep(600);
  const list = await buttons(page);
  const labels = list.map(b => cleanLabel(b.text)).filter(Boolean);
  const retry = list.find(b => RETRY_RE.test(cleanLabel(b.text)));
  let pressed = false;
  let shown = labels;
  if (retry) {
    await click(page, retry.x, retry.y);
    pressed = true;
  } else if (list.length === 0) {
    // Canvas-drawn game over: Enter / Space / R / a click in the middle is how players restart it.
    for (const act of [() => tap(page, "Enter"), () => tap(page, "Space"), () => tap(page, "KeyR"), () => click(page, W / 2, H / 2)]) {
      await act();
      await sleep(700);
      const s = await lastSample(page);
      if (s && !isOver(s)) {
        pressed = true;
        shown = ["(restart by key/click)"];
        break;
      }
    }
  }
  if (!pressed) return analyzeRestart({ ended: true, buttons: shown, pressed: false, soon: null, later: null, firstPlaying, textLater: "" });
  await sleep(800);
  const soon = await lastSample(page);
  await sleep(2_200);
  const later = await lastSample(page);
  return analyzeRestart({ ended: true, buttons: shown, pressed: true, soon, later, firstPlaying, textLater: await pageText(page) });
}
async function touchDrag(page: Page, x: number, y: number, dx: number, dy: number, holdMs: number) {
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] }).catch(() => undefined);
  const steps = 6;
  for (let i = 1; i <= steps; i += 1) {
    await page.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps, id: 1 }] }).catch(() => undefined);
    await sleep(40);
  }
  await sleep(holdMs);
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }).catch(() => undefined);
}
/** Touch: joystick drags, on-screen button holds, screen-zone drags and a tap; each must move the player. */
async function touchProbe(page: Page, W: number, H: number): Promise<DeepReport> {
  const controls = (await evaluate<Array<{ x: number; y: number; w: number; h: number; a: string }>>(page, TOUCH_TARGETS)) ?? [];
  const joy = await evaluate<{ x: number; y: number; r: number }>(page, JOYSTICK);
  const probes: TouchProbe[] = [];
  const run = async (label: string, act: () => Promise<void>) => {
    const before = await lastSample(page);
    if (before && before.state && before.state !== "playing") return;
    await act();
    await sleep(150);
    probes.push({ label, before, after: await lastSample(page), screenDiff: null });
  };
  if (joy) {
    await run("joystick drag right", () => touchDrag(page, joy.x, joy.y, joy.r * 0.8, 0, 700));
    await run("joystick drag left", () => touchDrag(page, joy.x, joy.y, -joy.r * 0.8, 0, 700));
  }
  for (const c of controls.filter(c => /left|right|up|down|move|jump|dash/i.test(c.a)).slice(0, 4)) {
    await run(`button ${c.a}`, () => touch(page, c.x, c.y, 800));
  }
  await run("left-zone drag right", () => touchDrag(page, W * 0.18, H * 0.65, 70, 0, 700));
  await run("right-zone drag left", () => touchDrag(page, W * 0.82, H * 0.65, -70, 0, 700));
  await run("tap centre", () => touch(page, W / 2, H * 0.5, 120));
  return analyzeTouch({ probes, controls: controls.map(c => ({ w: c.w, h: c.h, a: c.a })), hasJoystick: Boolean(joy), idleDiff: null, telemetry: probes.some(x => x.before?.player) });
}
/**
 * Phase 113: idle baseline, then hold each movement direction and compare the player position
 * (telemetry) and the screen with what idling did. Runs right after Start, before scripted play.
 */
async function armPlatformerBot(page: Page, waitMs: number): Promise<boolean> {
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    if (await evaluate<boolean>(page, PLATFORMER_ARM).catch(() => false)) return true;
    await sleep(250);
  }
  return false;
}
async function platformerPlay(page: Page, ms: number): Promise<PlatformerSample[]> {
  const samples: PlatformerSample[] = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(1_000);
    const snap = await evaluate<PlatformerSample | null>(page, PLATFORMER_SNAPSHOT);
    if (snap) { samples.push(snap); if (snap.won || snap.over) break; }
  }
  return samples;
}
/** Endless runner: wait for the locked core to expose its state, then let its reference autopilot fly the run. */
async function armRunnerBot(page: Page, waitMs: number): Promise<boolean> {
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    if (await evaluate<boolean>(page, RUNNER_ARM).catch(() => false)) return true;
    await sleep(250);
  }
  return false;
}
const RUNNER_GAP_ON_SCREEN = "(function(){var s=window.__amplifyRunner;if(!s||s.over)return false;var px=s.distance+s.cfg.playerX,w=s.cfg.world.w;for(var i=0;i<s.obstacles.length;i++){var o=s.obstacles[i];if(o.kind==='gap'&&o.x-px>-20&&o.x+o.w-s.distance<w*0.85&&o.x-s.distance>px-s.distance+60)return true}return false})()";
async function runnerPlay(page: Page, ms: number, gapShot?: { jpeg: Buffer | null }): Promise<RunnerSample[]> {
  const samples: RunnerSample[] = [];
  const end = Date.now() + ms;
  let tick = 0;
  while (Date.now() < end) {
    await sleep(gapShot ? 250 : 1_000);
    if (gapShot && !gapShot.jpeg && (await evaluate<boolean>(page, RUNNER_GAP_ON_SCREEN).catch(() => false))) gapShot.jpeg = await screenshot(page);
    if (gapShot && ++tick % 4 !== 0) continue;
    const snap = await evaluate<RunnerSample | null>(page, RUNNER_SNAPSHOT);
    if (snap) samples.push(snap);
    if (snap?.over) break;
  }
  return samples;
}
/** Phone check for runners: with the autopilot paused, a tap on the right half, centre, left half or a JUMP button must make the runner jump. */
async function runnerTouchProbe(page: Page, width: number, height: number): Promise<DeepReport> {
  const buttons = (await evaluate<Array<{ x: number; y: number; label: string }>>(page, RUNNER_JUMP_BUTTONS).catch(() => [])) ?? [];
  const spots = [
    ...buttons.map(b => ({ x: b.x, y: b.y, label: `the "${b.label.trim()}" button` })),
    { x: width * 0.75, y: height * 0.5, label: "the right half" },
    { x: width * 0.5, y: height * 0.5, label: "the centre" },
    { x: width * 0.25, y: height * 0.5, label: "the left half" },
  ].slice(0, 5);
  let tried = 0;
  let jumped: string | null = null;
  let inconclusive = false;
  for (const spot of spots) {
    // Wait (autopilot running) until pausing it is safe: grounded and no obstacle about to arrive.
    let ready = false;
    for (let attempt = 0; attempt < 8 && !ready; attempt++) {
      ready = Boolean(await evaluate<boolean>(page, RUNNER_PAUSE_BOT).catch(() => false));
      if (!ready) {
        await evaluate(page, RUNNER_ARM).catch(() => undefined);
        await sleep(350);
      }
    }
    if (!ready) {
      inconclusive = tried === 0;
      break;
    }
    tried++;
    await tapGesture(page, spot.x, spot.y);
    await sleep(350);
    const after = await evaluate<{ air: boolean; over: boolean } | null>(page, RUNNER_AIRBORNE);
    await evaluate(page, RUNNER_ARM).catch(() => undefined);
    if (after?.air) { jumped = spot.label; break; }
    if (after?.over) { inconclusive = true; break; }
    await sleep(700);
  }
  return analyzeRunnerTouch({ jumped, tried, inconclusive: inconclusive && !jumped });
}
async function probeMovement(page: Page): Promise<{ idleDiff: number | null; probes: MoveProbe[] }> {
  const a = await screenshot(page);
  await sleep(1_000);
  const b = await screenshot(page);
  const idleDiff = a && b ? await imageDiff(a, b) : null;
  const probes: MoveProbe[] = [];
  const plan: Array<{ keys: Array<keyof typeof KEYS>; ms: number }> = [
    { keys: ["ArrowRight", "KeyD"], ms: 1_100 },
    { keys: ["ArrowLeft", "KeyA"], ms: 1_100 },
    { keys: ["ArrowUp", "KeyW"], ms: 1_100 },
  ];
  let prev = b;
  for (const step of plan) {
    const before = await evaluate<QaSample>(page, QA_LAST);
    await hold(page, step.keys, step.ms);
    const after = await evaluate<QaSample>(page, QA_LAST);
    const shot = await screenshot(page);
    probes.push({ keys: step.keys.join("+"), before, after, screenDiff: prev && shot ? await imageDiff(prev, shot) : null });
    prev = shot ?? prev;
  }
  return { idleDiff, probes };
}

async function luminance(jpeg: Buffer) {
  return sharp(jpeg).greyscale().resize(96, 54, { fit: "fill" }).raw().toBuffer();
}

/** Standard deviation of luminance (0 = flat colour). */
export async function imageStdev(jpeg: Buffer): Promise<number> {
  const px = await luminance(jpeg);
  let sum = 0;
  for (const v of px) sum += v;
  const mean = sum / px.length;
  let acc = 0;
  for (const v of px) acc += (v - mean) ** 2;
  return Math.sqrt(acc / px.length);
}

/** Mean absolute luminance difference between two screenshots (0–255). */
export async function imageDiff(a: Buffer, b: Buffer): Promise<number> {
  const [pa, pb] = await Promise.all([luminance(a), luminance(b)]);
  let acc = 0;
  for (let i = 0; i < pa.length; i += 1) acc += Math.abs(pa[i] - pb[i]);
  return Math.round((acc / pa.length) * 10) / 10;
}

let queue: Promise<unknown> = Promise.resolve();
/** Playtests run one at a time per container (each holds a whole browser). */
function serial<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

function skipped(reason: string): PlaytestReport {
  return { ran: false, skipped: reason, ok: true, hard: [], warnings: [], errors: [], started: false, blank: false, fps: { desktop: null, mobile: null }, canvas: { desktop: null, mobile: null }, changed: 0, missingAssets: [], durationMs: 0, shots: [] };
}

export function playtestGame(input: PlaytestInput, options: PlaytestOptions): Promise<PlaytestReport> {
  const chrome = options.chrome === undefined ? findChrome() : options.chrome;
  if (!chrome) return Promise.resolve(skipped("no-browser"));
  return serial(() => runPlaytest(input, options, chrome));
}

async function runPlaytest(input: PlaytestInput, options: PlaytestOptions, chrome: string): Promise<PlaytestReport> {
  const started = Date.now();
  const html = buildCodeFrameDocument({ bundle: input.bundle, css: input.css, origin: options.origin, title: input.title ?? "Game" });
  const url = `${options.origin}/__amplify_qa__/${randomBytes(12).toString("hex")}`;
  const report: PlaytestReport = { ...skipped(""), ran: true, skipped: undefined };
  const failed: string[] = [];
  const layout: LayoutFindings = { hard: [], warnings: [] };
  const touchWarnings: string[] = [];
  const nanFindings: string[] = [];
  const addLayout = (snap: LayoutSnapshot | null, where: string) => {
    const found = analyzeLayout(snap, where);
    for (const line of found.hard) if (!layout.hard.includes(line)) layout.hard.push(line);
    for (const line of found.warnings) if (!layout.warnings.includes(line)) layout.warnings.push(line);
  };
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
  let effectiveMode: QaMode = options.mode ?? "avatar";
  let runnerArmed = false;
  let platformerArmed = false;
  try {
    browser = await launchBrowser(chrome);
    // ---------- desktop ----------
    const W = 1280;
    const H = 720;
    const page = await openPage(browser.cdp);
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    let deepAll: DeepReport = emptyDeep();
    await loadGame(page, url, html, failed);
    await sleep(3_500);
    const before = await evaluate<{ text: string; canvas: string | null }>(page, PAGE_STATE);
    const title = await screenshot(page);
    if (title) report.shots.push({ label: "title", jpeg: title });
    await pressStart(page, "mouse", W, H);
    // Endless runner: the locked core flies the run with its reference autopilot (the generic movement probe would just crash into the first rock).
    const requestedMode: QaMode = options.mode ?? "avatar";
    runnerArmed = requestedMode === "runner" ? await armRunnerBot(page, 4_000) : false;
    platformerArmed = requestedMode === "platformer" ? await armPlatformerBot(page, 4_000) : false;
    if (requestedMode === "platformer" && !platformerArmed) deepAll.facts.push("platformer template expected but the game never exposed a platformer state; the generic bot played instead");
    const mode: QaMode = (requestedMode === "runner" && !runnerArmed) || (requestedMode === "platformer" && !platformerArmed) ? "avatar" : requestedMode;
    effectiveMode = mode;
    if (requestedMode === "runner" && !runnerArmed) deepAll.facts.push("runner template expected but the game never exposed a runner state; the generic bot played instead");
    const movement = runnerArmed || platformerArmed ? { idleDiff: null as number | null, probes: [] as MoveProbe[] } : await probeMovement(page);
    let gapShotJpeg: Buffer | null = null;
    const playFrom = await evaluate<number>(page, "performance.now()");
    if (platformerArmed) {
      deepAll = mergeDeep(deepAll, analyzePlatformer(await platformerPlay(page, options.desktopPlayMs ?? 20_000), "desktop"));
    } else if (runnerArmed) {
      const gapShot: { jpeg: Buffer | null } = { jpeg: null };
      deepAll = mergeDeep(deepAll, analyzeRunner(await runnerPlay(page, options.desktopPlayMs ?? 14_000, gapShot), true, "desktop"));
      gapShotJpeg = gapShot.jpeg;
    } else if (mode === "pointer") {
      const pointerMs = options.desktopPlayMs ?? 14_000;
      const hookSeen = (await evaluate<boolean>(page, "typeof window.__amplifyTafl !== 'undefined'")) === true;
      const pointer = await pointerPlay(page, hookSeen ? Math.min(pointerMs, 6_000) : pointerMs, W, H, movement.idleDiff);
      deepAll = mergeDeep(deepAll, analyzePointer(pointer));
      const taflExpected = (await evaluate<boolean>(page, "typeof window.__amplifyTafl !== 'undefined'")) === true;
      if (taflExpected) {
        const bot = await taflPlay(page, 26_000);
        deepAll = mergeDeep(deepAll, analyzeTafl(bot, "desktop"));
        if (bot.restart === "ok") deepAll.hard = deepAll.hard.filter(h => !/Pressing Try again did not restart/.test(h));
      }
    } else {
      await playDesktop(page, options.desktopPlayMs ?? 14_000, W, H);
    }
    const playTo = await evaluate<number>(page, "performance.now()");
    {
      const nan = analyzeNanDraws(await evaluate<NanInfo>(page, NAN_READ).catch(() => null), "desktop (1280×720)");
      if (nan) nanFindings.push(nan);
    }
    const play = await screenshot(page);
    if (play) report.shots.push({ label: "play", jpeg: play });
    if (gapShotJpeg) report.shots.push({ label: "gap", jpeg: gapShotJpeg });
    addLayout(await evaluate<LayoutSnapshot>(page, LAYOUT_PROBE), "desktop (1280×720)");
    const after = await evaluate<{ text: string; canvas: string | null }>(page, PAGE_STATE);
    const qa = await evaluate<{ errors: string[]; consoleErrors: string[]; apiMisses: string[]; frames: number[] }>(page, "window.__qa ? { errors: (window.__AMPLIFY_CRASH__ ? ['React crash: ' + window.__AMPLIFY_CRASH__] : []).concat(__qa.errors.slice(0, 12)), consoleErrors: __qa.consoleErrors.slice(0, 12), apiMisses: __qa.apiMisses.slice(0, 6), frames: __qa.frames.slice(-4000) } : null");
    report.canvas.desktop = after?.canvas ?? before?.canvas ?? null;
    report.fps.desktop = qa && playFrom != null && playTo != null ? fpsBetween(qa.frames, playFrom + 1_500, playTo) : null;
    report.errors = [...new Set(qa?.errors ?? [])].slice(0, 8);
    const consoleErrors: string[] = [...new Set(qa?.consoleErrors ?? [])].filter(line => !/favicon|DevTools/i.test(line)).slice(0, 4);
    if (title && play) report.changed = await imageDiff(title, play);
    const textChanged = (before?.text ?? "") !== (after?.text ?? "");
    report.started = textChanged || report.changed > QA_LIMITS.frozenDiff;
    report.blank = play ? (await imageStdev(play)) < QA_LIMITS.blankStdev : true;
    const telemetry = (await evaluate<{ calls: number; samples: QaSample[] }>(page, QA_ALL)) ?? { calls: 0, samples: [] };
    report.gameplay = analyzeGameplay({
      samples: telemetry.samples,
      calls: telemetry.calls,
      playFrom,
      playTo,
      idleDiff: movement.idleDiff,
      probes: movement.probes,
      textAfter: after?.text,
      started: report.started,
    });
    demoteMovementFindings(report.gameplay, effectiveMode);
    // Phase 132: pause, goal/progress and restart probes (after fps was measured, so they cannot skew it).
    if (report.started) {
      const firstPlaying = telemetry.samples.find(x => x.state === "playing" && typeof x.health === "number") ?? null;
      const stepDeep = async (fn: () => Promise<DeepReport>) => {
        try {
          deepAll = mergeDeep(deepAll, await fn());
        } catch (error) {
          deepAll.facts.push(`probe error: ${(error instanceof Error ? error.message : String(error)).slice(0, 100)}`);
        }
      };
      await stepDeep(() => pauseProbe(page, W, H));
      // A runner without input dies by design and the autopilot already proved the run works, so goal/restart probes would only cry wolf.
      if (!runnerArmed && !platformerArmed) {
        await stepDeep(() => goalProbe(page, W, H, telemetry.samples));
        await stepDeep(() => restartProbe(page, W, H, firstPlaying));
      }
    }
    await page.close();
    // ---------- mobile ----------
    if (options.mobile !== false) {
      const MW = 844;
      const MH = 390;
      const mobile = await openPage(browser.cdp);
      await mobile.send("Emulation.setDeviceMetricsOverride", { width: MW, height: MH, deviceScaleFactor: 2, mobile: true });
      await mobile.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await mobile.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36" });
      await mobile.send("Emulation.setCPUThrottlingRate", { rate: 2 });
      await loadGame(mobile, url, html, failed);
      await sleep(3_500);
      const mTitle = await screenshot(mobile);
      const mStart = await evaluate<{ off?: boolean }>(mobile, FIND_START);
      report.mobileStartOffscreen = Boolean(mStart?.off);
      const mTextBefore = await evaluate<string>(mobile, "document.body ? document.body.innerText.slice(0, 400) : ''");
      await pressStart(mobile, "touch", MW, MH);
      const mobileRunnerArmed = runnerArmed ? await armRunnerBot(mobile, 4_000) : false;
      if (report.started) {
        try {
          await sleep(800);
          deepAll = mergeDeep(deepAll, mobileRunnerArmed ? await runnerTouchProbe(mobile, MW, MH) : await touchProbe(mobile, MW, MH));
        } catch (error) {
          deepAll.facts.push(`touch probe error: ${(error instanceof Error ? error.message : String(error)).slice(0, 100)}`);
        }
      }
      const from = await evaluate<number>(mobile, "performance.now()");
      if (mobileRunnerArmed) deepAll = mergeDeep(deepAll, analyzeRunner(await runnerPlay(mobile, options.mobilePlayMs ?? 6_000), false, "phone"));
      else await playTouch(mobile, options.mobilePlayMs ?? 6_000, MW, MH);
      const to = await evaluate<number>(mobile, "performance.now()");
      await mobile.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => undefined);
      const shot = await screenshot(mobile);
      if (shot) report.shots.push({ label: "mobile", jpeg: shot });
      addLayout(await evaluate<LayoutSnapshot>(mobile, LAYOUT_PROBE), "a landscape phone (844×390)");
      touchWarnings.push(...analyzeTouchControls(await evaluate<TouchButtonInfo[]>(mobile, TOUCH_PROBE)));
      const mTextAfter = await evaluate<string>(mobile, "document.body ? document.body.innerText.slice(0, 400) : ''");
      report.mobileStarted = (mTextBefore ?? "") !== (mTextAfter ?? "") || (mTitle && shot ? (await imageDiff(mTitle, shot)) > QA_LIMITS.frozenDiff : false);
      const mqa = await evaluate<{ errors: string[]; consoleErrors?: string[]; frames: number[] }>(mobile, "window.__qa ? { errors: __qa.errors.slice(0, 8), consoleErrors: __qa.consoleErrors.slice(0, 12), frames: __qa.frames.slice(-3000) } : null");
      for (const line of mqa?.consoleErrors ?? []) if (!/favicon|DevTools/i.test(line) && !consoleErrors.includes(line) && consoleErrors.length < 6) consoleErrors.push(line);
      const mstate = await evaluate<{ canvas: string | null }>(mobile, PAGE_STATE);
      report.canvas.mobile = mstate?.canvas ?? null;
      report.fps.mobile = mqa && from != null && to != null ? fpsBetween(mqa.frames, from + 1_000, to) : null;
      for (const error of mqa?.errors ?? []) if (!report.errors.includes(error) && report.errors.length < 8) report.errors.push(error);
      {
        const nan = analyzeNanDraws(await evaluate<NanInfo>(mobile, NAN_READ).catch(() => null), "a landscape phone (844×390)");
        if (nan) nanFindings.push(nan);
      }
      await mobile.close();
      // Phase 121: portrait phone — only the layout matters here (start, settle, measure).
      if (options.portrait !== false) {
        const portrait = await openPage(browser.cdp);
        await portrait.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await portrait.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await portrait.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36" });
        await loadGame(portrait, url, html, failed);
        await sleep(3_000);
        await pressStart(portrait, "touch", 390, 844);
        await sleep(2_000);
        addLayout(await evaluate<LayoutSnapshot>(portrait, LAYOUT_PROBE), "a portrait phone (390×844)");
        if (runnerArmed) {
          const fill = portraitFillWarning((await evaluate<number>(portrait, PORTRAIT_FILL_PROBE).catch(() => -1)) ?? -1);
          if (fill && !layout.warnings.includes(fill)) layout.warnings.push(fill);
        }
        const pShot = await screenshot(portrait);
        if (pShot) report.shots.push({ label: "portrait", jpeg: pShot });
        // Templates with a foldable panel (tds-fold): prove the fold button works and frees the field.
        if (await evaluate<boolean>(portrait, "!!document.querySelector('.tds-fold')").catch(() => false)) {
          await evaluate(portrait, "document.querySelector('.tds-fold').click()").catch(() => undefined);
          await sleep(600);
          const fShot = await screenshot(portrait);
          if (fShot) report.shots.push({ label: "portrait-folded", jpeg: fShot });
        }
        {
          const nan = analyzeNanDraws(await evaluate<NanInfo>(portrait, NAN_READ).catch(() => null), "a portrait phone (390×844)");
          if (nan) nanFindings.push(nan);
        }
        await portrait.close();
      }
    }
    report.missingAssets = [...new Set(failed.filter(line => !/favicon/i.test(line)))].slice(0, 6);
    // ---------- verdict ----------
    for (const error of report.errors.slice(0, 3)) report.hard.push(`Fix this runtime error: ${error}`);
    // Phase 97b: the forgiving runtime turned a non-existent API call into a no-op — the feature silently does nothing.
    for (const miss of [...new Set(qa?.apiMisses ?? [])].slice(0, 3)) report.hard.push(`Use the real @amplify/game/2d API: ${miss}`);
    // Phase 113: gameplay bot findings (movement, off-track) — only once the game visibly started.
    if (report.started && report.gameplay) for (const line of report.gameplay.hard.slice(0, 2)) report.hard.push(line);
    // Phase 132: restart / goal / progress / pause / touch findings.
    demoteMovementFindings(deepAll, effectiveMode === "platformer" ? "avatar" : effectiveMode);
    report.deep = deepAll;
    if (report.started) {
      for (const line of deepAll.hard.slice(0, 3)) report.hard.push(line);
      if (report.gameplay) {
        report.gameplay.issues.push(...deepAll.issues);
        report.gameplay.facts.push(...deepAll.facts);
      }
    }
    if (report.blank) report.hard.push("The gameplay screen is blank or a flat colour after starting; make sure the scene renders.");
    if (!report.started && !report.blank) report.hard.push("The game did not visibly react to the Start button, Enter/Space, clicks or movement keys; make the title start the game and make input move the player.");
    // Phase 97b: headless desktop (1280×720, software rasteriser) is fill-rate bound and reads lower
    // than the throttled 844×390 phone pass, so a slow desktop number alone is not proof the game is
    // slow. Only fail hard when the phone pass is slow too (or missing).
    const phoneAlsoSlow = report.fps.mobile == null || report.fps.mobile < QA_LIMITS.hardMobileFps;
    if (report.fps.desktop != null && report.fps.desktop < QA_LIMITS.hardDesktopFps && phoneAlsoSlow) report.hard.push(`The game runs at only ${report.fps.desktop} fps; remove per-frame ctx.filter/shadowBlur, cache static layers and cut particle counts.`);
    else if (report.fps.desktop != null && report.fps.desktop < QA_LIMITS.warnDesktopFps) report.warnings.push(`Desktop frame rate is low (${report.fps.desktop} fps in the headless test).`);
    if (report.fps.mobile != null && report.fps.mobile < QA_LIMITS.warnMobileFps) report.warnings.push(`Phone frame rate is low (${report.fps.mobile} fps in the throttled test); check stage.lowPower and drop expensive effects on phones.`);
    if (report.mobileStartOffscreen) report.hard.push("On a landscape phone (844×390) the title screen overflows and the Start/Play button is outside the visible area. Make the menu fit 100dvh without scrolling: clamp() font sizes, a compact layout under @media (max-height: 500px), and keep the Start button visible.");
    else if (report.started && report.mobileStarted === false) report.hard.push("On a phone (touch only, 844×390 landscape) a tap on the title did not start the game; make the Play/Start button a real <button data-start> reachable by touch, and do not require a keyboard to begin.");
    for (const asset of report.missingAssets.slice(0, 3)) report.warnings.push(`An asset failed to load: ${asset}`);
    // Phase 121: a real exception printed to the console is a bug even when the game limps on; other noise stays a warning.
    const REAL_ERROR = /\b(TypeError|ReferenceError|RangeError|SyntaxError)\b|is not a function|is not defined|Cannot read (properties|property)|undefined is not/i;
    for (const line of consoleErrors.filter(l => REAL_ERROR.test(l)).slice(0, 2)) report.hard.push(`Fix this console error: ${line}`);
    for (const line of consoleErrors.filter(l => !REAL_ERROR.test(l)).slice(0, 2)) report.warnings.push(`Console error: ${line}`);
    // Phase 121: overlapping / covered / clipped controls (only once the game visibly started, so a loading screen cannot trip it).
    report.layout = layout;
    if (report.started) {
      for (const line of nanFindings.slice(0, 1)) report.hard.push(line);
      for (const line of layout.hard.slice(0, 2)) report.hard.push(line);
      for (const line of layout.warnings.slice(0, 1)) report.warnings.push(line);
      for (const line of touchWarnings.slice(0, 2)) report.warnings.push(line);
    }
    report.ok = report.hard.length === 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[Game QA] playtest aborted:", message);
    return { ...skipped(`error: ${message.slice(0, 230)}`), durationMs: Date.now() - started };
  } finally {
    browser?.close();
  }
  report.durationMs = Date.now() - started;
  return report;
}
