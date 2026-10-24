/**
 * Phase 121 — layout probe for the automatic playtest.
 *
 * Finds what a player would notice at once: controls that overlap each other, a button covered by another
 * element (cannot be tapped), controls pushed partly off-screen, and small controls sitting over the middle of
 * the play area. The page script only collects geometry (and what elementFromPoint hits); every decision is made
 * in `analyzeLayout`, a pure function that is unit tested without a browser.
 * Findings are English imperative sentences because they go straight into the repair prompt.
 */

export type LayoutItem = {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** position fixed/absolute on the element or one of its ancestors. */
  fixed: boolean;
  /** Index of the nearest ancestor that is also in the list, or -1. */
  parent: number;
  /** What the topmost element at the sampled points was, when it was not this control. */
  coveredBy: string | null;
  /** Area of that covering element as a fraction of the viewport (a big overlay is a modal, not a bug). */
  coveredByArea: number;
  /** Fraction of the sampled points (0–1) where this control is not the hit target. */
  covered: number;
  /** Fraction of this control's area outside the viewport (0–1). */
  offscreen: number;
};

export type LayoutSnapshot = {
  vw: number;
  vh: number;
  items: LayoutItem[];
  /** Largest <canvas>, if any. */
  canvas: { x: number; y: number; w: number; h: number } | null;
};

export const LAYOUT_PROBE = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const sel = 'button,a[href],[role=button],input:not([type=hidden]),select,textarea,[data-start],[data-touch],[onclick]';
  const label = (el) => {
    const t = String(el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').trim().replace(/\\s+/g, ' ').slice(0, 24);
    const id = el.id ? '#' + el.id : '';
    const c = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/)[0] : '';
    return (el.tagName.toLowerCase() + id + c + (t ? ' "' + t + '"' : '')).slice(0, 64);
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return null;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || parseFloat(s.opacity) < 0.05) return null;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return null;
    return r;
  };
  const fixedOf = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      // A control inside a scrolling list is reachable by scrolling, so being partly off screen is not a bug.
      if (n !== el && /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) return false;
      const p = cs.position;
      if (p === 'fixed' || p === 'absolute') return true;
    }
    return false;
  };
  const list = [];
  const index = new Map();
  for (const el of document.querySelectorAll(sel)) {
    const r = rectOf(el);
    if (!r) continue;
    index.set(el, list.length);
    list.push({ el, r });
  }
  const pts = [[.5, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]];
  const items = list.map(({ el, r }) => {
    let parent = -1;
    for (let n = el.parentElement; n; n = n.parentElement) { if (index.has(n)) { parent = index.get(n); break; } }
    let covered = 0, coveredBy = null, coveredByArea = 0;
    for (const [fx, fy] of pts) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
      const t = document.elementFromPoint(x, y);
      if (!t || t === el || el.contains(t) || t.contains(el)) continue;
      covered++;
      if (!coveredBy) {
        coveredBy = label(t);
        const tr = t.getBoundingClientRect();
        coveredByArea = (tr.width * tr.height) / (vw * vh);
      }
    }
    const vwArea = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    const area = r.width * r.height;
    return { label: label(el), x: r.left, y: r.top, w: r.width, h: r.height, fixed: fixedOf(el), parent, coveredBy, coveredByArea, covered: covered / pts.length, offscreen: area > 0 ? 1 - vwArea / area : 0 };
  });
  let canvas = null, best = 0;
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect();
    if (r.width * r.height > best) { best = r.width * r.height; canvas = { x: r.left, y: r.top, w: r.width, h: r.height }; }
  }
  return { vw, vh, items, canvas };
})()`;

export type LayoutFindings = { hard: string[]; warnings: string[] };

const MIN_OVERLAP = 0.35;
const MIN_COVERED = 0.6;
const MIN_OFFSCREEN = 0.35;
/** A control bigger than this share of the viewport is a full-screen layer, not a button. */
const BIG_LAYER = 0.55;
/** Small controls over the middle of the play area. */
const SMALL_CONTROL = 0.06;

function isAncestor(items: LayoutItem[], a: number, b: number) {
  for (let n = items[b].parent; n >= 0; n = items[n].parent) if (n === a) return true;
  return false;
}

function intersection(a: LayoutItem, b: { x: number; y: number; w: number; h: number }) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** `where` reads like "a landscape phone (844×390)" and is spliced into the sentence. */
export function analyzeLayout(snap: LayoutSnapshot | null, where: string): LayoutFindings {
  const out: LayoutFindings = { hard: [], warnings: [] };
  if (!snap || snap.items.length === 0) return out;
  const { items, vw, vh } = snap;
  const viewportArea = vw * vh;
  const seen = new Set<string>();
  const add = (list: string[], key: string, line: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push(line);
  };

  for (const item of items) {
    const layer = (item.w * item.h) / viewportArea;
    if (layer > BIG_LAYER) continue;
    if (item.covered >= MIN_COVERED && item.coveredBy && item.coveredByArea <= BIG_LAYER) {
      add(out.hard, `cover:${item.label}`, `On ${where} ${item.label} is covered by ${item.coveredBy} and cannot be tapped; move one of them (use a flex/grid layout or safe-area insets) so both stay reachable.`);
    }
    if (item.fixed && item.offscreen >= MIN_OFFSCREEN) {
      add(out.hard, `off:${item.label}`, `On ${where} ${item.label} is partly outside the screen (${Math.round(item.offscreen * 100)}% clipped); anchor it with env(safe-area-inset-*) and clamp() sizes so it stays fully visible.`);
    }
  }

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (isAncestor(items, i, j) || isAncestor(items, j, i)) continue;
      if ((a.w * a.h) / viewportArea > BIG_LAYER || (b.w * b.h) / viewportArea > BIG_LAYER) continue;
      const overlap = intersection(a, b);
      if (overlap <= 0) continue;
      const share = overlap / Math.min(a.w * a.h, b.w * b.h);
      if (share >= MIN_OVERLAP) {
        add(out.hard, `pair:${[a.label, b.label].sort().join("|")}`, `On ${where} ${a.label} and ${b.label} overlap by ${Math.round(share * 100)}%; space the controls apart (separate corners, a flex/grid container with gap, or smaller sizes under @media (max-height: 500px)) so each can be tapped on its own.`);
      }
    }
  }

  const c = snap.canvas;
  if (c) {
    const core = { x: c.x + c.w * 0.3, y: c.y + c.h * 0.3, w: c.w * 0.4, h: c.h * 0.4 };
    for (const item of items) {
      if ((item.w * item.h) / viewportArea > SMALL_CONTROL || !item.fixed) continue;
      // Text fields only live in menu/game-over panels, which are meant to cover the scene.
      if (/^(input|textarea|select)/.test(item.label)) continue;
      // Menu / game-over actions (retry, save, skip...) are meant to sit centred on their panel.
      if (/"[^"]*\b(try again|play again|run again|again|retry|restart|start|play|save|skip|continue|resume|menu|close|submit|ok)\b[^"]*"/i.test(item.label)) continue;
      if (intersection(item, core) > 0) {
        add(out.warnings, `core:${item.label}`, `On ${where} ${item.label} sits over the middle of the play area and may hide gameplay; keep the centre of the screen clear and dock controls to the edges.`);
      }
    }
  }
  out.hard = out.hard.slice(0, 3);
  out.warnings = out.warnings.slice(0, 2);
  return out;
}
