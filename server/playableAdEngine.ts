/**
 * Playable ad that advertises the Amplify game engine itself.
 *
 * Flow (about 30 s): a one-sentence game idea is typed out -> a short "build" sequence -> the player
 * plays a 15 s 2D mini game (catch falling runes, dodge ice shards) -> end card with the CTA.
 *
 * Honesty: the mini game is a fixed example of what Amplify builds. It is NOT generated live inside
 * the ad (an ad cannot call a model: networks forbid network access). The ad says so on screen
 * ("Example build"). Everything is English, 2D, dark Nordic palette.
 */
import { CTA_GO_JS, validatePlayableAd, type PlayableCheck } from "./playableAd";

export type EngineAdInput = {
  clickUrl: string;
  /** Sentence typed in the intro. Keep it short and concrete. */
  prompt?: string;
  cta?: string;
  headline?: string;
};

const HEX_OK = (u: string) => {
  let url: URL;
  try { url = new URL(u); } catch { throw new Error("clickUrl must be an absolute URL"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("clickUrl must be http(s)");
  return url.toString();
};

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
function jsonForScript(v: unknown) {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

const CSS = `
:root{--moss:#1E2B1F;--bone:#E8E1D1;--ember:#E0622A;--glacier:#7FB7C9;--gold:#C9A24B}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%;overflow:hidden}
body{background:#0d130e;color:var(--bone);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;touch-action:none;user-select:none}
.scr{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:20px;text-align:center;background:radial-gradient(120% 90% at 50% 0%,#27402a 0%,var(--moss) 45%,#0d130e 100%)}
.scr.on{display:flex}
.tag{font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--gold)}
h1{margin:0;font-size:clamp(26px,8vw,40px);line-height:1.08;font-weight:800}
.box{width:100%;max-width:340px;min-height:112px;border:1px solid #E8E1D144;border-radius:14px;padding:14px;text-align:left;font-size:16px;line-height:1.4;background:#0006}
.caret{display:inline-block;width:2px;height:1em;background:var(--ember);vertical-align:-2px;animation:b 1s steps(1) infinite}@keyframes b{50%{opacity:0}}
.btn{background:var(--ember);color:#fff;border:0;border-radius:999px;padding:15px 36px;font:inherit;font-weight:800;font-size:18px;min-height:52px;box-shadow:0 6px 22px #0007;cursor:pointer}
.btn[disabled]{opacity:.35}
.steps{width:100%;max-width:320px;text-align:left;display:flex;flex-direction:column;gap:12px}
.st{display:flex;align-items:center;gap:10px;font-size:16px;opacity:.35;transition:opacity .3s}.st.on{opacity:1}
.dot{width:20px;height:20px;border-radius:50%;border:2px solid var(--glacier);flex:none;position:relative}.st.done .dot{background:var(--glacier)}.st.done .dot:after{content:"";position:absolute;left:5px;top:1px;width:5px;height:10px;border:solid var(--moss);border-width:0 2px 2px 0;transform:rotate(45deg)}
.bar{width:100%;max-width:320px;height:6px;border-radius:6px;background:#fff2;overflow:hidden}.bar i{display:block;height:100%;width:0;background:var(--ember)}
.note{font-size:11px;opacity:.55;max-width:300px}
#game{padding:0;gap:0;justify-content:flex-start;background:#0d130e}
canvas{display:block;width:100%;height:100%}
.hud{position:absolute;left:0;right:0;top:0;display:flex;justify-content:space-between;align-items:center;padding:10px 12px;font-weight:800;font-size:18px;pointer-events:none}
.hud b{color:var(--gold)}
#cta2{position:absolute;right:10px;bottom:10px;background:#0009;color:var(--bone);border:1px solid #E8E1D155;border-radius:999px;padding:9px 14px;font:inherit;font-size:13px;font-weight:700;min-height:40px}
#mute{position:absolute;bottom:10px;left:10px;z-index:3;background:#0005;color:var(--bone);border:1px solid #fff3;border-radius:999px;padding:6px 12px;font:inherit;font-size:12px}
.big{font-size:clamp(46px,16vw,84px);font-weight:900;color:var(--gold);line-height:1}
.pill{display:inline-block;border:1px solid var(--glacier);color:var(--glacier);border-radius:999px;padding:6px 14px;font-size:13px}
`;

const RUNTIME = String.raw`
${CTA_GO_JS}
(function(){
  var D=window.__AD, $=function(i){return document.getElementById(i)};
  var muted=false, audio=null;
  function beep(f,d,v){ if(muted) return; try{ audio=audio||new (window.AudioContext||window.webkitAudioContext)(); var o=audio.createOscillator(),g=audio.createGain(); o.type="triangle"; o.frequency.value=f; g.gain.value=v||.05; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime+d);}catch(e){} }
  function show(id){ var a=document.querySelectorAll(".scr"); for(var i=0;i<a.length;i++) a[i].classList.remove("on"); $(id).classList.add("on"); $("cta2").style.display=(id==="game"||id==="building")?"block":"none"; }
  function go(){ goTo(D.clickUrl); }
  $("cta").addEventListener("click",go); $("cta2").addEventListener("click",go); $("cta3").addEventListener("click",go);
  $("mute").addEventListener("click",function(e){ e.stopPropagation(); muted=!muted; this.textContent=muted?"Sound off":"Sound on"; });
  document.addEventListener("visibilitychange",function(){ if(audio&&audio.suspend){ if(document.hidden) audio.suspend(); else audio.resume(); } });

  // 1) typed prompt
  var txt=D.prompt, ti=0, typed=$("typed"), tbtn=$("buildBtn");
  (function type(){ if(ti<=txt.length){ typed.textContent=txt.slice(0,ti++); setTimeout(type,34+Math.random()*30); } else { tbtn.disabled=false; tbtn.textContent="Build it"; } })();
  tbtn.addEventListener("click",function(){ if(tbtn.disabled) return; beep(440,.08); startBuild(); });

  // 2) build sequence (an example, labelled as such)
  function startBuild(){
    show("building"); var rows=document.querySelectorAll(".st"), bar=$("bar").firstChild, k=0;
    function next(){ if(k>0){ rows[k-1].classList.remove("on"); rows[k-1].classList.add("done"); beep(520+k*60,.06); }
      if(k<rows.length){ rows[k].classList.add("on"); bar.style.width=Math.round((k+1)/rows.length*100)+"%"; k++; setTimeout(next,780); }
      else { setTimeout(function(){ show("game"); startGame(); },500); } }
    next();
  }

  // 3) the mini game: catch runes, dodge ice shards, 15 seconds
  var cv=$("cv"), cx=cv.getContext("2d"), W=0,H=0, score=0, lives=3, tleft=15, run=false, items=[], px=0.5, last=0, spawn=0, sparks=[], over=false;
  var RUNES=[[[.3,0,.3,1],[.3,.3,.8,0],[.3,.6,.8,.3]],[[.2,1,.2,0,.8,.3,.8,1]],[[.3,0,.3,1],[.3,.25,.75,.5,.3,.75]],[[.3,0,.3,1],[.3,.1,.8,.4],[.3,.4,.8,.7]],[[.25,0,.25,1],[.25,0,.75,.25,.25,.5,.8,1]],[[.75,.1,.3,.5,.75,.9]]];
  function size(){ var r=window.devicePixelRatio||1; W=window.innerWidth; H=window.innerHeight; cv.width=Math.round(W*r); cv.height=Math.round(H*r); cx.setTransform(r,0,0,r,0,0); }
  window.addEventListener("resize",size); size();
  function setX(e){ var t=(e.touches&&e.touches[0])||e; px=Math.max(.08,Math.min(.92,t.clientX/W)); }
  cv.addEventListener("pointerdown",setX); cv.addEventListener("pointermove",setX);
  cv.addEventListener("touchmove",function(e){ setX(e); e.preventDefault(); },{passive:false});
  function startGame(){ score=0; lives=3; tleft=15; items=[]; sparks=[]; run=true; over=false; spawn=0; last=performance.now(); requestAnimationFrame(loop); }
  function loop(t){
    if(!run) return; var dt=Math.min((t-last)/1000,.05); last=t; tleft-=dt; spawn-=dt;
    if(spawn<=0){ var bad=Math.random()<.28; items.push({x:.1+Math.random()*.8,y:-30,v:(150+Math.random()*90)*(1+(15-tleft)/30),bad:bad,r:(Math.random()*RUNES.length)|0,a:Math.random()*6}); spawn=.62-(15-tleft)*.018; }
    var bw=Math.max(64,W*.2), bx=px*W, by=H-90;
    for(var i=items.length-1;i>=0;i--){ var it=items[i]; it.y+=it.v*dt; it.a+=dt*2;
      if(it.y>by-18&&it.y<by+16&&Math.abs(it.x*W-bx)<bw/2+10){ items.splice(i,1);
        if(it.bad){ lives--; beep(130,.18,.08); burst(it.x*W,by,"#7FB7C9"); if(lives<=0){ finish(); return; } }
        else { score+=10; beep(700+Math.random()*300,.07); burst(it.x*W,by,"#C9A24B"); } }
      else if(it.y>H+30) items.splice(i,1); }
    for(var j=sparks.length-1;j>=0;j--){ var s=sparks[j]; s.x+=s.vx*dt; s.y+=s.vy*dt; s.vy+=500*dt; s.l-=dt; if(s.l<=0) sparks.splice(j,1); }
    if(tleft<=0){ finish(); return; }
    draw(bx,by,bw); requestAnimationFrame(loop);
  }
  function burst(x,y,c){ for(var i=0;i<10;i++) sparks.push({x:x,y:y,vx:(Math.random()-.5)*260,vy:-Math.random()*260,l:.5,c:c}); }
  function draw(bx,by,bw){
    var g=cx.createLinearGradient(0,0,0,H); g.addColorStop(0,"#16231a"); g.addColorStop(1,"#0a100b"); cx.fillStyle=g; cx.fillRect(0,0,W,H);
    cx.fillStyle="#1E2B1F"; cx.beginPath(); cx.moveTo(0,H); for(var x=0;x<=W;x+=20) cx.lineTo(x,H-60-Math.sin(x*.02)*14-Math.sin(x*.07)*5); cx.lineTo(W,H); cx.fill();
    for(var i=0;i<items.length;i++){ var it=items[i], X=it.x*W;
      if(it.bad){ cx.save(); cx.translate(X,it.y); cx.rotate(it.a); cx.fillStyle="#7FB7C9"; cx.beginPath(); cx.moveTo(0,-18); cx.lineTo(10,0); cx.lineTo(0,18); cx.lineTo(-10,0); cx.closePath(); cx.fill(); cx.restore(); }
      else { cx.save(); cx.translate(X-14,it.y-20); cx.shadowColor="#C9A24B"; cx.shadowBlur=14; cx.strokeStyle="#E8C46A"; cx.lineWidth=4; cx.lineCap="round"; cx.lineJoin="round";
        var rn=RUNES[it.r]; for(var q=0;q<rn.length;q++){ var pl=rn[q]; cx.beginPath(); cx.moveTo(pl[0]*28,pl[1]*40); for(var z=2;z<pl.length;z+=2) cx.lineTo(pl[z]*28,pl[z+1]*40); cx.stroke(); } cx.restore(); } }
    cx.fillStyle="#E0622A"; cx.beginPath(); cx.moveTo(bx-bw/2,by-6); cx.lineTo(bx+bw/2,by-6); cx.lineTo(bx+bw/2-14,by+16); cx.lineTo(bx-bw/2+14,by+16); cx.closePath(); cx.fill();
    cx.fillStyle="#E8E1D1"; cx.fillRect(bx-bw/2,by-9,bw,5);
    for(var k=0;k<sparks.length;k++){ var s=sparks[k]; cx.globalAlpha=Math.max(0,s.l*2); cx.fillStyle=s.c; cx.fillRect(s.x,s.y,4,4); } cx.globalAlpha=1;
    $("sc").textContent=score; $("tm").textContent=Math.max(0,Math.ceil(tleft))+"s"; $("lv").textContent=new Array(Math.max(lives,0)+1).join("\u2665 ");
  }
  function finish(){ if(over) return; over=true; run=false; beep(660,.12); setTimeout(function(){beep(880,.2)},150); $("fs").textContent=score; show("end"); }
  $("again").addEventListener("click",function(){ show("game"); startGame(); });
})();`;

export function buildEngineAd(input: EngineAdInput): string {
  const clickUrl = HEX_OK(input.clickUrl);
  const data = {
    clickUrl,
    prompt: (input.prompt ?? "A dark Nordic game where I catch falling runes with an ember bowl and dodge ice shards.").trim().slice(0, 140),
  };
  const headline = esc((input.headline ?? "Describe a game. Play it in minutes.").trim().slice(0, 60));
  const cta = esc((input.cta ?? "Build your own game").trim().slice(0, 24));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="ad.size" content="width=320,height=480">
<title>Amplify — describe a game, play it in minutes</title>
<style>${CSS}</style></head>
<body>
<button id="mute" type="button">Sound on</button>
<section id="intro" class="scr on">
  <div class="tag">Amplify · AI game studio</div>
  <h1>${headline}</h1>
  <div class="box"><span id="typed"></span><span class="caret"></span></div>
  <button id="buildBtn" class="btn" type="button" disabled>Writing…</button>
  <div class="note">Example build. The game you are about to play was made by Amplify from a sentence like this.</div>
</section>
<section id="building" class="scr">
  <div class="tag">Example build</div>
  <div class="steps">
    <div class="st"><span class="dot"></span>Writing the game design</div>
    <div class="st"><span class="dot"></span>Painting 2D art</div>
    <div class="st"><span class="dot"></span>Generating the code</div>
    <div class="st"><span class="dot"></span>Playtesting on desktop and phone</div>
  </div>
  <div class="bar" id="bar"><i></i></div>
</section>
<section id="game" class="scr">
  <canvas id="cv"></canvas>
  <div class="hud"><span>Runes <b id="sc">0</b></span><span id="lv"></span><span id="tm">15s</span></div>
</section>
<section id="end" class="scr">
  <div class="tag">Your score</div>
  <div class="big" id="fs">0</div>
  <div class="pill">Made by Amplify from one sentence</div>
  <button id="cta" class="btn" type="button">${cta}</button>
  <button id="again" type="button" style="background:none;border:0;color:#E8E1D1;opacity:.7;font:inherit;text-decoration:underline;min-height:44px">Play again</button>
  <div class="note">2D games for phone, web and Telegram. Describe it, play it, share it.</div>
  <button id="cta3" type="button" style="display:none"></button>
</section>
<button id="cta2" type="button" style="display:none">${cta}</button>
<script>window.__AD=${jsonForScript(data)};</script>
<script>${RUNTIME}</script>
</body></html>`;
}

export function validateEngineAd(html: string): PlayableCheck {
  return validatePlayableAd(html);
}
