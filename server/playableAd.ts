/**
 * Playable ads (interactive ads) for products.
 *
 * Produces ONE self-contained HTML file (no external requests) that an ad network can host:
 * a "spin to win" wheel with the product in the centre, an end card and a call-to-action.
 * The click-through goes through a runtime adapter that supports the common networks:
 *   - MRAID 2/3 (AppLovin, Unity Ads, Mintegral, ...): mraid.open(url)
 *   - Meta:   FbPlayableAd.onCTAClick()
 *   - Google: ExitApi.exit()
 *   - TikTok: window.openAppStore()
 *   - fallback (web preview): window.open(url)
 * We never ship mraid.js ourselves (Meta forbids it; the other SDKs inject it).
 * Audio stays muted until the first touch. Ad copy is English (international buyers).
 */
import sharp from "sharp";

export type PlayableAdInput = {
  brand: string;
  product: string;
  headline?: string;
  /** 4..8 short prize labels, e.g. "10% OFF". */
  prizes: string[];
  /** Index of the prize the wheel lands on (the win is predetermined, like every spin-to-win ad). */
  winIndex?: number;
  cta?: string;
  clickUrl: string;
  /** data: URI of the product image (use productImageDataUri()). */
  imageDataUri?: string;
  colors?: { bg?: string; accent?: string; ink?: string; wheel?: string[] };
};

export const PLAYABLE_MAX_BYTES = 5 * 1024 * 1024;
export const PLAYABLE_TARGET_BYTES = 2 * 1024 * 1024;

const HEX = /^#[0-9a-fA-F]{6}$/;

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** JSON that is safe inside an inline <script>. */
function jsonForScript(v: unknown) {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function normalizePlayableInput(input: PlayableAdInput) {
  const prizes = input.prizes.map((p) => p.trim().slice(0, 14)).filter(Boolean).slice(0, 8);
  if (prizes.length < 4) throw new Error("A playable ad needs 4–8 prizes");
  let url: URL;
  try { url = new URL(input.clickUrl); } catch { throw new Error("clickUrl must be an absolute URL"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("clickUrl must be http(s)");
  const c = input.colors ?? {};
  const pick = (v: string | undefined, d: string) => (v && HEX.test(v) ? v : d);
  const wheel = (c.wheel ?? []).filter((x) => HEX.test(x));
  return {
    brand: input.brand.trim().slice(0, 40) || "Brand",
    product: input.product.trim().slice(0, 60) || "Product",
    headline: (input.headline ?? "Spin to win a reward").trim().slice(0, 60),
    prizes,
    winIndex: Math.min(Math.max(Math.floor(input.winIndex ?? 0), 0), prizes.length - 1),
    cta: (input.cta ?? "Claim reward").trim().slice(0, 24),
    clickUrl: url.toString(),
    image: input.imageDataUri && input.imageDataUri.startsWith("data:image/") ? input.imageDataUri : "",
    bg: pick(c.bg, "#1E2B1F"),
    accent: pick(c.accent, "#E0622A"),
    ink: pick(c.ink, "#E8E1D1"),
    wheel: wheel.length >= 2 ? wheel : ["#2c3d2e", "#E0622A", "#3a5240", "#C9A24B"],
  };
}

/** Downscale a product photo into a small data URI so the ad stays far below the 5 MB cap. */
export async function productImageDataUri(buf: Buffer, size = 320): Promise<string> {
  const out = await sharp(buf).resize(size, size, { fit: "cover" }).webp({ quality: 80 }).toBuffer();
  return `data:image/webp;base64,${out.toString("base64")}`;
}

/** Click-through adapter shared by every playable ad we generate (see header comment for the networks). */
export const CTA_GO_JS = String.raw`
function goTo(url){
  try{ if(window.mraid&&mraid.open){ mraid.open(url); return; } }catch(e){}
  try{ if(window.FbPlayableAd&&FbPlayableAd.onCTAClick){ FbPlayableAd.onCTAClick(); return; } }catch(e){}
  try{ if(window.ExitApi&&ExitApi.exit){ ExitApi.exit(); return; } }catch(e){}
  try{ if(typeof window.openAppStore==="function"){ window.openAppStore(); return; } }catch(e){}
  window.open(url,"_blank");
}`;

const RUNTIME = String.raw`
${CTA_GO_JS}
(function(){
  var D=window.__AD, $=function(i){return document.getElementById(i)};
  var cv=$("w"), cx=cv.getContext("2d"), N=D.prizes.length, rot=0, spun=false, done=false, audio=null, muted=false;
  var img=null; if(D.image){img=new Image(); img.src=D.image;}
  function size(){var s=Math.min(window.innerWidth*0.86, window.innerHeight*0.5, 420); var r=window.devicePixelRatio||1; cv.style.width=cv.style.height=s+"px"; cv.width=cv.height=Math.round(s*r); draw();}
  function draw(){
    var W=cv.width, R=W/2, a=Math.PI*2/N; cx.clearRect(0,0,W,W); cx.save(); cx.translate(R,R); cx.rotate(rot);
    for(var i=0;i<N;i++){
      cx.beginPath(); cx.moveTo(0,0); cx.arc(0,0,R*0.96,i*a,(i+1)*a); cx.closePath();
      cx.fillStyle=D.wheel[i%D.wheel.length]; cx.fill(); cx.strokeStyle=D.ink; cx.globalAlpha=.25; cx.lineWidth=W*.004; cx.stroke(); cx.globalAlpha=1;
      cx.save(); cx.rotate(i*a+a/2); cx.fillStyle=D.ink; cx.textAlign="right"; cx.textBaseline="middle";
      var fs=Math.round(W*0.06); cx.font="700 "+fs+"px system-ui,sans-serif"; while(cx.measureText(D.prizes[i]).width>R*0.6&&fs>W*0.03){fs-=1; cx.font="700 "+fs+"px system-ui,sans-serif";} cx.fillText(D.prizes[i],R*0.86,0); cx.restore();
    }
    cx.restore();
    cx.beginPath(); cx.arc(R,R,R*0.2,0,Math.PI*2); cx.fillStyle=D.bg; cx.fill(); cx.lineWidth=W*.012; cx.strokeStyle=D.accent; cx.stroke();
    if(img&&img.complete&&img.naturalWidth){cx.save(); cx.beginPath(); cx.arc(R,R,R*0.17,0,Math.PI*2); cx.clip(); cx.drawImage(img,R-R*.17,R-R*.17,R*.34,R*.34); cx.restore();}
  }
  if(img) img.onload=draw;
  function beep(f,d){ if(muted) return; try{ audio=audio||new (window.AudioContext||window.webkitAudioContext)(); var o=audio.createOscillator(),g=audio.createGain(); o.frequency.value=f; g.gain.value=.05; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime+d);}catch(e){} }
  function ready(cb){ try{ if(window.mraid&&mraid.getState&&mraid.getState()==="loading"){ mraid.addEventListener("ready",cb); return;} }catch(e){} cb(); }
  function go(){ goTo(D.clickUrl); }
  function spin(){
    if(spun) return; spun=true; $("hint").style.opacity=0; beep(440,.08);
    var a=Math.PI*2/N, target=-(D.winIndex*a+a/2)-Math.PI/2; // pointer at top
    var from=rot, turns=5, end=target-turns*Math.PI*2, t0=null, dur=4200;
    (function f(t){ if(t0===null)t0=t; var p=Math.min((t-t0)/dur,1), e=1-Math.pow(1-p,4); rot=from+(end-from)*e; draw();
      if(Math.floor(p*24)!==Math.floor(((t-16-t0)/dur)*24)) beep(300+p*200,.02);
      if(p<1) requestAnimationFrame(f); else finish(); })(performance.now());
  }
  function finish(){ done=true; beep(660,.12); setTimeout(function(){beep(880,.18)},140); $("prize").textContent=D.prizes[D.winIndex]; $("end").classList.add("on"); }
  $("spin").addEventListener("click",spin); cv.addEventListener("click",spin);
  $("cta").addEventListener("click",go); $("cta2").addEventListener("click",go);
  $("mute").addEventListener("click",function(){muted=!muted; this.textContent=muted?"Sound off":"Sound on";});
  window.addEventListener("resize",size);
  document.addEventListener("visibilitychange",function(){ if(document.hidden&&audio&&audio.suspend) audio.suspend(); else if(audio&&audio.resume) audio.resume(); });
  ready(function(){ size(); try{ if(window.mraid&&mraid.isViewable&&!mraid.isViewable()) mraid.addEventListener("viewableChange",function(v){}); }catch(e){} });
})();`;

const CSS = `
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:12px;touch-action:manipulation}
.brand{font-size:12px;letter-spacing:.18em;text-transform:uppercase;opacity:.7}
h1{margin:0;font-size:clamp(22px,6vw,34px);line-height:1.1;font-weight:800}
.wrap{position:relative}.ptr{position:absolute;left:50%;top:-6px;transform:translateX(-50%);width:0;height:0;border-left:13px solid transparent;border-right:13px solid transparent;border-top:24px solid var(--accent);z-index:2;filter:drop-shadow(0 2px 3px #0008)}
canvas{display:block;border-radius:50%;box-shadow:0 10px 40px #0007}
button{font:inherit;cursor:pointer}.btn{background:var(--accent);color:#fff;border:0;border-radius:999px;padding:15px 38px;font-weight:800;font-size:18px;min-height:52px;box-shadow:0 6px 20px #0006}
#hint{font-size:13px;opacity:.75;transition:opacity .3s}
#mute{position:absolute;top:10px;right:10px;background:#0004;color:var(--ink);border:1px solid #fff3;border-radius:999px;padding:6px 12px;font-size:12px}
#end{position:absolute;inset:0;background:#000b;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px}#end.on{display:flex}
#end .big{font-size:clamp(40px,14vw,76px);font-weight:900;color:var(--accent);line-height:1}#end p{margin:0;font-size:16px;opacity:.9}
.small{position:absolute;bottom:10px;left:0;right:0;font-size:11px;opacity:.5}`;

export function buildPlayableAd(input: PlayableAdInput): string {
  const d = normalizePlayableInput(input);
  const data = {
    prizes: d.prizes, winIndex: d.winIndex, clickUrl: d.clickUrl, image: d.image,
    bg: d.bg, accent: d.accent, ink: d.ink, wheel: d.wheel,
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="ad.size" content="width=320,height=480">
<title>${esc(d.brand)} — ${esc(d.product)}</title>
<style>:root{--bg:${d.bg};--accent:${d.accent};--ink:${d.ink}}${CSS}</style></head>
<body>
<button id="mute" type="button">Sound on</button>
<div class="brand">${esc(d.brand)}</div>
<h1>${esc(d.headline)}</h1>
<div class="wrap"><div class="ptr"></div><canvas id="w" width="300" height="300"></canvas></div>
<button id="spin" class="btn" type="button">Spin</button>
<div id="hint">Tap to spin · ${esc(d.product)}</div>
<div id="end"><div class="brand">You won</div><div class="big" id="prize"></div><p>${esc(d.product)} · ${esc(d.brand)}</p><button id="cta" class="btn" type="button">${esc(d.cta)}</button></div>
<button id="cta2" type="button" class="small" style="background:none;border:0;color:inherit">${esc(d.brand)}</button>
<script>window.__AD=${jsonForScript(data)};</script>
<script>${RUNTIME}</script>
</body></html>`;
}

export type PlayableCheck = { ok: boolean; bytes: number; errors: string[]; warnings: string[] };

/** Checks every network requires: size, no external loads, no network calls, a working click-through. */
export function validatePlayableAd(html: string): PlayableCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > PLAYABLE_MAX_BYTES) errors.push(`File is ${(bytes / 1048576).toFixed(2)} MB; networks cap at about 5 MB`);
  else if (bytes > PLAYABLE_TARGET_BYTES) warnings.push(`File is ${(bytes / 1048576).toFixed(2)} MB; aim for under 2 MB for fast load`);
  if (/<script\b[^>]*\ssrc=/i.test(html)) errors.push("External <script src> found");
  if (/<link\b[^>]*\shref=/i.test(html)) errors.push("External <link href> found");
  if (/<(img|iframe|video|audio|source)\b[^>]*\ssrc=["']?https?:/i.test(html)) errors.push("External media src found");
  if (/url\(\s*["']?https?:/i.test(html)) errors.push("External CSS url() found");
  if (/\b(fetch|XMLHttpRequest|WebSocket|sendBeacon)\b/.test(html)) errors.push("Network API used (ads must work offline)");
  if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(html)) errors.push("Storage API used (not allowed in ad webviews)");
  if (/<script\b[^>]*mraid\.js/i.test(html)) errors.push("Do not bundle mraid.js (Meta rejects it; other SDKs inject it)");
  if (!/mraid\.open/.test(html) || !/FbPlayableAd/.test(html) || !/ExitApi/.test(html) || !/openAppStore/.test(html)) {
    errors.push("Missing click-through adapter for one or more networks");
  }
  if (!/name="viewport"/.test(html)) errors.push("Missing viewport meta");
  return { ok: errors.length === 0, bytes, errors, warnings };
}
