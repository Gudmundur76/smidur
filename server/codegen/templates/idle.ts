/** Locked idle/incremental core shipped into every idle/clicker game build. Pure logic, unit-tested here. */
export const IDLE_CORE_PATH = "src/game/idle.ts";
export const IDLE_CORE_SOURCE = `// AMPLIFY IDLE CORE — LOCKED. Pure economy logic, tested. Import from "./idle"; never edit or rewrite this file.
export type Generator = { id: string; name: string; baseCost: number; growth: number; baseRate: number };
export type Upgrade = { id: string; name: string; cost: number; target: string; mult: number; requires?: { gen: string; count: number }; blurb?: string };
export type Config = { generators: Generator[]; upgrades: Upgrade[]; clickBase: number; prestigeBase: number; prestigeBonus: number; offlineCapSec: number; offlineEfficiency: number };
export type State = { v: 1; coins: number; runTotal: number; allTime: number; counts: Record<string, number>; owned: string[]; points: number; resets: number; clicks: number; lastSeen: number };
const MAX = 1e300;
const fin = (n: number) => (Number.isFinite(n) ? Math.min(MAX, Math.max(0, n)) : n > 0 ? MAX : 0);
/** Fills in safe defaults; call once on your config object. Growth is clamped to 1.02-1.5 so costs stay sane. */
export function makeConfig(c: Partial<Config> & Pick<Config, "generators">): Config {
  return {
    generators: c.generators.map(g => ({ ...g, growth: Math.min(1.5, Math.max(1.02, g.growth || 1.15)) })),
    upgrades: c.upgrades ?? [], clickBase: c.clickBase ?? 1, prestigeBase: c.prestigeBase ?? 1e6, prestigeBonus: c.prestigeBonus ?? 0.1,
    offlineCapSec: c.offlineCapSec ?? 8 * 3600, offlineEfficiency: c.offlineEfficiency ?? 0.5,
  };
}
export function createState(cfg: Config, now = 0): State {
  return { v: 1, coins: 0, runTotal: 0, allTime: 0, counts: Object.fromEntries(cfg.generators.map(g => [g.id, 0])), owned: [], points: 0, resets: 0, clicks: 0, lastSeen: now };
}
const gen = (cfg: Config, id: string) => cfg.generators.find(g => g.id === id);
export function prestigeMult(cfg: Config, s: State) { return 1 + cfg.prestigeBonus * s.points; }
function upgradeMult(cfg: Config, s: State, target: string) {
  let m = 1;
  for (const u of cfg.upgrades) if (s.owned.includes(u.id) && (u.target === target || u.target === "all")) m *= u.mult;
  return m;
}
/** Cost of buying n more of a generator (geometric series). */
export function costOf(cfg: Config, s: State, id: string, n = 1): number {
  const g = gen(cfg, id); if (!g || n <= 0) return 0;
  const owned = s.counts[id] ?? 0;
  return fin(g.baseCost * Math.pow(g.growth, owned) * (Math.pow(g.growth, n) - 1) / (g.growth - 1));
}
/** How many of a generator the player can afford right now (0 if none). */
export function maxAffordable(cfg: Config, s: State, id: string): number {
  const g = gen(cfg, id); if (!g) return 0;
  const first = g.baseCost * Math.pow(g.growth, s.counts[id] ?? 0);
  if (s.coins < first) return 0;
  return Math.max(0, Math.floor(Math.log((s.coins * (g.growth - 1)) / first + 1) / Math.log(g.growth) + 1e-9));
}
export function buy(cfg: Config, s: State, id: string, n = 1): boolean {
  const g = gen(cfg, id); if (!g || n < 1) return false;
  const cost = costOf(cfg, s, id, n);
  if (s.coins < cost) return false;
  s.coins -= cost; s.counts[id] = (s.counts[id] ?? 0) + n; return true;
}
export function buyMax(cfg: Config, s: State, id: string): number { const n = maxAffordable(cfg, s, id); return n > 0 && buy(cfg, s, id, n) ? n : 0; }
export function availableUpgrades(cfg: Config, s: State): Upgrade[] {
  return cfg.upgrades.filter(u => !s.owned.includes(u.id) && (!u.requires || (s.counts[u.requires.gen] ?? 0) >= u.requires.count));
}
export function buyUpgrade(cfg: Config, s: State, id: string): boolean {
  const u = availableUpgrades(cfg, s).find(x => x.id === id);
  if (!u || s.coins < u.cost) return false;
  s.coins -= u.cost; s.owned.push(u.id); return true;
}
export function rateOf(cfg: Config, s: State, id: string): number { const g = gen(cfg, id); return g ? (s.counts[id] ?? 0) * g.baseRate * upgradeMult(cfg, s, id) * prestigeMult(cfg, s) : 0; }
export function ratePerSec(cfg: Config, s: State): number { return fin(cfg.generators.reduce((a, g) => a + rateOf(cfg, s, g.id), 0)); }
export function clickValue(cfg: Config, s: State): number { return fin(cfg.clickBase * upgradeMult(cfg, s, "click") * prestigeMult(cfg, s)); }
function earn(s: State, amount: number) { const a = fin(amount); s.coins = fin(s.coins + a); s.runTotal = fin(s.runTotal + a); s.allTime = fin(s.allTime + a); }
/** Advance time. dt is clamped to 0..3600 s per call, so a wrong clock can never mint coins. Returns coins earned. */
export function tick(cfg: Config, s: State, dtSec: number): number { const dt = Math.min(3600, Math.max(0, Number.isFinite(dtSec) ? dtSec : 0)); const gain = ratePerSec(cfg, s) * dt; earn(s, gain); return gain; }
export function click(cfg: Config, s: State): number { const v = clickValue(cfg, s); earn(s, v); s.clicks++; return v; }
/** Welcome-back bonus: capped, at reduced efficiency. Call once on load with Date.now(), then set lastSeen. Returns { seconds, gain }. */
export function applyOffline(cfg: Config, s: State, nowMs: number): { seconds: number; gain: number } {
  const seconds = Math.min(cfg.offlineCapSec, Math.max(0, (nowMs - s.lastSeen) / 1000));
  const gain = s.lastSeen > 0 && seconds >= 30 ? ratePerSec(cfg, s) * seconds * cfg.offlineEfficiency : 0;
  if (gain > 0) earn(s, gain);
  s.lastSeen = nowMs;
  return { seconds: gain > 0 ? seconds : 0, gain };
}
/** Prestige points this run would give (sqrt curve). */
export function prestigeGain(cfg: Config, s: State) { return Math.floor(Math.sqrt(s.runTotal / cfg.prestigeBase)); }
export function prestige(cfg: Config, s: State): number {
  const gain = prestigeGain(cfg, s); if (gain < 1) return 0;
  const keep = { points: s.points + gain, resets: s.resets + 1, allTime: s.allTime, clicks: s.clicks, lastSeen: s.lastSeen };
  Object.assign(s, createState(cfg, keep.lastSeen), keep);
  return gain;
}
/** Short number format: 1.23K, 4.5M ... then scientific. Never prints NaN/Infinity. */
export function fmt(n: number): string {
  if (!Number.isFinite(n) || n < 0) return n > 0 ? "∞" : "0";
  if (n < 1000) return n < 10 && n % 1 ? n.toFixed(1) : String(Math.floor(n));
  const sfx = ["K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc", "No", "Dc"];
  const e = Math.floor(Math.log10(n) / 3);
  if (e > sfx.length) return n.toExponential(2).replace("+", "");
  const v = n / Math.pow(1000, e);
  return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + sfx[e - 1];
}
export function serialize(s: State): string { return JSON.stringify(s); }
/** Safe load: bad or old data falls back to a fresh state, unknown generators are dropped, numbers are sanitised. */
export function deserialize(cfg: Config, raw: string | null | undefined, now = 0): State {
  const base = createState(cfg, now);
  try {
    const p = JSON.parse(raw ?? "");
    if (!p || p.v !== 1) return base;
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(MAX, x) : 0);
    for (const g of cfg.generators) base.counts[g.id] = Math.floor(num(p.counts?.[g.id]));
    base.coins = num(p.coins); base.runTotal = num(p.runTotal); base.allTime = num(p.allTime); base.points = Math.floor(num(p.points));
    base.resets = Math.floor(num(p.resets)); base.clicks = Math.floor(num(p.clicks)); base.lastSeen = num(p.lastSeen) || now;
    base.owned = Array.isArray(p.owned) ? p.owned.filter((id: unknown) => cfg.upgrades.some(u => u.id === id)) : [];
    return base;
  } catch { return base; }
}
/** Greedy-player simulation for balance checks: clicks cps times a second, always buys the best payback. Returns when each generator was first bought and the run total. */
export function simulate(cfg: Config, seconds: number, cps = 3): { firstBuy: Record<string, number>; runTotal: number; rate: number } {
  const s = createState(cfg); const firstBuy: Record<string, number> = {};
  for (let t = 0; t < seconds; t++) {
    earn(s, clickValue(cfg, s) * cps); tick(cfg, s, 1);
    let guard = 0;
    while (guard++ < 50) {
      let best: { id: string; kind: "g" | "u"; payback: number; cost: number } | null = null;
      for (const g of cfg.generators) { const c = costOf(cfg, s, g.id); const gain = g.baseRate * upgradeMult(cfg, s, g.id) * prestigeMult(cfg, s); const pb = c / Math.max(1e-9, gain); if (!best || pb < best.payback) best = { id: g.id, kind: "g", payback: pb, cost: c }; }
      for (const u of availableUpgrades(cfg, s)) { const pb = u.cost / Math.max(1e-9, ratePerSec(cfg, s) * (u.mult - 1) + 1e-9); if (!best || pb < best.payback) best = { id: u.id, kind: "u", payback: pb, cost: u.cost }; }
      if (best && best.cost > s.coins) break;
      if (!best) break;
      if (best.kind === "g") { buy(cfg, s, best.id); if (firstBuy[best.id] === undefined) firstBuy[best.id] = t; } else buyUpgrade(cfg, s, best.id);
    }
  }
  return { firstBuy, runTotal: s.runTotal, rate: ratePerSec(cfg, s) };
}
`;

export const IDLE_SHELL_PATH = "src/game/IdleShell.tsx";
export const IDLE_SHELL_SOURCE = `// AMPLIFY IDLE SHELL — LOCKED. Fixed responsive layout; fill the slots, never edit or rewrite this file.
import type { CSSProperties, ReactNode } from "react";
export type ShellTab = { id: string; label: string; badge?: string | number };
export type IdleShellProps = {
  /** Currency, rate and similar readout; shown centred at the top of the play area. */
  hud: ReactNode;
  /** The click target (hearth, idol...) and scenery. Centred in the free play area; size it with width:min(46dvh,60%,320px). */
  stage: ReactNode;
  tabs: ShellTab[];
  active: string;
  onTab: (id: string) => void;
  /** Content of the active tab (generator list, upgrades, ascend, settings). Scrolls inside the panel. */
  children: ReactNode;
  /** Optional CSS background for the whole screen (url(...) or gradient). */
  background?: string;
  panelBackground?: string;
  textColor?: string;
  accent?: string;
};
const CSS = \`
.ihs-root{position:fixed;inset:0;height:100dvh;display:grid;grid-template-rows:minmax(0,1fr) minmax(0,48dvh);overflow:hidden;background-size:cover;background-position:center;color:var(--ihs-text);font-family:inherit}
.ihs-stage{position:relative;min-height:0;min-width:0;overflow:hidden;display:flex;align-items:center;justify-content:center}
.ihs-hud{position:absolute;top:max(8px,env(safe-area-inset-top));left:0;right:0;z-index:2;display:flex;justify-content:center;pointer-events:none;text-align:center}
.ihs-stage-inner{width:100%;height:100%;box-sizing:border-box;padding:clamp(72px,16dvh,120px) 12px 12px;display:flex;align-items:center;justify-content:center;min-height:0}
.ihs-panel{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--ihs-panel);border-top:2px solid var(--ihs-accent);box-sizing:border-box}
.ihs-tabs{display:flex;flex:none}
.ihs-tab{flex:1;min-height:48px;padding:0 6px;background:transparent;color:inherit;opacity:.65;border:0;border-bottom:3px solid transparent;font:inherit;font-size:clamp(11px,3.2vw,14px);letter-spacing:.06em;text-transform:uppercase;cursor:pointer;touch-action:manipulation}
.ihs-tab[aria-selected="true"]{opacity:1;border-bottom-color:var(--ihs-accent)}
.ihs-badge{margin-left:6px;padding:1px 6px;border-radius:9px;background:var(--ihs-accent);color:#10150f;font-size:11px}
.ihs-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:10px 12px calc(10px + env(safe-area-inset-bottom))}
@media (orientation:landscape) and (max-height:520px),(orientation:landscape) and (min-width:900px){
.ihs-root{grid-template-rows:none;grid-template-columns:minmax(0,1fr) min(42vw,440px)}
.ihs-panel{border-top:0;border-left:2px solid var(--ihs-accent)}
.ihs-stage-inner{padding-top:clamp(64px,22dvh,110px)}
}
\`;
export default function IdleShell(p: IdleShellProps) {
  const vars = {
    "--ihs-text": p.textColor ?? "#E8E1D1", "--ihs-accent": p.accent ?? "#E0622A", "--ihs-panel": p.panelBackground ?? "rgba(22,31,23,.96)",
    background: p.background ?? "#1E2B1F",
  } as CSSProperties;
  return (
    <div className="ihs-root" style={vars}>
      <style>{CSS}</style>
      <div className="ihs-stage">
        <div className="ihs-hud">{p.hud}</div>
        <div className="ihs-stage-inner">{p.stage}</div>
      </div>
      <div className="ihs-panel">
        <div className="ihs-tabs" role="tablist">
          {p.tabs.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === p.active} className="ihs-tab" onClick={() => p.onTab(t.id)}>
              {t.label}
              {t.badge ? <span className="ihs-badge">{t.badge}</span> : null}
            </button>
          ))}
        </div>
        <div className="ihs-body">{p.children}</div>
      </div>
    </div>
  );
}
`;

export const IDLE_GUIDANCE = `IDLE / INCREMENTAL TEMPLATE (LOCKED CORE). The file ${IDLE_CORE_PATH} ALREADY EXISTS and is tested: do NOT output, edit or reimplement it — import from "./idle".
API: makeConfig({ generators, upgrades, clickBase, prestigeBase, prestigeBonus }) · createState(cfg, Date.now()) · tick(cfg, state, dt) each frame (dt in seconds) · click(cfg, state) · buy(cfg, state, id, n) / buyMax / costOf / maxAffordable · availableUpgrades / buyUpgrade · ratePerSec / rateOf / clickValue · applyOffline(cfg, state, Date.now()) once on load (show a "Welcome back: +X" popup) · prestigeGain / prestige (show "Ascend" button when gain ≥ 1, confirm first) · fmt(n) for EVERY number shown · serialize/deserialize(cfg, localStorage string, Date.now()) — autosave every 10 s and on visibilitychange · simulate(cfg, seconds, cps) is for balance only (never call it in the game).
Config rules: 8-10 generators, baseCost rising ~10-12x per tier (first one affordable after ≈15 clicks), baseRate rising ~8-10x per tier, growth 1.12-1.17; 12-20 upgrades (x2 / x3 on one generator or "all" or "click"; require owning N of a generator); prestigeBase ~1e6.
YOUR JOB (theme, content and feel — not the maths): name and paint the generators and upgrades in the brief's theme (a distinct silhouette/colour per tier, a visible growing "base" that changes as you buy), the click target with a satisfying squash + floating "+N" + particles, buy buttons showing cost, owned count and rate (disabled/dimmed when unaffordable, "x1 / x10 / MAX" toggle), upgrade shelf, ascend screen, stats, settings (sound/music), save/load, an offline popup. Milestone flashes at 10/25/50/100 owned. Mobile first: ≥48 px buttons, no hover-only information.
LAYOUT: ${IDLE_SHELL_PATH} ALREADY EXISTS (locked, tested) — wrap the whole game in <IdleShell hud={…} stage={…} tabs={[{id:"village",label:"Village"},{id:"upgrades",label:"Upgrades"},{id:"ascend",label:"Ascend"},{id:"settings",label:"Settings"}]} active={tab} onTab={setTab} background="url(<your scene>) center/cover" accent="#E0622A">{active tab content}</IdleShell> (default import from "./IdleShell"). Do NOT output or edit it and do NOT build your own page layout, tab bar or position:fixed/absolute panels — the shell already keeps the click target centred and fully visible in portrait, landscape and desktop, and scrolls the lists. Default tab = "village" (generators visible at once). The stage slot holds only the click target and scenery: size the click target width:min(46dvh,60%,320px), keep it a real <button> with squash animation, floating "+N" and particles. Panel text stays bone #E8E1D1 on the dark panel (contrast ≥ 4.5:1); generator rows are plain blocks inside the shell body, no inner scroll containers.`;
