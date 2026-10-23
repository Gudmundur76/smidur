/** Touch-control legibility check (phone viewport). Finding the shoot/jump button must be easy — Moss Warden's FIRE was a faint 80px ring. */
export type TouchButtonInfo = { name: string; w: number; h: number; opacity: number; bgAlpha: number; borderPx: number; bottomGap: number; text: string };
export const TOUCH_PROBE = `(() => {
  const out = [];
  for (const el of Array.from(document.querySelectorAll('[data-touch]'))) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (r.width < 4 || r.height < 4 || cs.visibility === 'hidden' || cs.display === 'none') continue;
    const m = /rgba?\\(([^)]+)\\)/.exec(cs.backgroundColor || ''); const parts = m ? m[1].split(',').map(s => parseFloat(s)) : [];
    const bgAlpha = parts.length >= 4 ? parts[3] : (parts.length === 3 ? 1 : 0);
    let op = 1; for (let n = el; n && n !== document.body; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity || '1');
    out.push({ name: el.dataset.touch || '', w: Math.round(r.width), h: Math.round(r.height), opacity: op, bgAlpha, borderPx: parseFloat(cs.borderTopWidth) || 0, bottomGap: Math.round(innerHeight - r.bottom), text: (el.textContent || '').trim().slice(0, 12) });
  }
  return out;
})()`;
const PRIMARY = /^(fire|shoot|attack|jump|dash|action|use|a|b)$/i;
export const TOUCH_LIMITS = { minButton: 44, minPrimary: 64, minVisible: 0.55 };
export function analyzeTouchControls(buttons: TouchButtonInfo[] | null | undefined): string[] {
  const list = (buttons ?? []).filter(b => b && Number.isFinite(b.w));
  if (!list.length) return [];
  const warnings: string[] = [];
  const small = list.filter(b => Math.min(b.w, b.h) < TOUCH_LIMITS.minButton);
  if (small.length) warnings.push(`Touch buttons are too small to hit reliably (${small.slice(0, 3).map(b => `${b.name} ${b.w}×${b.h}px`).join(", ")}); make every button at least ${TOUCH_LIMITS.minButton}px.`);
  const primaries = list.filter(b => PRIMARY.test(b.name));
  const biggest = primaries.sort((a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h))[0];
  if (primaries.length && biggest && Math.min(biggest.w, biggest.h) < TOUCH_LIMITS.minPrimary) warnings.push(`The main action button (${biggest.name}) is only ${biggest.w}×${biggest.h}px; make it at least ${TOUCH_LIMITS.minPrimary}px and the largest button on screen.`);
  const faint = list.filter(b => b.opacity * Math.max(b.bgAlpha, b.borderPx >= 2 ? 0.6 : 0.3) < TOUCH_LIMITS.minVisible);
  if (faint.length >= Math.ceil(list.length / 2)) warnings.push("Touch buttons are faint (transparent fill and thin border); use a solid, high-contrast fill so the shoot/jump button is easy to find, and make it the accent colour.");
  const all = list.length;
  if (primaries.length && all > 1 && biggest && list.some(b => !PRIMARY.test(b.name) && Math.min(b.w, b.h) > Math.min(biggest.w, biggest.h) + 8)) warnings.push(`The main action button (${biggest.name}) should be at least as large as the movement buttons.`);
  return warnings;
}
