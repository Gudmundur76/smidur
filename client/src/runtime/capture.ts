/**
 * Phase 71: DOM screenshot for website/app quality review. Built separately to /runtime/capture.js
 * and loaded by vendor.js only when the host asks for a screenshot of a non-canvas app, so normal
 * page loads never pay for it. modern-screenshot renders through an SVG foreignObject in this same
 * document — html2canvas needs a same-origin clone iframe, which the opaque sandbox forbids.
 */
import { createContext, domToCanvas } from "modern-screenshot";

const MAX_DATA_URL = 390_000;

/**
 * modern-screenshot computes UA default styles inside a helper iframe (srcdoc). In our opaque
 * sandbox that iframe gets its own origin and is unreachable, so hand it a same-document stand-in:
 * an `all: initial` shadow root — page CSS does not cross the shadow boundary, UA styles still apply.
 * Only `contentWindow.document.{createElement,createElementNS,body}`, `getComputedStyle` and
 * `remove()` are used by the library.
 */
function shadowSandbox(): HTMLIFrameElement {
  const host = document.createElement("div");
  host.setAttribute("data-amplify-inspect", "capture-sandbox");
  host.style.cssText = "all:initial;position:fixed;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;";
  document.documentElement.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const body = document.createElement("div");
  body.style.cssText = "all:initial";
  shadow.append(body);
  const fakeDocument = {
    createElement: (tag: string) => document.createElement(tag),
    createElementNS: (ns: string, tag: string) => document.createElementNS(ns, tag),
    body,
  };
  const fakeWindow = { document: fakeDocument, getComputedStyle: (el: Element, pseudo?: string | null) => window.getComputedStyle(el, pseudo) };
  return { contentWindow: fakeWindow, remove: () => host.remove() } as unknown as HTMLIFrameElement;
}

async function render() {
  const width = Math.max(320, Math.min(window.innerWidth || 1280, 1440));
  const height = Math.min(Math.max(document.documentElement.scrollHeight, window.innerHeight || 800), 2000);
  const target = document.getElementById("root") ?? document.body;
  const context = await createContext(target, {
    width,
    height,
    scale: Math.min(1, 960 / width),
    backgroundColor: getComputedStyle(document.body).backgroundColor || "#ffffff",
    timeout: 4000,
    // Fonts are already same-origin runtime files; embedding them would need fetch (blocked by CSP).
    font: false,
    filter: node => !(node instanceof Element && node.hasAttribute("data-amplify-inspect")),
    fetch: { placeholderImage: "data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==" },
  });
  context.sandbox = shadowSandbox();
  return domToCanvas(context);
}

function encode(canvas: HTMLCanvasElement) {
  for (const quality of [0.7, 0.55, 0.4, 0.3]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= MAX_DATA_URL) return url;
  }
  const half = document.createElement("canvas");
  half.width = Math.max(1, Math.round(canvas.width / 2));
  half.height = Math.max(1, Math.round(canvas.height / 2));
  half.getContext("2d")?.drawImage(canvas, 0, 0, half.width, half.height);
  return half.toDataURL("image/jpeg", 0.5);
}

async function capture(): Promise<string> {
  return encode(await render());
}

(globalThis as { __amplifyCapture?: () => Promise<string> }).__amplifyCapture = capture;
