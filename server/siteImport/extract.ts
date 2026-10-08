import { HTMLElement, NodeType, parse } from "node-html-parser";
import type { SiteBlock, SiteForm, SiteImage } from "./types";

/**
 * Extracts the visible content of one HTML page for the site importer (Phase 34).
 * Scripts, styles, templates, SVG, iframes and hidden elements are dropped so text a visitor cannot
 * see (a common prompt-injection vector) never reaches the model. Everything returned is plain text.
 */
export type PageExtract = {
  title: string;
  description: string;
  siteName: string;
  lang: string;
  generator?: string;
  main: SiteBlock[];
  header: SiteBlock[];
  footer: SiteBlock[];
  nav: Array<{ label: string; url: string }>;
  links: string[];
  forms: SiteForm[];
  images: SiteImage[];
  emails: string[];
  phones: string[];
  addresses: string[];
  social: Array<{ network: string; url: string }>;
  colors: Map<string, number>;
  fonts: Map<string, number>;
  words: number;
};

const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "object", "embed", "canvas", "video", "audio", "map", "head", "link", "meta", "select", "option", "input", "textarea", "form-hidden"]);
const BLOCK_SELECTOR = "h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,button,ul,ol,table,section,article,div,header,footer,nav,main,aside";
const SOCIAL_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)(x|twitter)\.com$/, "X"],
  [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, "YouTube"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
];

export function cleanText(value: string, max = 1200) {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[\u00a0\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
function attr(el: HTMLElement, name: string) {
  return el.getAttribute(name) ?? "";
}
function isHidden(el: HTMLElement) {
  if (el.hasAttribute("hidden") || attr(el, "aria-hidden") === "true" || attr(el, "type") === "hidden") return true;
  const style = attr(el, "style").toLowerCase().replace(/\s+/g, "");
  if (/display:none|visibility:hidden|font-size:0(px)?(;|$)|clip:rect\(0/.test(style)) return true;
  const className = attr(el, "class").toLowerCase();
  // Only classes that are hidden at every breakpoint (not responsive utilities such as "hidden md:block").
  return /(^|\s)(sr-only|visually-hidden|screen-reader-text|is-hidden)(\s|$)/.test(className);
}
function absoluteUrl(href: string, base: URL): URL | null {
  const value = href.trim();
  if (!value || value.startsWith("#") || /^(javascript|data|vbscript|blob|file):/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
export function sameSite(a: string, b: string) {
  return a.replace(/^www\./, "") === b.replace(/^www\./, "");
}

/** Prefer the largest variant (srcset, Wix/Squarespace transformations) of an image. */
export function upgradeImageUrl(url: URL): URL {
  const next = new URL(url.toString());
  if (next.hostname === "static.wixstatic.com") {
    const match = next.pathname.match(/^(\/media\/[^/]+)\/v1\//);
    if (match) {
      next.pathname = match[1];
      next.search = "";
    }
  } else if (/(^|\.)squarespace-cdn\.com$/.test(next.hostname)) {
    next.searchParams.set("format", "2500w");
  }
  next.hash = "";
  // "~" and "%7E" are the same character; normalise so duplicates (e.g. og:image) collapse.
  next.pathname = next.pathname.replace(/%7E/gi, "~");
  return next;
}
function largestFromSrcset(srcset: string, base: URL): URL | null {
  let best: { url: URL; size: number } | null = null;
  for (const candidate of srcset.split(/,\s+(?=\S)/)) {
    const [href, descriptor = "1x"] = candidate.trim().split(/\s+/);
    const url = href ? absoluteUrl(href, base) : null;
    if (!url) continue;
    const size = Number.parseFloat(descriptor) * (descriptor.endsWith("x") ? 1000 : 1);
    if (!best || size > best.size) best = { url, size };
  }
  return best?.url ?? null;
}
function toHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")).join("")}`;
}
/** Saturated, mid-luminance colours make useful brand hints; greys, near-white and near-black do not. */
export function isBrandColor(hex: string) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * lightness - 1));
  return saturation >= 0.25 && lightness >= 0.12 && lightness <= 0.88;
}
const COLOR_DECLARATION = /(?:^|[;{\s])(?:color|background-color|background|border-color|fill|stroke|--[a-z0-9-]*(?:brand|primary|accent|main|theme)[a-z0-9-]*)\s*:\s*([^;{}]{1,200})/gi;
function collectColors(css: string, weight: number, into: Map<string, number>) {
  for (const declaration of css.matchAll(COLOR_DECLARATION)) {
    const value = declaration[1];
    for (const hex of value.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
      const raw = hex[1].toLowerCase();
      const full = raw.length === 3 ? raw.split("").map(c => c + c).join("") : raw;
      into.set(`#${full}`, (into.get(`#${full}`) ?? 0) + weight);
    }
    for (const rgb of value.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) {
      const hex = toHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]));
      into.set(hex, (into.get(hex) ?? 0) + weight);
    }
  }
}
const GENERIC_FONTS = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "-apple-system", "blinkmacsystemfont", "inherit", "initial", "unset", "ui-sans-serif", "ui-serif", "ui-monospace", "segoe ui", "arial", "helvetica", "helvetica neue", "roboto", "emoji", "apple color emoji", "segoe ui emoji", "noto color emoji", "times new roman", "georgia", "courier new", "helveticaneue"]);
export function normalizeFontName(raw: string): string | null {
  const first = raw.split(",")[0]?.trim().replace(/^['"]|['"]$/g, "").trim() ?? "";
  if (!first || first.startsWith("var(") || first.length > 60) return null;
  const base = first.toLowerCase().replace(/w0\d.*$/, "").replace(/([-_ ](lt|v\d+|roman|light|bold|regular|medium|book|std|pro|thin|black|italic|\d{2,3})\b.*)$/, "").replace(/[-_ ]+$/, "").trim();
  if (!base || base.length < 3 || GENERIC_FONTS.has(base) || /^(wf_|wfont|madefor|icon|fa-|font ?awesome|material)/.test(base)) return null;
  return base.split(/[-_ ]+/).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
function collectFonts(css: string, weight: number, into: Map<string, number>) {
  for (const match of css.matchAll(/font-family\s*:\s*([^;{}]{1,200})/gi)) {
    const name = normalizeFontName(match[1]);
    if (name) into.set(name, (into.get(name) ?? 0) + weight);
  }
}

function blockTag(tag: string): SiteBlock["kind"] | null {
  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") return tag;
  if (tag === "h5" || tag === "h6") return "h4";
  if (tag === "p" || tag === "figcaption") return "p";
  if (tag === "blockquote") return "quote";
  return null;
}
function isCta(el: HTMLElement) {
  const signature = `${attr(el, "class")} ${attr(el, "role")} ${attr(el, "data-testid")}`.toLowerCase();
  return /button|btn|cta/.test(signature);
}
function fieldLabel(field: HTMLElement, root: HTMLElement) {
  const id = attr(field, "id");
  const explicit = id ? root.querySelector(`label[for="${id.replace(/["\\]/g, "")}"]`) : null;
  const wrapping = field.closest("label");
  const candidates = [attr(field, "aria-label"), explicit?.text ?? "", wrapping && wrapping !== field ? wrapping.text : "", attr(field, "placeholder"), attr(field, "title"), attr(field, "name")];
  for (const candidate of candidates) {
    const text = cleanText(candidate, 120).replace(/[*:]+$/, "").trim();
    if (text.length >= 2) return text;
  }
  return null;
}
function extractForms(root: HTMLElement): SiteForm[] {
  const forms: SiteForm[] = [];
  for (const form of root.querySelectorAll("form").slice(0, 4)) {
    if (isHidden(form)) continue;
    const fields: SiteForm["fields"] = [];
    for (const field of form.querySelectorAll("input,textarea,select")) {
      const tag = field.rawTagName.toLowerCase();
      const type = tag === "input" ? (attr(field, "type") || "text").toLowerCase() : tag;
      if (["hidden", "submit", "button", "image", "reset", "file", "password", "search"].includes(type) || isHidden(field)) continue;
      const label = fieldLabel(field, root);
      if (!label || fields.some(existing => existing.label === label)) continue;
      fields.push({ label, type: type.slice(0, 24), required: field.hasAttribute("required") || attr(field, "aria-required") === "true" });
      if (fields.length >= 16) break;
    }
    if (!fields.length) continue;
    const submitEl = form.querySelector('button[type="submit"],input[type="submit"]') ?? form.querySelector("button");
    const submit = submitEl ? cleanText(submitEl.rawTagName.toLowerCase() === "input" ? attr(submitEl, "value") : submitEl.text, 60) : "";
    forms.push({ fields, ...(submit ? { submit } : {}) });
  }
  return forms;
}

const PHONE_PATTERN = /(?:s[ií]mi|tel(?:ephone)?|phone|gsm|farsími|s\.)\s*[:.]?\s*((?:\+354[\s-]?)?[4-8]\d{2}[\s-]?\d{4})\b/gi;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,200}\.[A-Za-z]{2,24}\b/g;
const EMAIL_EXACT = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,200}\.[a-z]{2,24}$/;
const ADDRESS_PATTERN = /[A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+(?:\s[a-záðéíóúýþæö]+)?\s\d{1,4}[a-zA-Z]?\b.{0,40}?\b\d{3}\s[A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+/;

export function extractPage(html: string, pageUrl: URL): PageExtract {
  const root = parse(html, { comment: false, blockTextElements: { script: true, noscript: true, style: true, pre: true } });
  const colors = new Map<string, number>();
  const fonts = new Map<string, number>();
  for (const style of root.querySelectorAll("style")) {
    const css = style.text.slice(0, 600_000);
    collectColors(css, 1, colors);
    collectFonts(css, 1, fonts);
  }
  for (const link of root.querySelectorAll('link[href*="fonts.googleapis.com"]')) {
    for (const family of attr(link, "href").matchAll(/family=([^&:;]+)/g)) {
      const name = normalizeFontName(decodeURIComponent(family[1].replace(/\+/g, " ")));
      if (name) fonts.set(name, (fonts.get(name) ?? 0) + 20);
    }
  }
  const meta = (selector: string) => cleanText(root.querySelector(selector)?.getAttribute("content") ?? "", 400);
  const themeColor = meta('meta[name="theme-color"]').toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(themeColor)) colors.set(themeColor, (colors.get(themeColor) ?? 0) + 40);
  const title = cleanText(root.querySelector("title")?.text ?? "", 200) || meta('meta[property="og:title"]');
  const description = meta('meta[name="description"]') || meta('meta[property="og:description"]');
  const siteName = meta('meta[property="og:site_name"]');
  const lang = cleanText(root.querySelector("html")?.getAttribute("lang") ?? "", 12);
  const generator = meta('meta[name="generator"]').slice(0, 80) || undefined;
  const ogImage = meta('meta[property="og:image"]');

  const main: SiteBlock[] = [];
  const header: SiteBlock[] = [];
  const footer: SiteBlock[] = [];
  const nav: PageExtract["nav"] = [];
  const links: string[] = [];
  const images: SiteImage[] = [];
  const social: PageExtract["social"] = [];
  const pagePath = pageUrl.pathname;
  type Region = "main" | "header" | "footer" | "nav";
  const seen = new Set<string>();
  const push = (region: Region, block: SiteBlock) => {
    const key = `${region}:${block.kind}:${block.text}`;
    if (seen.has(key) || block.text.length < 2) return;
    seen.add(key);
    const target = region === "header" || region === "nav" ? header : region === "footer" ? footer : main;
    const cap = region === "main" ? 160 : region === "footer" ? 40 : 20;
    if (target.length < cap) target.push(block);
  };
  const addImage = (url: URL | null, alt: string, region: Region, el: HTMLElement | null, bonus = 0) => {
    if (!url || /\.svg($|\?)/i.test(url.pathname) || /format=svg/i.test(url.search)) return;
    const upgraded = upgradeImageUrl(url);
    const width = Number.parseInt(el ? attr(el, "width") : "", 10) || undefined;
    const height = Number.parseInt(el ? attr(el, "height") : "", 10) || undefined;
    if ((width && width <= 2) || (height && height <= 2)) return;
    const altText = cleanText(alt, 200);
    const signature = `${altText} ${upgraded.pathname}`.toLowerCase();
    const small = (width ?? 999) <= 64 && (height ?? 999) <= 64;
    const socialIcon = /facebook|linkedin|instagram|twitter|youtube|tiktok/.test(signature);
    const hasLogo = images.some(image => image.kind === "logo");
    const badge = Boolean(width && height && width * height < 40_000);
    const kind: SiteImage["kind"] = socialIcon || small ? "icon"
      : region === "header" && !hasLogo ? "logo"
      : region !== "footer" && !hasLogo && /logo/.test(signature) ? "logo"
      : region === "footer" || badge ? "partner"
      : "photo";
    const score = (width && height ? width * height : 120_000) + bonus;
    const existing = images.find(image => image.url === upgraded.toString());
    if (existing) {
      existing.score = Math.max(existing.score, score);
      return;
    }
    if (images.length < 40) images.push({ url: upgraded.toString(), alt: altText, page: pagePath, kind, ...(width ? { width } : {}), ...(height ? { height } : {}), score });
  };

  const NAV_NOISE = /^(more|meira|fleira|menu|valmynd|skip to main content|fara í efni)$/i;
  const handleAnchor = (el: HTMLElement, region: Region) => {
    const href = absoluteUrl(attr(el, "href"), pageUrl);
    const label = cleanText(el.text, 60);
    if (!href) return { href, label };
    const network = SOCIAL_HOSTS.find(([pattern]) => pattern.test(href.hostname));
    if (network && !social.some(item => item.network === network[1]) && social.length < 8) social.push({ network: network[1], url: href.toString().slice(0, 2048) });
    if (sameSite(href.hostname, pageUrl.hostname)) {
      const clean = `${href.origin}${href.pathname}`;
      if (links.length < 200 && !links.includes(clean)) links.push(clean);
      if ((region === "nav" || region === "header") && label && !NAV_NOISE.test(label) && !nav.some(item => item.url === clean) && nav.length < 16) nav.push({ label, url: clean });
    }
    return { href, label };
  };
  /** Links and images nested inside a text block (social icons in list items, inline images). */
  const scanInside = (el: HTMLElement, region: Region) => {
    for (const anchor of el.querySelectorAll("a[href]")) if (!isHidden(anchor)) handleAnchor(anchor, region);
    for (const img of el.querySelectorAll("img")) if (!isHidden(img)) addImage(absoluteUrl(attr(img, "src") || attr(img, "data-src"), pageUrl), attr(img, "alt"), region, img);
  };
  const walk = (node: HTMLElement, region: Region) => {
    for (const child of node.childNodes) {
      if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      const tag = (el.rawTagName ?? "").toLowerCase();
      if (!tag || SKIP_TAGS.has(tag) || isHidden(el)) continue;
      const inlineStyle = attr(el, "style");
      if (inlineStyle) {
        collectColors(`;${inlineStyle}`, 3, colors);
        collectFonts(`;${inlineStyle}`, 3, fonts);
        const background = inlineStyle.match(/background(?:-image)?\s*:[^;]*url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
        if (background) addImage(absoluteUrl(background[1], pageUrl), "", region, null);
      }
      const role = attr(el, "role").toLowerCase();
      const id = attr(el, "id").toUpperCase();
      let next: Region = region;
      if (tag === "header" || role === "banner" || id === "SITE_HEADER") next = "header";
      else if (tag === "footer" || role === "contentinfo" || id === "SITE_FOOTER") next = "footer";
      else if ((tag === "nav" || role === "navigation") && region !== "footer") next = "nav";
      if (tag === "img") {
        const srcset = attr(el, "srcset") || attr(el, "data-srcset");
        const src = (srcset ? largestFromSrcset(srcset, pageUrl) : null) ?? absoluteUrl(attr(el, "src") || attr(el, "data-src") || attr(el, "data-lazy-src"), pageUrl);
        addImage(src, attr(el, "alt"), next, el);
        continue;
      }
      if (tag === "a") {
        const { href, label } = handleAnchor(el, next);
        if (isCta(el) && label.length >= 2 && label.length <= 40 && next === "main") {
          push(next, { kind: "cta", text: label, ...(href ? { href: href.toString().slice(0, 2048) } : {}) });
          continue;
        }
      }
      if (tag === "button") {
        const label = cleanText(el.text, 40);
        if (label.length >= 2 && next === "main") push(next, { kind: "cta", text: label });
        continue;
      }
      const kind = blockTag(tag);
      if (kind) {
        scanInside(el, next);
        const text = cleanText(el.text);
        if (text && !(next !== "main" && NAV_NOISE.test(text)) && !(next === "header" && nav.some(item => item.label === text))) push(next, { kind, text });
        continue;
      }
      if (tag === "li" && !el.querySelector("p,h1,h2,h3,h4,ul,ol,div")) {
        scanInside(el, next);
        const text = cleanText(el.text, 400);
        if (text && next !== "nav" && !nav.some(item => item.label === text)) push(next, { kind: "li", text });
        continue;
      }
      // Bare text inside a leaf <div>/<span> (sites that do not use <p>).
      if ((tag === "div" || tag === "span" || tag === "td") && !el.querySelector(BLOCK_SELECTOR) && !el.querySelector("img,a")) {
        const text = cleanText(el.text);
        if (text.length >= 25 && next !== "nav") push(next, { kind: "p", text });
        continue;
      }
      walk(el, next);
    }
  };
  const body = root.querySelector("body") ?? root;
  walk(body, "main");
  if (ogImage) addImage(absoluteUrl(ogImage, pageUrl), title, "main", null, 5_000_000);

  const allText = [...main, ...header, ...footer].map(block => block.text).join(" \n ");
  const mailtos = body.querySelectorAll('a[href^="mailto:"]').map(a => attr(a, "href").slice(7).split("?")[0]);
  const emails = [...new Set([...mailtos, ...(allText.match(EMAIL_PATTERN) ?? [])].map(email => decodeSafe(email).trim().toLowerCase()).filter(email => EMAIL_EXACT.test(email) && !/\.(png|jpe?g|gif|webp)$/.test(email)))].slice(0, 6);
  const tels = body.querySelectorAll('a[href^="tel:"]').map(a => cleanText(decodeSafe(attr(a, "href").slice(4)), 40));
  const phones = [...new Set([...tels, ...[...allText.matchAll(PHONE_PATTERN)].map(match => cleanText(match[1], 40))].filter(Boolean))].slice(0, 6);
  const addresses: string[] = [];
  for (const block of [...footer, ...main]) {
    for (const segment of block.text.split(/\s[|·•]\s|\n/)) {
      const match = segment.match(ADDRESS_PATTERN);
      if (match && segment.length <= 160 && !addresses.includes(segment.trim())) addresses.push(segment.trim());
      if (addresses.length >= 4) break;
    }
  }
  const words = main.reduce((sum, block) => sum + block.text.split(/\s+/).filter(Boolean).length, 0);
  return { title, description, siteName, lang, generator, main, header, footer, nav, links, forms: extractForms(body), images, emails, phones, addresses, social, colors, fonts, words };
}

function decodeSafe(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
