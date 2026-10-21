/**
 * Product showcase playable ad: pick a colour, tap hotspots on the product to read features, then CTA.
 * 2D only. The product artwork is an SVG supplied by the advertiser (or a PNG data URI); the SVG marks
 * recolourable parts with class="tint". Single file, no network calls, shared click adapter.
 */
import sharp from "sharp";
import { CTA_GO_JS, validatePlayableAd, type PlayableCheck } from "./playableAd";

export type ProductAdInput = {
  brand: string;
  product: string;
  clickUrl: string;
  /** Inline SVG markup (viewBox required). Parts with class="tint" take the chosen colour. Omit when every colour has an image. */
  svg?: string;
  /** With `image` (see photoDataUri) the swatch swaps the photo; otherwise it tints the SVG. */
  colors: { name: string; hex: string; image?: string }[];
  /** x/y are percentages of the product box. */
  features: { label: string; text: string; x: number; y: number }[];
  price?: string;
  cta?: string;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

function cleanSvg(svg: string): string {
  if (!/^\s*<svg[\s>]/i.test(svg) || !/viewBox=/i.test(svg)) throw new Error("svg must start with <svg> and have a viewBox");
  if (/<script|<foreignObject|\son\w+\s*=|javascript:|href\s*=\s*["']?https?:/i.test(svg)) throw new Error("svg contains unsafe content");
  return svg;
}
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** Resize a product photo (PNG/JPEG/WebP buffer) to a small WebP data URI. Keeps the whole product (no crop). */
export async function photoDataUri(buf: Buffer, maxSide = 640): Promise<string> {
  const out = await sharp(buf).rotate().resize(maxSide, maxSide, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  return `data:image/webp;base64,${out.toString("base64")}`;
}

function url(u: string) {
  let x: URL; try { x = new URL(u); } catch { throw new Error("clickUrl must be an absolute URL"); }
  if (x.protocol !== "https:" && x.protocol !== "http:") throw new Error("clickUrl must be http(s)");
  return x.toString();
}

const CSS = `
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%;overflow:hidden}
body{background:#0d130e;color:#E8E1D1;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;user-select:none}
#app{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;gap:10px;padding:16px 16px 14px;background:radial-gradient(110% 80% at 50% 25%,#2a3f2d 0%,#1E2B1F 50%,#0d130e 100%)}
.tag{font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#C9A24B;margin-top:4px}
h1{margin:0;font-size:clamp(22px,7vw,32px);text-align:center;line-height:1.1;font-weight:800}
#stage{position:relative;width:100%;max-width:320px;flex:1;min-height:0;display:flex;align-items:center;justify-content:center}
#prod{position:relative;width:100%;aspect-ratio:1/1;max-height:100%;transition:transform .25s}
#prod svg,#prod img{width:100%;height:100%;display:block;object-fit:contain;filter:drop-shadow(0 18px 24px #000a)}
.tint{transition:fill .25s}
.hs{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:0;background:transparent;padding:0}
.hs i{position:absolute;inset:11px;border-radius:50%;background:#E0622A;box-shadow:0 0 0 0 #E0622Acc;animation:p 1.8s infinite}.hs.seen i{background:#7FB7C9;animation:none}
@keyframes p{70%{box-shadow:0 0 0 14px #E0622A00}100%{box-shadow:0 0 0 0 #E0622A00}}
#info{min-height:64px;width:100%;max-width:340px;border:1px solid #E8E1D133;border-radius:12px;background:#0007;padding:10px 12px;font-size:14px;line-height:1.35;text-align:left}
#info b{color:#C9A24B}
#sw{display:flex;gap:12px}.sw{width:40px;height:40px;border-radius:50%;border:3px solid transparent;padding:0;outline:1px solid #fff4}.sw.on{border-color:#E8E1D1}
#cname{font-size:13px;opacity:.8;min-height:18px}
.btn{background:#E0622A;color:#fff;border:0;border-radius:999px;padding:14px 34px;font:inherit;font-weight:800;font-size:17px;min-height:50px;box-shadow:0 6px 22px #0007}
#prog{font-size:12px;opacity:.7}
#mute{position:absolute;left:10px;bottom:10px;background:#0005;color:#E8E1D1;border:1px solid #fff3;border-radius:999px;padding:6px 12px;font:inherit;font-size:12px}
`;

const RUNTIME = String.raw`
${CTA_GO_JS}
(function(){
  var D=window.__AD, $=function(i){return document.getElementById(i)}, seen={}, n=0, audio=null, muted=false;
  function beep(f){ if(muted) return; try{ audio=audio||new (window.AudioContext||window.webkitAudioContext)(); var o=audio.createOscillator(),g=audio.createGain(); o.type="triangle"; o.frequency.value=f; g.gain.value=.04; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime+.07);}catch(e){} }
  $("mute").addEventListener("click",function(){ muted=!muted; this.textContent=muted?"Sound off":"Sound on"; });
  document.addEventListener("visibilitychange",function(){ if(audio&&audio.suspend){ if(document.hidden) audio.suspend(); else audio.resume(); } });
  function tint(hex){ var t=document.querySelectorAll("#prod .tint"); for(var i=0;i<t.length;i++) t[i].style.fill=hex; }
  var sw=$("sw");
  D.colors.forEach(function(c,i){ var b=document.createElement("button"); b.className="sw"+(i===0?" on":""); b.style.background=c.hex; b.setAttribute("aria-label",c.name);
    b.addEventListener("click",function(){ var a=sw.children; for(var k=0;k<a.length;k++) a[k].classList.remove("on"); b.classList.add("on"); if(c.image){ $("pimg").src=c.image; } else { tint(c.hex); } $("cname").textContent=c.name; beep(420+i*90); });
    sw.appendChild(b); });
  if(!D.colors[0].image) tint(D.colors[0].hex); $("cname").textContent=D.colors[0].name;
  D.features.forEach(function(f,i){ var h=document.createElement("button"); h.className="hs"; h.style.left=f.x+"%"; h.style.top=f.y+"%"; h.setAttribute("aria-label",f.label); h.innerHTML="<i></i>";
    h.addEventListener("click",function(){ h.classList.add("seen"); if(!seen[i]){ seen[i]=1; n++; } $("info").innerHTML="<b>"+f.label+"</b><br>"+f.text; $("prog").textContent=n+" of "+D.features.length+" features seen"; beep(600+i*80); });
    $("prod").appendChild(h); });
  $("cta").addEventListener("click",function(){ goTo(D.clickUrl); });
  var st=$("stage"); st.addEventListener("pointermove",function(e){ var r=st.getBoundingClientRect(); var dx=(e.clientX-r.left)/r.width-.5; $("prod").style.transform="perspective(600px) rotateY("+(dx*14)+"deg)"; });
  st.addEventListener("pointerleave",function(){ $("prod").style.transform=""; });
})();`;

export function buildProductAd(input: ProductAdInput): string {
  if (input.colors.some((c) => c.image !== undefined && !IMG.test(c.image))) throw new Error("colour images must be png/jpeg/webp data URIs");
  const photoMode = input.colors.length > 0 && input.colors.every((c) => c.image);
  if (input.colors.some((c) => c.image) && !photoMode) throw new Error("give every colour an image, or none");
  if (!photoMode && !input.svg) throw new Error("svg is required unless every colour has an image");
  const art = photoMode ? '<img id="pimg" alt="" src="' + input.colors[0].image + '">' : cleanSvg(input.svg!);
  const clickUrl = url(input.clickUrl);
  if (!input.colors.length || input.colors.length > 5) throw new Error("1 to 5 colours");
  if (!input.features.length || input.features.length > 4) throw new Error("1 to 4 features");
  const hex = /^#[0-9a-fA-F]{6}$/;
  if (input.colors.some((c) => !hex.test(c.hex))) throw new Error("colours must be #RRGGBB");
  const data = {
    clickUrl,
    colors: input.colors.map((c) => ({ name: c.name.slice(0, 24), hex: c.hex, image: photoMode ? c.image : undefined })),
    features: input.features.map((f) => ({
      label: esc(f.label.slice(0, 28)), text: esc(f.text.slice(0, 120)),
      x: Math.min(95, Math.max(5, Number(f.x) || 50)), y: Math.min(95, Math.max(5, Number(f.y) || 50)),
    })),
  };
  const cta = esc((input.cta ?? "Get yours").slice(0, 24));
  const price = input.price ? ` · ${esc(input.price.slice(0, 16))}` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="ad.size" content="width=320,height=480">
<title>${esc(input.brand)} ${esc(input.product)}</title>
<style>${CSS}</style></head>
<body><div id="app">
<div class="tag">${esc(input.brand)}</div>
<h1>${esc(input.product)}${price}</h1>
<div id="stage"><div id="prod">${art}</div></div>
<div id="cname"></div><div id="sw"></div>
<div id="info">Tap the glowing dots to explore.</div>
<div id="prog">0 of ${data.features.length} features seen</div>
<button id="cta" class="btn" type="button">${cta}</button>
<button id="mute" type="button">Sound on</button>
</div>
<script>window.__AD=${json(data)};</script>
<script>${RUNTIME}</script>
</body></html>`;
}

export function validateProductAd(html: string): PlayableCheck {
  return validatePlayableAd(html);
}
