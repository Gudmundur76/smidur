/**
 * Web score reporting for published games. Fire-and-forget postMessage to the host page (amplify.is/share),
 * which sends it to the server. Scores are self-reported (see server/gameScores.ts). No-op outside a frame
 * (itch.io builds, exports) and when nothing is listening.
 */
const PROTOCOL = "amplify:v1";
let lastSent = -1;
let timer: number | null = null;
let queued: { score: number; nick?: string } | null = null;
function framed() {
  try { return window.parent !== window; } catch { return false; }
}
function flush() {
  timer = null;
  const item = queued;
  queued = null;
  if (!item || !framed()) return;
  lastSent = item.score;
  try { window.parent.postMessage({ protocol: PROTOCOL, type: "amplify:score", payload: { score: item.score, nick: item.nick } }, "*"); } catch { /* host gone */ }
}
/** Report a finished run. Debounced (2.5 s trailing) and only sends scores above the last one sent. */
export function submitScore(score: number, options: { nick?: string } = {}) {
  const value = Math.floor(Number(score));
  if (!Number.isFinite(value) || value <= 0 || value <= lastSent) return;
  if (queued && queued.score >= value) return;
  queued = { score: value, nick: typeof options.nick === "string" ? options.nick.slice(0, 16) : undefined };
  if (timer === null) timer = window.setTimeout(flush, 2500);
}
