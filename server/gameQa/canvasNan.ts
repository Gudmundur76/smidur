/**
 * Canvas NaN trap: a 2D canvas call with a NaN coordinate does not throw, it silently draws nothing.
 * That is how a hero or an obstacle becomes invisible when a helper result is read with the wrong field names
 * (box.y where the helper returns top). The probe counts such calls so the QA can name the bug instead of
 * only reporting "the player is not visible".
 */
export type NanInfo = { count: number; last: number; now: number; by: Record<string, number>; sample: string };

/** Injected right after the main probe (window.__qa already exists). Cheap: a few NaN comparisons per call. */
export const NAN_TRAP = `(() => {
  try {
    const P = window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype;
    if (!P || !window.__qa) return;
    const nan = (window.__qa.nan = { count: 0, last: 0, by: {}, sample: "" });
    const bad = (name, args) => {
      nan.count++; nan.last = performance.now(); nan.by[name] = (nan.by[name] || 0) + 1;
      if (!nan.sample) { try { nan.sample = name + "(" + Array.prototype.map.call(args, x => (typeof x === "number" ? String(x) : "obj")).join(", ") + ")"; } catch (e) {} }
    };
    const di = P.drawImage;
    P.drawImage = function (img, a, b, c, d, e, f, g, h) { if (a !== a || b !== b || c !== c || d !== d || e !== e || f !== f || g !== g || h !== h) bad("drawImage", arguments); return di.apply(this, arguments); };
    const fr = P.fillRect;
    P.fillRect = function (a, b, c, d) { if (a !== a || b !== b || c !== c || d !== d) bad("fillRect", arguments); return fr.apply(this, arguments); };
    const ar = P.arc;
    P.arc = function (a, b, c) { if (a !== a || b !== b || c !== c) bad("arc", arguments); return ar.apply(this, arguments); };
    const ft = P.fillText;
    P.fillText = function (t, a, b) { if (a !== a || b !== b) bad("fillText", arguments); return ft.apply(this, arguments); };
  } catch (e) {}
})();`;

/** Evaluated in the page after the play phase. */
export const NAN_READ = `(() => { const n = window.__qa && window.__qa.nan; return n ? { count: n.count, last: n.last, by: n.by, sample: n.sample, now: performance.now() } : null; })()`;

/** A hard finding only when the calls are numerous and still happening at the end (a few NaN frames while an image loads are normal). */
export function analyzeNanDraws(info: NanInfo | null | undefined, where: string): string | null {
  if (!info || !(info.count >= 60)) return null;
  if (!(info.now - info.last <= 2_500)) return null;
  const top = Object.entries(info.by ?? {}).sort((a, b) => b[1] - a[1])[0];
  return `On ${where} the game made ${info.count} canvas calls with NaN coordinates (mostly ${top?.[0] ?? "drawImage"}, e.g. ${String(info.sample ?? "").slice(0, 90)}); whatever is drawn that way silently never appears. Usually a helper result is read with the wrong field names (for example box.y where the helper returns top) or a size is divided by an image that has not loaded. Find the value that is NaN or undefined and fix it so the hero, enemies and obstacles really draw.`.slice(0, 520);
}
