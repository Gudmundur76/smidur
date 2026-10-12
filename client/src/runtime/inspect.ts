/**
 * Phase 70 — "Velja hluta": while the host has inspect mode on, the hovered element is outlined and a
 * click selects it instead of activating it. The frame posts a text-only descriptor (tag, text, classes,
 * ancestors, a few attributes) — never markup or form values.
 */
const PROTOCOL = "amplify:v1";
let active = false;
let overlay: HTMLDivElement | null = null;
let badge: HTMLDivElement | null = null;
let hovered: Element | null = null;
let getRoute: () => string = () => "/";

function post(message: Record<string, unknown>) {
  window.parent.postMessage({ protocol: PROTOCOL, ...message }, "*");
}

function ensureOverlay() {
  if (overlay) return;
  overlay = document.createElement("div");
  overlay.setAttribute("data-amplify-inspect", "");
  overlay.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #7dd3fc;background:rgba(125,211,252,0.12);border-radius:4px;transition:all 60ms ease-out;display:none";
  badge = document.createElement("div");
  badge.setAttribute("data-amplify-inspect", "");
  badge.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;font:600 11px/1.6 ui-monospace,monospace;color:#04131c;background:#7dd3fc;padding:1px 6px;border-radius:4px;display:none;max-width:60vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
  document.documentElement.append(overlay, badge);
}

function pickable(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  if (target.closest("[data-amplify-inspect]")) return null;
  // Inline SVG parts and spans are usually too small — climb to the nearest meaningful element.
  let element: Element | null = target;
  while (element && (element.tagName === "path" || element.tagName === "svg" || element.tagName === "g" || element.tagName === "use")) element = element.parentElement;
  if (!element || element === document.documentElement || element === document.body) return null;
  return element;
}

function classesOf(element: Element) {
  const value = typeof element.className === "string" ? element.className : element.getAttribute("class") ?? "";
  return value.split(/\s+/).filter(Boolean).slice(0, 12);
}

function shortName(element: Element) {
  const classes = classesOf(element).filter(name => !/[:[\]/]/.test(name)).slice(0, 2);
  return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${classes.map(name => `.${name}`).join("")}`;
}

function textOf(element: Element) {
  const text = (element as HTMLElement).innerText ?? element.textContent ?? "";
  return text.replace(/\s+/g, " ").trim().slice(0, 240);
}

export function describeElement(element: Element) {
  const ancestors: string[] = [];
  let parent = element.parentElement;
  while (parent && parent !== document.body && ancestors.length < 4) {
    if (/^(section|header|footer|nav|main|article|aside|form|ul|ol|dialog)$/.test(parent.tagName.toLowerCase()) || parent.id) ancestors.push(shortName(parent));
    parent = parent.parentElement;
  }
  const attributes: Record<string, string> = {};
  for (const key of ["alt", "aria-label", "href", "placeholder", "role", "type", "id"]) {
    const value = element.getAttribute(key);
    if (value && !(key === "href" && value.startsWith("javascript:"))) attributes[key] = value.slice(0, 160);
  }
  return { tag: element.tagName.toLowerCase(), text: textOf(element), classes: classesOf(element), ancestors, route: getRoute(), attributes };
}

function place(element: Element | null) {
  if (!overlay || !badge) return;
  if (!element) {
    overlay.style.display = "none";
    badge.style.display = "none";
    return;
  }
  const rect = element.getBoundingClientRect();
  overlay.style.display = "block";
  overlay.style.left = `${rect.left}px`;
  overlay.style.top = `${rect.top}px`;
  overlay.style.width = `${rect.width}px`;
  overlay.style.height = `${rect.height}px`;
  badge.textContent = shortName(element);
  badge.style.display = "block";
  badge.style.left = `${Math.max(4, rect.left)}px`;
  badge.style.top = `${rect.top > 22 ? rect.top - 20 : rect.bottom + 4}px`;
}

function onMove(event: MouseEvent) {
  const element = pickable(event.target);
  if (element === hovered) return;
  hovered = element;
  place(element);
}

function swallow(event: Event) {
  if (pickable(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function onClick(event: MouseEvent) {
  const element = pickable(event.target);
  if (!element) return;
  event.preventDefault();
  event.stopPropagation();
  post({ type: "amplify:select", selection: describeElement(element) });
  setInspect(false);
}

function onKey(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.preventDefault();
  post({ type: "amplify:select-cancel" });
  setInspect(false);
}

function onScroll() {
  place(hovered);
}

export function setInspect(on: boolean) {
  if (on === active) return;
  active = on;
  if (on) {
    ensureOverlay();
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("pointerdown", swallow, true);
    window.addEventListener("submit", swallow, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    document.documentElement.style.cursor = "crosshair";
  } else {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("mousedown", swallow, true);
    window.removeEventListener("pointerdown", swallow, true);
    window.removeEventListener("submit", swallow, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", onScroll, true);
    document.documentElement.style.cursor = "";
    hovered = null;
    place(null);
  }
}

export function configureInspect(routeGetter: () => string) {
  getRoute = routeGetter;
}
