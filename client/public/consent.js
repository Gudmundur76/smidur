/* Amplify cookie/consent banner. No third-party code. Choice is stored in localStorage ("amp_consent").
 * Today Amplify sets only strictly necessary storage (sign-in, language, security) and no analytics or ads.
 * If optional analytics are ever added, they MUST wait for window.ampConsent.allowed("analytics") or the
 * "amp-consent" event. Not shown inside iframes, Telegram Mini Apps, /tg/ or /share/ pages (Telegram rules: no cookies/banners). */
(function () {
  try {
    if (window.top !== window.self) return;
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) return;
    if (location.pathname.indexOf("/tg/") === 0) return;
    if (location.pathname.indexOf("/share/") === 0) return; // full-screen games/apps: banner covered the lobby; only necessary storage is used there
  } catch (e) { return; }
  var KEY = "amp_consent", VERSION = 1;
  function read() { try { var v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && v.v === VERSION ? v : null; } catch (e) { return null; } }
  function save(analytics) {
    var v = { v: VERSION, analytics: !!analytics, at: new Date().toISOString() };
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent("amp-consent", { detail: v })); } catch (e) {}
    return v;
  }
  window.ampConsent = {
    allowed: function (cat) { var c = read(); return cat === "necessary" ? true : !!(c && c[cat]); },
    open: function () { show(true); },
  };
  var saved = ""; try { saved = localStorage.getItem("amplify.lang") || ""; } catch (e) {}
  var is = (saved || document.documentElement.lang || "").toLowerCase().indexOf("is") === 0;
  var T = is
    ? { t: "Vafrakökur og geymsla", b: "Amplify notar aðeins nauðsynlega geymslu (innskráning, tungumál, öryggi). Við notum engar auglýsinga- eða rakningarkökur. Ef við bætum við valkvæðri greiningu í framtíðinni notum við hana aðeins með þínu samþykki.", a: "Samþykkja allt", r: "Aðeins nauðsynlegt", m: "Persónuvernd", l: "/personuvernd" }
    : { t: "Cookies & storage", b: "Amplify only uses strictly necessary storage (sign-in, language, security). We use no advertising or tracking cookies. If we add optional analytics in the future, it will only run with your consent.", a: "Accept all", r: "Necessary only", m: "Privacy policy", l: "/privacy" };
  var root;
  function show(force) {
    if (!force && read()) return;
    if (root) return;
    var st = document.createElement("style");
    st.textContent = "#amp-cc{position:fixed;left:16px;right:16px;bottom:16px;max-width:560px;margin:0 auto;z-index:2147483000;background:#1E2B1F;color:#E8E1D1;border:1px solid rgba(232,225,209,.22);border-radius:14px;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.55);font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}#amp-cc h2{margin:0 0 6px;font-size:15px;font-weight:600}#amp-cc p{margin:0 0 12px;opacity:.9}#amp-cc a{color:#7FB7C9}#amp-cc .r{display:flex;gap:8px;flex-wrap:wrap}#amp-cc button{cursor:pointer;border-radius:10px;padding:9px 14px;font:inherit;font-weight:600;border:1px solid rgba(232,225,209,.35);background:transparent;color:#E8E1D1}#amp-cc button.p{background:#E0622A;border-color:#E0622A;color:#fff}#amp-cc button:focus-visible{outline:2px solid #C9A24B;outline-offset:2px}@media(max-width:600px){#amp-cc{left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom));padding:12px 14px;font-size:13px;line-height:1.4;border-radius:12px}#amp-cc h2{font-size:14px;margin-bottom:4px}#amp-cc p{margin-bottom:10px}#amp-cc .r{flex-wrap:nowrap}#amp-cc button{flex:1;min-height:44px;padding:8px 10px}}";
    document.head.appendChild(st);
    root = document.createElement("div");
    root.id = "amp-cc"; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", T.t);
    root.innerHTML = "<h2></h2><p></p><div class='r'><button class='p' data-a='1'></button><button data-a='0'></button></div>";
    root.querySelector("h2").textContent = T.t;
    var p = root.querySelector("p"); p.textContent = T.b + " ";
    var a = document.createElement("a"); a.href = T.l; a.textContent = T.m; p.appendChild(a);
    var bs = root.querySelectorAll("button"); bs[0].textContent = T.a; bs[1].textContent = T.r;
    root.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-a]"); if (!b) return;
      save(b.getAttribute("data-a") === "1"); root.remove(); root = null;
    });
    document.body.appendChild(root);
  }
  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("[data-cookie-settings]");
    if (el) { e.preventDefault(); show(true); }
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { show(false); });
  else show(false);
})();
