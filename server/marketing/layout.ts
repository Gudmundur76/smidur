import {
  NEAR_BLACK,
  PAPER,
  WHITE,
  MIN_TEXT_CONTRAST,
  bestTextColor,
  contrastBetween,
  fontPairing,
  isBannerFormat,
  type MarketingBrand,
  type MarketingCopy,
  type MarketingFormat,
  type MarketingLayoutId,
} from "../../shared/marketing";
import type { Measure } from "./fonts";

export type Rect = { x: number; y: number; w: number; h: number };
export type TextLine = { text: string; x: number; y: number; width: number };
/** "on-image" is resolved by the renderer after sampling the photo behind the text. */
export type TextColor = string | "on-image";
export type TextBlock = { family: string; size: number; tracking: number; color: TextColor; anchor: "start" | "middle"; lines: TextLine[]; lineHeight: number };
export type CtaBlock = { rect: Rect; radius: number; fill: string; label: TextBlock };
export type OverlayKind = "bottom" | "left" | "solid";
export type CreativeLayout = {
  width: number;
  height: number;
  background: string;
  image: Rect | null;
  panels: Array<{ rect: Rect; color: string }>;
  overlay: { kind: OverlayKind; rect: Rect; color: string; fadeFrom: number } | null;
  /** Area of the photo that sits behind on-image text (sampled for contrast). */
  textRegion: Rect | null;
  /** Area of the photo behind the logo or wordmark when it is placed over the photo. */
  markRegion: Rect | null;
  headline: TextBlock;
  subline: TextBlock | null;
  cta: CtaBlock | null;
  logo: Rect | null;
  wordmark: TextBlock | null;
  warnings: string[];
};

type FitResult = { size: number; lines: string[]; truncated: boolean };

/** Greedy word wrap; returns null when a single word is wider than the line. */
function wrap(text: string, family: string, size: number, maxWidth: number, tracking: number, measure: Measure) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (measure(word, family, size, tracking) > maxWidth) return null;
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, family, size, tracking) <= maxWidth) current = candidate;
    else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Balanced wrap (like CSS `text-wrap: balance`): the narrowest width that keeps the
 * greedy line count, so a headline never ends with a lone word such as „7“.
 */
export function balanceLines(text: string, family: string, size: number, maxWidth: number, tracking: number, measure: Measure, lines: string[]) {
  if (lines.length < 2) return lines;
  let low = maxWidth * 0.4;
  let high = maxWidth;
  let best = lines;
  for (let i = 0; i < 14 && high - low > 1; i += 1) {
    const mid = (low + high) / 2;
    const candidate = wrap(text, family, size, mid, tracking, measure);
    if (candidate && candidate.length === lines.length) {
      best = candidate;
      high = mid;
    } else low = mid;
  }
  return best;
}

/** Breaks an over-long (compound) word with a hyphen so it fits at the minimum size. */
function hardWrap(text: string, family: string, size: number, maxWidth: number, tracking: number, measure: Measure) {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, family, size, tracking) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = "";
    let rest = word;
    while (measure(rest, family, size, tracking) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && measure(`${rest.slice(0, cut)}-`, family, size, tracking) > maxWidth) cut -= 1;
      lines.push(`${rest.slice(0, cut)}-`);
      rest = rest.slice(cut);
    }
    current = rest;
  }
  if (current) lines.push(current);
  return lines;
}

export function fitText(text: string, opts: { family: string; start: number; min: number; maxWidth: number; maxLines: number; tracking?: number }, measure: Measure): FitResult {
  const tracking = opts.tracking ?? 0;
  for (let size = opts.start; size >= opts.min; size = Math.floor(size * 0.94)) {
    const lines = wrap(text, opts.family, size, opts.maxWidth, tracking, measure);
    if (lines && lines.length <= opts.maxLines) return { size, lines: balanceLines(text, opts.family, size, opts.maxWidth, tracking, measure, lines), truncated: false };
    if (size === opts.min) break;
    if (Math.floor(size * 0.94) < opts.min) size = Math.ceil(opts.min / 0.94);
  }
  const lines = hardWrap(text, opts.family, opts.min, opts.maxWidth, tracking, measure);
  if (lines.length <= opts.maxLines) return { size: opts.min, lines, truncated: false };
  const kept = lines.slice(0, opts.maxLines);
  let last = kept[kept.length - 1].replace(/-$/, "");
  while (last.length > 1 && measure(`${last}…`, opts.family, opts.min, tracking) > opts.maxWidth) last = last.slice(0, -1).trimEnd();
  kept[kept.length - 1] = `${last}…`;
  return { size: opts.min, lines: kept, truncated: true };
}

function block(fit: FitResult, family: string, tracking: number, color: TextColor, anchor: "start" | "middle", lineHeight: number): TextBlock {
  return { family, size: fit.size, tracking, color, anchor, lineHeight, lines: fit.lines.map(text => ({ text, x: 0, y: 0, width: 0 })) };
}

/** Places a block's lines from a top edge; returns the bottom edge. */
function placeBlock(target: TextBlock, x: number, top: number, width: number, measure: Measure) {
  const step = target.size * target.lineHeight;
  target.lines.forEach((line, index) => {
    line.width = measure(line.text, target.family, target.size, target.tracking);
    line.x = target.anchor === "middle" ? x + width / 2 : x;
    line.y = top + target.size * 0.78 + index * step;
  });
  return top + target.size * 0.78 + (target.lines.length - 1) * step + target.size * 0.26;
}
function blockHeight(target: TextBlock) {
  return target.size * 1.04 + (target.lines.length - 1) * target.size * target.lineHeight;
}

function makeCta(label: string, family: string, size: number, fill: string, panel: string, rounded: boolean, measure: Measure, maxWidth: number): CtaBlock {
  let fontSize = size;
  while (fontSize > 9 && measure(label, family, fontSize) + fontSize * 2.2 > maxWidth) fontSize = Math.floor(fontSize * 0.92);
  const width = Math.min(maxWidth, measure(label, family, fontSize) + fontSize * 2.2);
  const height = Math.round(fontSize * 2.3);
  const textColor = bestTextColor(fill, [NEAR_BLACK, WHITE, panel]);
  const labelBlock: TextBlock = { family, size: fontSize, tracking: 0, color: textColor, anchor: "middle", lineHeight: 1, lines: [{ text: label, x: 0, y: 0, width: 0 }] };
  return { rect: { x: 0, y: 0, w: Math.round(width), h: height }, radius: rounded ? height / 2 : Math.max(2, fontSize * 0.2), fill, label: labelBlock };
}
function positionCta(cta: CtaBlock, x: number, y: number, measure: Measure) {
  cta.rect.x = Math.round(x);
  cta.rect.y = Math.round(y);
  const label = cta.label;
  label.lines[0].width = measure(label.lines[0].text, label.family, label.size, label.tracking);
  label.lines[0].x = cta.rect.x + cta.rect.w / 2;
  label.lines[0].y = cta.rect.y + cta.rect.h / 2 + label.size * 0.36;
}

function solidTextColor(background: string, preferred: string) {
  return contrastBetween(preferred, background) >= MIN_TEXT_CONTRAST ? preferred : bestTextColor(background, [WHITE, NEAR_BLACK, preferred]);
}

/** Panel and editorial layouts keep the brand mark in the text column, never over the photo. */
function markOnColumn(layoutId: MarketingLayoutId, hasImage: boolean) {
  return layoutId === "panel" || layoutId === "editorial" || !hasImage;
}

export type LayoutInput = {
  format: MarketingFormat;
  layout: MarketingLayoutId;
  copy: Pick<MarketingCopy, "headline" | "subline" | "cta">;
  brand: MarketingBrand;
  hasImage: boolean;
  logo: { width: number; height: number } | null;
};

export function layoutCreative(input: LayoutInput, measure: Measure): CreativeLayout {
  return isBannerFormat(input.format) ? bannerLayout(input, measure) : largeLayout(input, measure);
}

function largeLayout(input: LayoutInput, measure: Measure): CreativeLayout {
  const { format, brand, copy } = input;
  const W = format.width;
  const H = format.height;
  const s = Math.min(W, H);
  const pairing = fontPairing(brand.fontPairing);
  const wide = W / H > 1.2;
  const story = format.safe.bottom >= 0.3;
  const layoutId: MarketingLayoutId = !input.hasImage && (input.layout === "overlay" || input.layout === "statement") ? "panel" : input.layout;
  const pad = Math.round(s * 0.065);
  const inner = {
    x: Math.max(Math.round(W * format.safe.left), pad),
    y: Math.max(Math.round(H * format.safe.top), pad),
    r: W - Math.max(Math.round(W * format.safe.right), pad),
    b: H - Math.max(Math.round(H * format.safe.bottom), pad),
  };
  const warnings: string[] = [];
  const headlineText = pairing.displayUppercase ? copy.headline.toLocaleUpperCase("is") : copy.headline;

  let background = brand.background;
  let image: Rect | null = input.hasImage ? { x: 0, y: 0, w: W, h: H } : null;
  const panels: CreativeLayout["panels"] = [];
  let overlay: CreativeLayout["overlay"] = null;
  let column: Rect;
  let textColor: TextColor = "on-image";
  let anchor: "start" | "middle" = "start";
  let vertical: "bottom" | "center" | "top" = "bottom";
  let textRegionOnImage = true;

  if (layoutId === "overlay") {
    column = { x: inner.x, y: inner.y, w: (inner.r - inner.x) * (wide ? 0.62 : 1), h: inner.b - inner.y };
    overlay = { kind: wide ? "left" : "bottom", rect: { x: 0, y: 0, w: W, h: H }, color: brand.background, fadeFrom: 0 };
  } else if (layoutId === "statement") {
    const width = (inner.r - inner.x) * (wide ? 0.72 : 1);
    column = { x: inner.x + ((inner.r - inner.x) - width) / 2, y: inner.y, w: width, h: inner.b - inner.y };
    overlay = { kind: "solid", rect: { x: 0, y: 0, w: W, h: H }, color: brand.background, fadeFrom: 0 };
    anchor = "middle";
    vertical = "center";
  } else if (layoutId === "panel") {
    textRegionOnImage = false;
    textColor = solidTextColor(brand.background, brand.ink);
    vertical = "center";
    if (!input.hasImage) {
      column = { x: inner.x, y: inner.y, w: inner.r - inner.x, h: inner.b - inner.y };
      image = null;
    } else if (wide) {
      const split = Math.round(W * 0.46);
      image = { x: split, y: 0, w: W - split, h: H };
      panels.push({ rect: { x: 0, y: 0, w: split, h: H }, color: brand.background });
      column = { x: inner.x, y: inner.y, w: split - inner.x - pad, h: inner.b - inner.y };
    } else if (story) {
      const split = Math.round(H * 0.52);
      image = { x: 0, y: split, w: W, h: H - split };
      panels.push({ rect: { x: 0, y: 0, w: W, h: split }, color: brand.background });
      column = { x: inner.x, y: inner.y, w: inner.r - inner.x, h: split - inner.y - pad * 0.6 };
    } else {
      const split = Math.round(H * (W === H ? 0.5 : 0.56));
      image = { x: 0, y: 0, w: W, h: split };
      panels.push({ rect: { x: 0, y: split, w: W, h: H - split }, color: brand.background });
      column = { x: inner.x, y: split + pad * 0.8, w: inner.r - inner.x, h: inner.b - split - pad * 0.8 };
    }
  } else {
    // editorial: paper ground, inset photograph, serif-led typography
    textRegionOnImage = false;
    background = PAPER;
    textColor = solidTextColor(PAPER, contrastBetween(brand.background, PAPER) >= MIN_TEXT_CONTRAST ? brand.background : NEAR_BLACK);
    vertical = "top";
    if (wide) {
      const split = Math.round(W * 0.47);
      image = input.hasImage ? { x: split, y: pad, w: W - split - pad, h: H - pad * 2 } : null;
      column = { x: inner.x, y: inner.y, w: split - inner.x - pad, h: inner.b - inner.y };
      vertical = "center";
    } else if (story) {
      const imageBottom = Math.round(H * 0.4);
      image = input.hasImage ? { x: pad, y: pad, w: W - pad * 2, h: imageBottom - pad } : null;
      column = { x: inner.x, y: imageBottom + pad * 0.8, w: inner.r - inner.x, h: inner.b - imageBottom - pad * 0.8 };
    } else {
      const imageBottom = Math.round(H * (W === H ? 0.5 : 0.58));
      image = input.hasImage ? { x: pad, y: pad, w: W - pad * 2, h: imageBottom - pad } : null;
      column = { x: inner.x, y: imageBottom + pad * 0.7, w: inner.r - inner.x, h: inner.b - imageBottom - pad * 0.7 };
    }
    if (!input.hasImage) column = { x: inner.x, y: inner.y, w: inner.r - inner.x, h: inner.b - inner.y };
  }

  // Brand mark (logo or wordmark) sits top-left inside the safe area.
  let logo: Rect | null = null;
  let wordmark: TextBlock | null = null;
  const markTop = markOnColumn(layoutId, input.hasImage) ? column.y : inner.y;
  const markX = layoutId === "editorial" || layoutId === "panel" ? column.x : inner.x;
  let markBottom = markTop;
  if (input.logo) {
    const maxH = s * 0.075;
    const maxW = W * 0.3;
    const scale = Math.min(maxH / input.logo.height, maxW / input.logo.width);
    logo = { x: Math.round(markX), y: Math.round(markTop), w: Math.round(input.logo.width * scale), h: Math.round(input.logo.height * scale) };
    markBottom = logo.y + logo.h;
  } else if (brand.wordmark) {
    const size = Math.max(14, Math.round(s * 0.03));
    wordmark = block({ size, lines: [brand.wordmark.toLocaleUpperCase("is")], truncated: false }, pairing.strong, 0.08, textColor, "start", 1);
    markBottom = placeBlock(wordmark, markX, markTop, column.w, measure);
  }
  const markInsideColumn = layoutId === "panel" || layoutId === "editorial" || !input.hasImage;
  if (markInsideColumn && (logo || wordmark)) {
    const shift = markBottom - column.y + s * 0.03;
    column = { ...column, y: column.y + shift, h: column.h - shift };
  }

  const baseHeadline = Math.round(Math.min(W * 0.085, H * 0.11) * (pairing.displayUppercase ? 1.08 : 1) * (wide && layoutId !== "statement" ? 0.92 : 1));
  const gap = s * 0.025;
  const ctaGap = s * 0.04;
  const maxHeadlineLines = wide ? 3 : story ? 4 : 3;
  const compose = (scale: number, withSubline: boolean) => {
    const start = Math.round(baseHeadline * scale);
    const fit = fitText(headlineText, { family: pairing.display, start, min: Math.max(16, Math.round(start * 0.62)), maxWidth: column.w, maxLines: maxHeadlineLines, tracking: pairing.displayTracking }, measure);
    const headlineBlock = block(fit, pairing.display, pairing.displayTracking, textColor, anchor, 1.06);
    const bodySize = Math.max(14, Math.round(Math.max(headlineBlock.size * 0.34, s * 0.026)));
    let sublineBlock: TextBlock | null = null;
    let sublineTruncated = false;
    if (withSubline && copy.subline) {
      const subFit = fitText(copy.subline, { family: pairing.body, start: bodySize, min: Math.max(13, Math.round(bodySize * 0.8)), maxWidth: column.w * (anchor === "middle" ? 0.9 : 1), maxLines: wide && H < 500 ? 1 : 3 }, measure);
      sublineBlock = block(subFit, pairing.body, 0, textColor, anchor, 1.35);
      sublineTruncated = subFit.truncated;
    }
    const ctaBlock = copy.cta ? makeCta(copy.cta, pairing.strong, Math.round(bodySize * 0.95), brand.accent, layoutId === "editorial" ? PAPER : brand.background, brand.fontPairing !== "bold", measure, column.w) : null;
    const height = blockHeight(headlineBlock) + (sublineBlock ? gap + blockHeight(sublineBlock) : 0) + (ctaBlock ? ctaGap + ctaBlock.rect.h : 0);
    return { headline: headlineBlock, subline: sublineBlock, cta: ctaBlock, height, truncated: fit.truncated, sublineTruncated };
  };
  // Prefer a slightly smaller headline over dropping the subline; drop it only as a last resort.
  let stack: ReturnType<typeof compose> | null = null;
  for (const scale of copy.subline ? [1, 0.9, 0.8] : []) {
    const candidate = compose(scale, true);
    if (candidate.height <= column.h) {
      stack = candidate;
      break;
    }
  }
  if (!stack) {
    for (const scale of [1, 0.9, 0.8, 0.7, 0.6, 0.5]) {
      const candidate = compose(scale, false);
      stack = candidate;
      if (candidate.height <= column.h) break;
    }
    if (copy.subline) warnings.push(`Undirtexta var sleppt í „${format.label}“ vegna plássleysis.`);
  }
  const { headline, cta } = stack!;
  const subline = stack!.subline;
  if (stack!.truncated) warnings.push(`Fyrirsögnin var stytt til að passa í „${format.label}“.`);
  if (stack!.sublineTruncated) warnings.push(`Undirtextinn var styttur í „${format.label}“.`);
  if (stack!.height > column.h) warnings.push(`Textinn er of langur fyrir „${format.label}“ — styttu fyrirsögnina.`);
  const stackHeight = stack!.height;
  let top = vertical === "bottom" ? column.y + column.h - stackHeight : vertical === "center" ? column.y + (column.h - stackHeight) / 2 : column.y;
  top = Math.max(column.y, top);
  const stackTop = top;
  let cursor = placeBlock(headline, column.x, top, column.w, measure);
  if (subline) cursor = placeBlock(subline, column.x, cursor + gap, column.w, measure);
  if (cta) positionCta(cta, anchor === "middle" ? column.x + (column.w - cta.rect.w) / 2 : column.x, cursor + ctaGap, measure);
  const stackBottom = cta ? cta.rect.y + cta.rect.h : cursor;

  let textRegion: Rect | null = null;
  if (textRegionOnImage && image) {
    const widest = Math.max(...headline.lines.map(line => line.width), ...(subline?.lines.map(line => line.width) ?? [0]), cta?.rect.w ?? 0);
    const left = anchor === "middle" ? column.x + (column.w - widest) / 2 : column.x;
    textRegion = { x: Math.max(0, left - pad * 0.3), y: Math.max(0, stackTop - pad * 0.3), w: Math.min(W, widest + pad * 0.6), h: Math.min(H, stackBottom - stackTop + pad * 0.6) };
    if (overlay && overlay.kind === "bottom") overlay.fadeFrom = Math.max(0, stackTop - H * 0.2);
    if (overlay && overlay.kind === "left") overlay.fadeFrom = Math.min(W, column.x + column.w + pad);
  }
  let markRegion: Rect | null = null;
  if (!markInsideColumn && image && (logo || wordmark)) {
    const markWidth = logo ? logo.w : Math.max(...(wordmark?.lines.map(line => line.width) ?? [0]));
    markRegion = { x: Math.max(0, markX - pad * 0.3), y: Math.max(0, markTop - pad * 0.3), w: Math.min(W, markWidth + pad * 0.6), h: Math.min(H, markBottom - markTop + pad * 0.6) };
    if (wordmark) wordmark.color = "on-image";
  }

  return { width: W, height: H, background, image, panels, overlay, textRegion, markRegion, headline, subline, cta, logo, wordmark, warnings };
}

type BannerSpec = { headline: number; min: number; lines: number; cta: number; subline?: number };
const BANNER_SPECS: Record<string, BannerSpec> = {
  "gdn-728x90": { headline: 26, min: 15, lines: 2, cta: 15 },
  "gdn-320x100": { headline: 20, min: 13, lines: 2, cta: 13 },
  "gdn-320x50": { headline: 15, min: 11, lines: 1, cta: 12 },
  "gdn-300x250": { headline: 26, min: 15, lines: 3, cta: 15 },
  "gdn-336x280": { headline: 28, min: 16, lines: 3, cta: 16 },
  "gdn-300x600": { headline: 38, min: 20, lines: 4, cta: 18, subline: 17 },
  "gdn-160x600": { headline: 25, min: 14, lines: 6, cta: 14 },
};

function bannerLayout(input: LayoutInput, measure: Measure): CreativeLayout {
  const { format, brand, copy } = input;
  const W = format.width;
  const H = format.height;
  const pairing = fontPairing(brand.fontPairing);
  const spec = BANNER_SPECS[format.id] ?? { headline: Math.round(H * 0.28), min: 11, lines: 2, cta: Math.round(H * 0.16) };
  const headlineText = pairing.displayUppercase ? copy.headline.toLocaleUpperCase("is") : copy.headline;
  const textColor = solidTextColor(brand.background, brand.ink);
  const warnings: string[] = [];
  const panels: CreativeLayout["panels"] = [];
  const strip = H <= 120;
  const pad = Math.max(6, Math.round(Math.min(W, H) * (strip ? 0.14 : 0.06)));
  // The format's declared safe insets are minimum margins; the short-edge padding keeps small banners airy.
  const safeLeft = Math.max(pad, Math.ceil(W * format.safe.left));
  const safeRight = Math.max(pad, Math.ceil(W * format.safe.right));
  const safeTop = Math.ceil(H * format.safe.top);
  const safeBottom = Math.ceil(H * format.safe.bottom);
  let image: Rect | null = null;
  let column: Rect;

  if (strip) {
    const imageWidth = input.hasImage && H >= 60 && W >= 600 ? Math.round(Math.min(W * 0.26, H * 1.7)) : 0;
    if (imageWidth) image = { x: 0, y: 0, w: imageWidth, h: H };
    panels.push({ rect: { x: imageWidth, y: 0, w: W - imageWidth, h: H }, color: brand.background });
    const top = Math.max(pad * 0.6, safeTop);
    const bottom = Math.max(pad * 0.6, safeBottom);
    column = { x: imageWidth + (imageWidth ? pad : safeLeft), y: top, w: W - imageWidth - (imageWidth ? pad : safeLeft) - safeRight, h: H - top - bottom };
  } else {
    const imageShare = H > W * 1.5 ? 0.42 : 0.5;
    const split = input.hasImage ? Math.round(H * imageShare) : 0;
    if (split) image = { x: 0, y: 0, w: W, h: split };
    panels.push({ rect: { x: 0, y: split, w: W, h: H - split }, color: brand.background });
    const top = split ? split + pad : Math.max(pad, safeTop);
    const bottom = Math.max(pad, safeBottom);
    column = { x: safeLeft, y: top, w: W - safeLeft - safeRight, h: H - top - bottom };
  }

  const cta = copy.cta ? makeCta(copy.cta, pairing.strong, spec.cta, brand.accent, brand.background, brand.fontPairing !== "bold", measure, strip ? Math.round(W * 0.34) : column.w) : null;
  const headlineWidth = strip && cta ? column.w - cta.rect.w - pad : column.w;
  // Box and skyscraper headlines must also fit the height left above the CTA.
  const maxHeadlineHeight = strip ? column.h : column.h - (cta ? cta.rect.h + pad * 0.6 : 0);
  let fit = fitText(headlineText, { family: pairing.display, start: spec.headline, min: spec.min, maxWidth: headlineWidth, maxLines: spec.lines, tracking: pairing.displayTracking }, measure);
  const fitHeight = (result: FitResult) => result.size * 1.04 + (result.lines.length - 1) * result.size * 1.08;
  for (let start = Math.floor(spec.headline * 0.9); fitHeight(fit) > maxHeadlineHeight && start >= spec.min; start = Math.floor(start * 0.9)) {
    fit = fitText(headlineText, { family: pairing.display, start, min: spec.min, maxWidth: headlineWidth, maxLines: spec.lines, tracking: pairing.displayTracking }, measure);
  }
  if (fitHeight(fit) > maxHeadlineHeight) {
    const lines = Math.max(1, Math.floor((maxHeadlineHeight - spec.min * 1.04) / (spec.min * 1.08)) + 1);
    fit = fitText(headlineText, { family: pairing.display, start: spec.min, min: spec.min, maxWidth: headlineWidth, maxLines: Math.min(spec.lines, lines), tracking: pairing.displayTracking }, measure);
  }
  if (fit.truncated) warnings.push(`Fyrirsögnin var stytt til að passa í „${format.label}“.`);
  const headline = block(fit, pairing.display, pairing.displayTracking, textColor, "start", 1.08);
  let subline: TextBlock | null = null;

  if (strip) {
    placeBlock(headline, column.x, column.y + (column.h - blockHeight(headline)) / 2, headlineWidth, measure);
    if (cta) positionCta(cta, column.x + column.w - cta.rect.w, (H - cta.rect.h) / 2, measure);
  } else {
    if (spec.subline && copy.subline) {
      const subFit = fitText(copy.subline, { family: pairing.body, start: spec.subline, min: 12, maxWidth: column.w, maxLines: 3 }, measure);
      subline = block(subFit, pairing.body, 0, textColor, "start", 1.32);
    }
    const ctaHeight = cta ? cta.rect.h : 0;
    const available = column.h - ctaHeight - pad * 0.8;
    if (subline && blockHeight(headline) + pad * 0.5 + blockHeight(subline) > available) subline = null;
    let cursor = placeBlock(headline, column.x, column.y, column.w, measure);
    if (subline) cursor = placeBlock(subline, column.x, cursor + pad * 0.5, column.w, measure);
    if (cta) positionCta(cta, column.x, column.y + column.h - cta.rect.h, measure);
    if (cta && cursor > cta.rect.y - pad * 0.4) warnings.push(`Lítið pláss í „${format.label}“ — styttri fyrirsögn kemur betur út.`);
  }

  return { width: W, height: H, background: brand.background, image, panels, overlay: null, textRegion: null, markRegion: null, headline, subline, cta, logo: null, wordmark: null, warnings };
}
