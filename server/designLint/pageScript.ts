/**
 * Runs inside the page being linted (via Runtime.evaluate) and returns a JSON string.
 *
 * The checks are our own compact implementation of the measurable "floor" gates that Hallmark's
 * sloplint (github.com/Nutlope/hallmark, MIT) flagged on real Amplify builds: horizontal scroll on
 * phones (gate 34), text contrast (40), focus-ring contrast (26a), text below 11-12 px (75) and
 * button labels that wrap (49a). No taste rules are included.
 */
export const DESIGN_PAGE_SCRIPT = `(() => {
  const vw = innerWidth;
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const rgba = (value) => {
    if (colorCache.has(value)) return colorCache.get(value);
    let out = null;
    try {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = "#010203";
      cx.fillStyle = value;
      if (cx.fillStyle === "#010203" && !/#010203|rgb\\(1, 2, 3\\)/i.test(value)) { colorCache.set(value, null); return null; }
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      out = { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch (e) { out = null; }
    colorCache.set(value, out);
    return out;
  };
  const over = (top, bottom) => {
    const a = top.a + bottom.a * (1 - top.a);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a,
      g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a,
      b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a,
      a,
    };
  };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  // Effective background behind an element: composite the ancestors' background colours. Null when a
  // gradient/image/video sits behind it, because the real pixels are unknown.
  const bgBehind = (el) => {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== "none") return null;
      const c = rgba(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.999) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  // True when a non-ancestor element (image, video, canvas, gradient or coloured overlay) is stacked under the text,
  // so the real pixels behind it are unknown and the ancestor-colour estimate would be wrong.
  const paintedBehind = (el) => {
    let r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight) { el.scrollIntoView({ block: "center", inline: "nearest" }); r = el.getBoundingClientRect(); }
    const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1), y = Math.min(Math.max(r.top + Math.min(r.height / 2, 40), 0), innerHeight - 1);
    const stack = document.elementsFromPoint(x, y);
    const at = stack.indexOf(el);
    if (at < 0) return true; // cannot tell what is behind it: do not judge
    for (const e of stack.slice(at + 1)) {
      if (e.contains(el) || el.contains(e)) continue;
      if (e === document.documentElement || e === document.body) continue;
      if (["IMG", "VIDEO", "CANVAS", "PICTURE", "SVG", "IFRAME"].includes(e.tagName.toUpperCase())) return true;
      const c = getComputedStyle(e);
      if (c.backgroundImage !== "none") return true;
      const bc = rgba(c.backgroundColor);
      if (bc && bc.a > 0.02) return true;
    }
    return false;
  };
  const label = (el) => {
    const cls = (el.getAttribute("class") || "").split(/\\s+/).filter(Boolean).slice(0, 2).join(".");
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    }
    return true;
  };
  const opacityOf = (el) => { let o = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 0; return o; };
  const out = { vw, scrollW: document.documentElement.scrollWidth, scrollable: true, overflow: [], small: [], contrast: [], focus: [], wrap: [] };

  // --- gate 34: horizontal scroll -------------------------------------------------------------
  const clip = (n) => { const o = getComputedStyle(n).overflowX; return o === "hidden" || o === "clip"; };
  out.scrollable = !(clip(document.documentElement) || clip(document.body));
  if (out.scrollW > vw + 1) {
    for (const el of document.body.querySelectorAll("*")) {
      if (out.overflow.length >= 5) break;
      const r = el.getBoundingClientRect();
      if (r.right <= vw + 1 || r.width < 1 || !shown(el)) continue;
      let inside = false;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o !== "visible") { inside = true; break; } }
      if (inside) continue;
      if (getComputedStyle(el).position === "fixed") continue;
      out.overflow.push({ sel: label(el), right: Math.round(r.right) });
    }
  }

  // --- gates 75 and 40: text size and contrast ----------------------------------------------------
  const seen = new Set();
  for (const el of document.body.querySelectorAll("*")) {
    if (["SCRIPT", "STYLE", "NOSCRIPT", "OPTION"].includes(el.tagName)) continue;
    let text = "";
    for (const n of el.childNodes) if (n.nodeType === 3) text += n.textContent;
    text = text.replace(/\\s+/g, " ").trim();
    if (!text || !/[\\p{L}\\p{N}]/u.test(text) || !shown(el)) continue;
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize);
    const key = label(el) + "|" + text.slice(0, 24);
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs < 12 && out.small.length < 12) out.small.push({ sel: label(el), fs: Math.round(fs * 10) / 10, text: text.slice(0, 40), len: text.length });
    const fg0 = rgba(cs.color);
    const bg = bgBehind(el);
    if (!fg0 || !bg || paintedBehind(el)) continue;
    const fg = over({ ...fg0, a: fg0.a * opacityOf(el) }, bg);
    const r = ratio(fg, bg);
    const large = fs >= 24 || (fs >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
    const need = large ? 3 : 4.5;
    if (r < need - 0.05 && out.contrast.length < 14) out.contrast.push({ sel: label(el), text: text.slice(0, 40), ratio: Math.round(r * 100) / 100, need, fg: hex(fg), bg: hex(bg) });
  }

  // --- gate 26a: keyboard focus indicator ---------------------------------------------------------
  const snap = (cs) => [cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.boxShadow, cs.backgroundColor, cs.borderColor, cs.color, cs.transform].join("|");
  const cands = Array.from(document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])')).filter(shown);
  const sigs = new Set();
  for (const el of cands) {
    if (out.focus.length >= 10) break;
    const sig = label(el);
    if (sigs.has(sig)) continue;
    sigs.add(sig);
    const before = snap(getComputedStyle(el));
    el.focus({ preventScroll: true });
    const cs = getComputedStyle(el);
    const after = snap(cs);
    const bg = bgBehind(el.parentElement || el);
    let ring = null, width = 0, kind = "none";
    if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) {
      kind = "outline";
      width = parseFloat(cs.outlineWidth);
      ring = cs.outlineStyle === "auto" ? "auto" : rgba(cs.outlineColor);
    } else if (cs.boxShadow && cs.boxShadow !== "none") {
      const first = cs.boxShadow.split(/,(?![^(]*\\))/)[0];
      const col = first.match(/(rgba?\\([^)]*\\)|oklch\\([^)]*\\)|oklab\\([^)]*\\)|color\\([^)]*\\)|#[0-9a-f]{3,8})/i);
      const nums = first.replace(col ? col[0] : "", "").match(/-?[\\d.]+px/g) || [];
      const spread = nums.length >= 4 ? parseFloat(nums[3]) : 0;
      if (col && (spread >= 1 || (nums.length >= 3 && parseFloat(nums[2]) === 0 && nums.length < 4 && parseFloat(nums[0]) === 0))) {
        kind = "ring"; width = Math.max(spread, 1); ring = rgba(col[0]);
      }
    }
    const changed = before !== after;
    if (ring === "auto") { /* browser default ring is a two-colour ring: always readable */ }
    else if (ring && bg) {
      const eff = over(ring, bg);
      const r = ratio(eff, bg);
      if (r < 3) out.focus.push({ sel: sig, ratio: Math.round(r * 100) / 100, kind, width, ring: hex(eff), bg: hex(bg) });
    } else if (!ring && !changed) {
      out.focus.push({ sel: sig, ratio: 0, kind: "none", width: 0, ring: "", bg: bg ? hex(bg) : "" });
    }
    el.blur();
  }

  // --- gate 49a: control labels that wrap ---------------------------------------------------------
  for (const el of document.querySelectorAll('button,a[href],[role="button"],[class*="btn"]')) {
    if (out.wrap.length >= 8) break;
    if (!shown(el)) continue;
    const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
    if (!text || text.length > 40) continue;
    // Stacked parts (logo + tagline, number + title) wrap on purpose: only judge controls made of inline content.
    let stacked = false;
    for (const c of el.querySelectorAll("*")) { const d = getComputedStyle(c).display; if (c.tagName.toLowerCase() !== "svg" && c.closest("svg") === null && d !== "inline" && d !== "none" && d !== "contents") { stacked = true; break; } }
    if (stacked) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 2).map((r) => Math.round(r.top / 4)));
    if (tops.size >= 2) out.wrap.push({ sel: label(el), text: text.slice(0, 40), lines: tops.size });
  }
  window.scrollTo(0, 0);
  return JSON.stringify(out);
})()`;
