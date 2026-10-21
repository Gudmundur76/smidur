/**
 * Playable ad from a REAL built game. The game's own standalone export is inlined (scripts, assets, fonts) and
 * run inside a sandboxed iframe: no network (CSP), in-memory storage, assets served from an embedded map.
 * Around it sits a thin ad shell: tap-to-play, a countdown, a persistent CTA and an end card.
 * Nothing in the game is faked: what the viewer plays is the actual game.
 */
import sharp from "sharp";
import { strFromU8 } from "fflate";
import { CTA_GO_JS, PLAYABLE_MAX_BYTES, type PlayableCheck } from "./playableAd";

export type GameAdInput = {
  title: string;
  tagline?: string;
  clickUrl: string;
  cta?: string;
  seconds?: number;
  accent?: string;
  /** Files of the game's static export (index.html, runtime/*.js, assets/*, fonts/*). */
  files: Record<string, Uint8Array>;
};
export type GameAdResult = { html: string; bytes: number; warnings: string[]; notes: string[]; level: number };

const SEP = "\u2063";
const HEX = /^#[0-9a-fA-F]{6}$/;
const TARGET = 4_600_000; // leaves headroom under the 5 MB cap
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const MIME: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", json: "application/json", woff2: "font/woff2", woff: "font/woff", svg: "image/svg+xml", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav" };
const ext = (n: string) => n.split(".").pop()!.toLowerCase();
const dataUri = (mime: string, b: Uint8Array) => `data:${mime};base64,${Buffer.from(b).toString("base64")}`;
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

async function encodeImage(name: string, buf: Uint8Array, level: number): Promise<{ mime: string; bytes: Uint8Array }> {
  const e = ext(name);
  const mime = MIME[e] ?? "application/octet-stream";
  const isImg = e === "png" || e === "jpg" || e === "jpeg" || e === "webp";
  if (!isImg || level === 0) return { mime, bytes: buf };
  if (e === "webp" && level < 2) return { mime, bytes: buf };
  // Never resize: atlas JSON files hold pixel coordinates. Only re-encode.
  const out = await sharp(Buffer.from(buf)).webp({ quality: level >= 2 ? 68 : 85, effort: 4 }).toBuffer();
  return out.length < buf.length ? { mime: "image/webp", bytes: out } : { mime, bytes: buf };
}

function gameDocument(index: string, files: Record<string, Uint8Array>, assets: Record<string, string>, fonts: Record<string, string>): string {
  let html = index;
  // Network-free CSP; scripts are inline.
  html = html.replace(/<meta[^>]+Content-Security-Policy[^>]*>/i, "");
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; base-uri 'none'; frame-src 'none'; object-src 'none'">`;
  const hide = `<style>[data-online-host],[data-online-code],[data-online-join],[data-online]{display:none!important}</style>`;
  const shim = `<script>(function(){
window.__AMP_PLAYABLE=true;
var A=${jsonForScript(assets)};
function map(u){var m=/(?:^|\\/)assets\\/([^\\/?#]+)/.exec(String(u&&u.url||u));return m&&A[decodeURIComponent(m[1])]||null}
var F=window.fetch;window.fetch=function(u,o){var d=map(u);return d?F.call(window,d,o):Promise.reject(new TypeError("offline"))};
var D=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src");
Object.defineProperty(HTMLImageElement.prototype,"src",{configurable:true,get:D.get,set:function(v){D.set.call(this,map(v)||v)}});
var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){if((k==="src"||k==="href")&&typeof v==="string"){var d=map(v);if(d)v=d}return sa.call(this,k,v)};
function mem(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null},setItem:function(k,v){s[k]=String(v)},removeItem:function(k){delete s[k]},clear:function(){s={}},key:function(i){return Object.keys(s)[i]||null},get length(){return Object.keys(s).length}}}
try{Object.defineProperty(window,"localStorage",{value:mem(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true})}catch(e){}
})();</script>`;
  html = html.replace(/<head([^>]*)>/i, (m) => m + csp + hide + shim);
  // Inline runtime scripts.
  html = html.replace(/<script\b[^>]*\ssrc="([^"]+)"[^>]*><\/script>/gi, (m, src: string) => {
    const f = files[src.split("?")[0]];
    return f ? `<script>${strFromU8(f).replace(/<\/script/gi, "<\\/script")}</script>` : "";
  });
  // Fonts referenced from CSS.
  html = html.replace(/url\((["']?)(?:\.\/)?fonts\/([A-Za-z0-9_.-]+)\1\)/g, (m, _q, name: string) => (fonts[name] ? `url(${fonts[name]})` : "url(data:,)"));
  html = html.replace(/<link\b[^>]*\shref="(?!data:)[^"]*"[^>]*>/gi, "");
  return html;
}

const CSS = `*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%;overflow:hidden;background:#0b0f0c;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#E8E1D1}
#g{position:fixed;inset:0;width:100%;height:100%;border:0;background:#0b0f0c}
.ov{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;background:radial-gradient(120% 90% at 50% 30%,#1E2B1Fee,#0b0f0cf5)}.ov.on{display:flex}
.ov h1{margin:0;font-size:clamp(28px,8vw,46px);line-height:1.05;font-weight:900}.ov p{margin:0;font-size:16px;opacity:.85;max-width:30ch}.eyebrow{font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:var(--a)}
.btn{background:var(--a);color:#fff;border:0;border-radius:999px;padding:16px 40px;font:inherit;font-weight:800;font-size:19px;min-height:54px;cursor:pointer;box-shadow:0 8px 28px #0008}
.ghost{background:transparent;border:1px solid #E8E1D155;color:#E8E1D1;border-radius:999px;padding:10px 22px;font:inherit;font-size:15px;min-height:44px;cursor:pointer}
#hud{position:fixed;left:0;right:0;top:0;display:none;z-index:5;pointer-events:none}#hud.on{display:block}
#bar{height:4px;background:#ffffff22}#bar i{display:block;height:100%;width:0;background:var(--a)}
#top{position:absolute;top:10px;right:10px;pointer-events:auto;background:var(--a);color:#fff;border:0;border-radius:999px;padding:9px 16px;font:inherit;font-weight:800;font-size:14px;min-height:40px;box-shadow:0 4px 16px #0007;cursor:pointer}
#load{font-size:13px;opacity:.7}#load.done{display:none}`;

const RUNTIME = String.raw`
${CTA_GO_JS}
(function(){
  var D=window.__AD,$=function(i){return document.getElementById(i)},started=false,over=false,loaded=false;
  function ready(cb){try{if(window.mraid&&mraid.getState&&mraid.getState()==="loading"){mraid.addEventListener("ready",cb);return}}catch(e){}cb()}
  function go(){goTo(D.clickUrl)}
  function unesc(s){return s.split("${SEP}").join("")}
  function boot(){
    var src=unesc($("gp").textContent);
    var f=$("g"); f.onload=function(){loaded=true;$("load").className="done";$("play").disabled=false;$("play").textContent="Tap to play"};
    f.srcdoc=src;
  }
  function tick(t0){
    function f(t){ if(over) return; var p=Math.min((t-t0)/(D.seconds*1000),1); $("bar").firstChild.style.width=(p*100)+"%";
      if(p>=1){over=true;$("hud").className="";$("end").className="ov on";return} requestAnimationFrame(f)}
    requestAnimationFrame(f);
  }
  $("play").addEventListener("click",function(){ if(started||!loaded) return; started=true; $("intro").className="ov"; $("hud").className="on"; try{$("g").contentWindow.focus()}catch(e){} tick(performance.now()) });
  $("top").addEventListener("click",go); $("cta2").addEventListener("click",go);
  $("again").addEventListener("click",function(){over=false;$("end").className="ov";$("bar").firstChild.style.width="0";tick(performance.now())});
  ready(function(){boot()});
})();`;

/** A small blurred-friendly backdrop for the intro: the game's largest non-atlas image, downscaled. */
async function posterFor(files: Record<string, Uint8Array>): Promise<string> {
  const names = Object.keys(files).filter((k) => k.startsWith("assets/") && /\.(jpe?g|png|webp)$/i.test(k));
  const atlas = (k: string) => `assets/${k.slice(7).replace(/\.[a-z0-9]+$/i, "")}`;
  const cands = names
    .filter((k) => !Object.keys(files).some((o) => o !== k && o.startsWith(atlas(k)) && o.endsWith(".json")))
    .filter((k) => files[k].length > 30_000)
    .sort((a, b) => files[b].length - files[a].length);
  if (!cands.length) return "";
  try {
    const out = await sharp(Buffer.from(files[cands[0]])).resize({ width: 540, withoutEnlargement: true }).webp({ quality: 55 }).toBuffer();
    return out.length < 60_000 ? dataUri("image/webp", out) : "";
  } catch { return ""; }
}

export async function buildGameAd(input: GameAdInput): Promise<GameAdResult> {
  let url: URL;
  try { url = new URL(input.clickUrl); } catch { throw new Error("clickUrl must be an absolute URL"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("clickUrl must be http(s)");
  const indexBuf = input.files["index.html"];
  if (!indexBuf) throw new Error("export has no index.html");
  const index = strFromU8(indexBuf);
  const seconds = Math.min(Math.max(Math.floor(input.seconds ?? 25), 10), 60);
  const accent = input.accent && HEX.test(input.accent) ? input.accent : "#E0622A";
  const title = input.title.trim().slice(0, 60) || "Game";
  const tagline = (input.tagline ?? "Play it right here. No download.").trim().slice(0, 80);
  const cta = (input.cta ?? "Play free").trim().slice(0, 24);
  const notes: string[] = [];
  const poster = await posterFor(input.files);

  const assetNames = Object.keys(input.files).filter((k) => k.startsWith("assets/")).map((k) => k.slice(7));
  const fontNames = Object.keys(input.files).filter((k) => k.startsWith("fonts/")).map((k) => k.slice(6));
  let best: { html: string; level: number } | null = null;
  let last: { html: string; level: number } | null = null;
  for (let level = 0; level <= 3; level++) {
    const assets: Record<string, string> = {};
    for (const n of assetNames) {
      const enc = await encodeImage(n, input.files["assets/" + n], level);
      assets[n] = dataUri(enc.mime, enc.bytes);
    }
    const fonts: Record<string, string> = {};
    if (level < 3) for (const n of fontNames) fonts[n] = dataUri(MIME[ext(n)] ?? "font/woff2", input.files["fonts/" + n]);
    const doc = gameDocument(index, input.files, assets, fonts);
    if (doc.includes(SEP)) throw new Error("game source contains a reserved character");
    const payload = doc.replace(/<\/script/gi, `<${SEP}/script`).replace(/<!--/g, `<${SEP}!--`);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>${esc(title)}</title><style>:root{--a:${accent}}${CSS}</style></head><body>
<iframe id="g" title="${esc(title)}" sandbox="allow-scripts" allow="autoplay"></iframe>
<div id="hud"><div id="bar"><i></i></div><button id="top" type="button">${esc(cta)} ›</button></div>
<div id="intro" class="ov on"${poster ? ` style="background-image:linear-gradient(#0b0f0cb8,#0b0f0cee),url(${poster});background-size:cover;background-position:center"` : ""}><div class="eyebrow">Playable preview</div><h1>${esc(title)}</h1><p>${esc(tagline)}</p><button id="play" class="btn" type="button" disabled>Loading…</button><div id="load">Loading game…</div></div>
<div id="end" class="ov"><div class="eyebrow">${seconds}s preview over</div><h1>${esc(title)}</h1><p>Like it? Play the full game.</p><button id="cta2" class="btn" type="button">${esc(cta)}</button><button id="again" class="ghost" type="button">Keep playing</button></div>
<script type="text/plain" id="gp">${payload}</script>
<script>window.__AD=${jsonForScript({ clickUrl: url.toString(), seconds })};${RUNTIME}</script>
</body></html>`;
    last = { html, level };
    if (Buffer.byteLength(html) <= TARGET) { best = last; break; }
  }
  const chosen = best ?? last!;
  if (chosen.level > 0) notes.push(`images re-encoded to WebP (level ${chosen.level}) to fit the size cap`);
  if (chosen.level === 3) notes.push("fonts dropped to fit the size cap; text uses fallback fonts");
  const bytes = Buffer.byteLength(chosen.html);
  const warnings: string[] = [];
  if (bytes > PLAYABLE_MAX_BYTES) throw new Error(`Game is too large for a playable ad (${(bytes / 1048576).toFixed(1)} MB after compression; cap is 5 MB)`);
  if (bytes > 3_000_000) warnings.push(`File is ${(bytes / 1048576).toFixed(1)} MB. Some networks (for example Meta) prefer under 2 MB; check each network's current limit.`);
  return { html: chosen.html, bytes, warnings, notes, level: chosen.level };
}

/** The shell is checked like any playable; the embedded game is checked for what the runtime actually blocks. */
export function validateGameAd(html: string): PlayableCheck {
  const errors: string[] = [];
  const start = html.indexOf('<script type="text/plain" id="gp">');
  const end = html.indexOf("</script>", start);
  const shell = start >= 0 ? html.slice(0, start) + html.slice(end + 9) : html;
  const payload = start >= 0 ? html.slice(start, end) : "";
  const bytes = Buffer.byteLength(html);
  if (bytes > PLAYABLE_MAX_BYTES) errors.push("Over the 5 MB cap");
  if (/<script\b[^>]*\ssrc=/i.test(html)) errors.push("External <script src> found");
  if (/<link\b[^>]*\shref=(?!["']?data:)/i.test(html)) errors.push("External <link href> found");
  if (/\b(fetch|XMLHttpRequest|WebSocket|sendBeacon)\b/.test(shell)) errors.push("Ad shell uses a network API");
  if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(shell)) errors.push("Ad shell uses a storage API");
  if (!/default-src 'none'/.test(payload) || !/connect-src data: blob:/.test(payload)) errors.push("Game document has no network-blocking CSP");
  if (!/sandbox="allow-scripts"/.test(shell)) errors.push("Game iframe is not sandboxed");
  if (!/mraid\.open/.test(shell) || !/FbPlayableAd/.test(shell) || !/ExitApi/.test(shell) || !/openAppStore/.test(shell)) errors.push("Missing click-through adapter for one or more networks");
  if (!/name="viewport"/.test(shell)) errors.push("Missing viewport meta");
  return { ok: errors.length === 0, bytes, errors, warnings: [] };
}
