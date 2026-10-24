/**
 * Phase 79 — image processing for 2D game art (pure sharp, no network).
 *
 * Image models cannot return transparency reliably, so sprites are generated on a flat magenta
 * backdrop and keyed here: the key colour is measured from the border, removed by a flood fill
 * from the edges (so magenta-ish pixels INSIDE the character survive), the fringe is despilled,
 * the result is trimmed to the subject and stored as PNG with alpha.
 */
import sharp from "sharp";

export type KeyedImage = { buffer: Buffer; width: number; height: number; /** fraction of the canvas the subject covered before trimming */ coverage: number };

type Raw = { data: Buffer; width: number; height: number };

async function toRaw(input: Buffer, maxEdge: number): Promise<Raw> {
  const { data, info } = await sharp(input, { failOn: "none" })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** Backdrop-magenta: red and blue both clearly above green (also when shaded by painted fog). */
function isMagentaHue(r: number, g: number, b: number) {
  return r > 70 && b > 70 && Math.min(r, b) - g > 55 && Math.abs(r - b) < 70;
}
/**
 * Backdrop colour of the outermost 2px ring. We always ask for #FF00FF, so when a fair share of
 * the ring is magenta we take the median of those pixels only — a mid layer's bottom edge and
 * lower sides are scenery, which would otherwise pull a plain median to a muddy mix.
 */
export function borderKey(raw: Raw): [number, number, number] {
  const { data, width, height } = raw;
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  const mr: number[] = [];
  const mg: number[] = [];
  const mb: number[] = [];
  const push = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    r.push(data[i]);
    g.push(data[i + 1]);
    b.push(data[i + 2]);
    if (isMagentaHue(data[i], data[i + 1], data[i + 2])) {
      mr.push(data[i]);
      mg.push(data[i + 1]);
      mb.push(data[i + 2]);
    }
  };
  const step = Math.max(1, Math.floor(Math.max(width, height) / 400));
  for (let x = 0; x < width; x += step) for (const y of [0, 1, height - 2, height - 1]) push(x, Math.max(0, y));
  for (let y = 0; y < height; y += step) for (const x of [0, 1, width - 2, width - 1]) push(Math.max(0, x), y);
  if (mr.length >= r.length * 0.15) return [median(mr), median(mg), median(mb)];
  return [median(r), median(g), median(b)];
}

/**
 * Removes the background connected to the image border. `soft`..`hard` is the colour distance band
 * where alpha ramps from 0 to 255 (anti-aliased edges).
 */
export function keyRaw(raw: Raw, options: { soft?: number; hard?: number; key?: [number, number, number]; shaded?: boolean; lightRim?: boolean } = {}) {
  const { data, width, height } = raw;
  const key = options.key ?? borderKey(raw);
  const soft = options.soft ?? 70;
  const hard = options.hard ?? 150;
  const total = width * height;
  const dist = new Float32Array(total);
  for (let p = 0; p < total; p += 1) {
    const i = p * 4;
    const dr = data[i] - key[0];
    const dg = data[i + 1] - key[1];
    const db = data[i + 2] - key[2];
    dist[p] = Math.sqrt(dr * dr + dg * dg * 1.2 + db * db);
  }
  // Parallax layers: painted fog/glow on a magenta sky shades it (e.g. 160,62,163); such pixels
  // count as backdrop too. Not for characters, whose purple cloth must survive.
  if (options.shaded && isMagentaHue(key[0], key[1], key[2])) {
    for (let p = 0; p < total; p += 1) {
      const i = p * 4;
      if (dist[p] >= soft && isMagentaHue(data[i], data[i + 1], data[i + 2])) dist[p] = Math.min(dist[p], soft + (hard - soft) * 0.25);
    }
  }
  // Flood fill from the border through "near-key" pixels only.
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const seed = (p: number) => {
    if (!visited[p] && dist[p] < hard) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };
  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) seed(p - 1);
    if (x < width - 1) seed(p + 1);
    if (y > 0) seed(p - width);
    if (y < height - 1) seed(p + width);
  }
  // Enclosed holes (between an arm and the body, under arching roots): models leave the backdrop
  // there as near-exact key colour. Key any such pocket whose core is backdrop-pure (the prompt
  // forbids the key colour in the subject); near-key trims and 1–3 px specks are kept.
  const minHole = 4;
  const holeSeed = soft * 0.9;
  const component = new Int32Array(total);
  for (let start = 0; start < total; start += 1) {
    if (visited[start] || dist[start] >= holeSeed) continue;
    let size = 0;
    let deep = 0;
    head = 0;
    tail = 0;
    visited[start] = 2;
    queue[tail++] = start;
    while (head < tail) {
      const p = queue[head++];
      component[size++] = p;
      if (dist[p] < holeSeed) deep += 1;
      const x = p % width;
      const grow = (q: number) => {
        if (!visited[q] && dist[q] < hard) {
          visited[q] = 2;
          queue[tail++] = q;
        }
      };
      if (x > 0) grow(p - 1);
      if (x < width - 1) grow(p + 1);
      if (p >= width) grow(p - width);
      if (p < total - width) grow(p + width);
    }
    const keep = deep < minHole;
    for (let k = 0; k < size; k += 1) visited[component[k]] = keep ? 3 : 1;
  }
  let opaque = 0;
  for (let p = 0; p < total; p += 1) {
    if (visited[p] === 1) {
      const t = Math.min(1, Math.max(0, (dist[p] - soft) / (hard - soft)));
      data[p * 4 + 3] = Math.round(t * t * 255);
    }
    if (data[p * 4 + 3] > 127) opaque += 1;
  }
  // Despill: pull the key hue out of the fringe (pixels near transparency).
  const keyIsMagenta = key[0] > 150 && key[2] > 150 && key[1] < 110;
  for (let p = 0; p < total; p += 1) {
    const i = p * 4;
    const a = data[i + 3];
    if (a === 0) continue;
    const x = p % width;
    // Strongly key-hued leftovers inside the subject (compression halos) are neutralised too.
    const residue = keyIsMagenta && Math.min(data[i], data[i + 2]) - data[i + 1] > 110;
    const nearEdge = residue || a < 255 || (x > 0 && data[i - 1] < 128) || (x < width - 1 && data[i + 7] < 128) || (p >= width && data[i - width * 4 + 3] < 128) || (p < total - width && data[i + width * 4 + 3] < 128);
    if (!nearEdge) continue;
    if (keyIsMagenta) {
      const spill = Math.min(data[i], data[i + 2]) - data[i + 1];
      if (spill > 0) {
        // Translucent fringe pixels are mostly backdrop: remove all of the spill there.
        const amount = a < 250 ? 1 : 0.85;
        data[i] = Math.max(0, data[i] - spill * amount);
        data[i + 2] = Math.max(0, data[i + 2] - spill * amount);
      }
    } else {
      // Generic: desaturate the fringe toward its luminance.
      const l = data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
      data[i] = Math.round((data[i] + l) / 2);
      data[i + 1] = Math.round((data[i + 1] + l) / 2);
      data[i + 2] = Math.round((data[i + 2] + l) / 2);
    }
  }
  // Phase 131 step 6: backdrop magenta also bleeds through dense foliage and into rock/tree interiors, far from any
  // transparent pixel. The art palette has no magenta, so purple/pink tints are pulled out of every visible pixel.
  if (keyIsMagenta || isMagentaHue(key[0], key[1], key[2])) despillMagenta(data, total);
  if (options.lightRim) removeLightRim(data, width, height, opaque);
  return { key, coverage: opaque / total };
}
/**
 * Generated sprites often keep a 1-10 px light halo (leftover backdrop or a drawn white outline) that glows against dark scenes.
 * Rim pixels (within D px of transparency) that are clearly brighter than the nearest interior pixel take that pixel's colour.
 * Alpha is untouched; thin parts with no interior (D px deep) are left alone.
 */
export function removeLightRim(data: Buffer | Uint8Array, width: number, height: number, opaque?: number, minLift = 28) {
  const total = width * height;
  let count = opaque ?? 0;
  if (!opaque) for (let p = 0; p < total; p += 1) if (data[p * 4 + 3] > 127) count += 1;
  const D = Math.max(2, Math.min(10, Math.round(Math.sqrt(count) * 0.02)));
  const depth = new Int16Array(total).fill(-1);
  let queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const neighbours = (p: number, fn: (q: number) => void) => {
    const x = p % width;
    if (x > 0) fn(p - 1);
    if (x < width - 1) fn(p + 1);
    if (p >= width) fn(p - width);
    if (p < total - width) fn(p + width);
  };
  for (let p = 0; p < total; p += 1) {
    const x = p % width;
    const border = x === 0 || x === width - 1 || p < width || p >= total - width;
    if (data[p * 4 + 3] <= 127) { depth[p] = 0; queue[tail++] = p; } else if (border) { depth[p] = 1; queue[tail++] = p; }
  }
  while (head < tail) {
    const p = queue[head++];
    if (depth[p] > D) continue;
    neighbours(p, q => { if (depth[q] < 0) { depth[q] = depth[p] + 1; queue[tail++] = q; } });
  }
  const src = new Int32Array(total).fill(-1);
  head = 0;
  tail = 0;
  queue = new Int32Array(total);
  for (let p = 0; p < total; p += 1) if (depth[p] < 0 || depth[p] > D) { src[p] = p; queue[tail++] = p; }
  if (tail === 0) return;
  while (head < tail) {
    const p = queue[head++];
    neighbours(p, q => { if (src[q] < 0 && depth[q] >= 1 && depth[q] <= D) { src[q] = src[p]; queue[tail++] = q; } });
  }
  const lum = (i: number) => data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
  const out: Array<[number, number]> = [];
  for (let p = 0; p < total; p += 1) {
    const q = src[p];
    if (q < 0 || q === p || depth[p] < 1 || depth[p] > D || data[p * 4 + 3] === 0) continue;
    if (lum(p * 4) > lum(q * 4) + minLift) out.push([p, q]);
  }
  for (const [p, q] of out) { data[p * 4] = data[q * 4]; data[p * 4 + 1] = data[q * 4 + 1]; data[p * 4 + 2] = data[q * 4 + 2]; }
}
/** Removes magenta/purple tint (red and blue both above green) from all visible pixels; orange, teal and neutral tones are untouched. */
export function despillMagenta(data: Buffer | Uint8Array, pixels: number, threshold = 18, amount = 0.92) {
  let changed = 0;
  for (let p = 0; p < pixels; p += 1) {
    const i = p * 4;
    if (data[i + 3] === 0) continue;
    const spill = Math.min(data[i], data[i + 2]) - data[i + 1];
    if (spill <= threshold) continue;
    const cut = spill * amount;
    data[i] = Math.max(0, data[i] - cut);
    data[i + 2] = Math.max(0, data[i + 2] - cut);
    changed += 1;
  }
  return changed;
}

/** Bounding box of pixels with alpha above the threshold (null when empty). */
export function alphaBounds(raw: Raw, threshold = 16) {
  const { data, width, height } = raw;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Keys a sprite generated on a flat backdrop to a trimmed PNG with alpha. Throws when the model
 * ignored the backdrop (nothing keyed) or the subject is tiny/fills the frame.
 */
export async function keySprite(input: Buffer, options: { maxEdge?: number; pixel?: boolean; pixelHeight?: number } = {}): Promise<KeyedImage> {
  const raw = await toRaw(input, options.maxEdge ?? 1024);
  const { coverage } = keyRaw(raw, { lightRim: true });
  if (coverage > 0.92 || keyResidue(raw) > 0.01) throw new Error("sprite background was not keyable");
  if (coverage < 0.01) throw new Error("sprite subject is empty");
  const bounds = alphaBounds(raw);
  if (!bounds) throw new Error("sprite subject is empty");
  const pad = Math.round(Math.max(bounds.width, bounds.height) * 0.02) + 2;
  const left = Math.max(0, bounds.left - pad);
  const top = Math.max(0, bounds.top - pad);
  const width = Math.min(raw.width - left, bounds.width + pad * 2);
  const height = Math.min(raw.height - top, bounds.height + pad * 2);
  let image = sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).extract({ left, top, width, height });
  if (options.pixel) {
    // Real pixel art: shrink to a sprite-sized grid, then harden the alpha (no soft fringes).
    const target = Math.max(32, Math.min(256, options.pixelHeight ?? 128));
    const small = await image.resize({ height: Math.min(target, height), fit: "inside", kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
    for (let i = 3; i < small.data.length; i += 4) small.data[i] = small.data[i] >= 110 ? 255 : 0;
    const png = await sharp(small.data, { raw: { width: small.info.width, height: small.info.height, channels: 4 } }).png({ palette: true, colors: 64, compressionLevel: 9 }).toBuffer();
    return { buffer: png, width: small.info.width, height: small.info.height, coverage };
  }
  if (height > 768) image = sharp(await image.png().toBuffer()).resize({ height: 768, fit: "inside" });
  const { data, info } = await image.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer({ resolveWithObject: true });
  return { buffer: data, width: info.width, height: info.height, coverage };
}

/**
 * Makes a parallax layer wrap horizontally: the left band is cross-faded with the right end and
 * the right end is cut, so tiling the image side by side shows no seam.
 */
export function seamlessX(raw: Raw, bandFraction = 0.12): Raw {
  const { data, width, height } = raw;
  const band = Math.max(2, Math.round(width * bandFraction));
  const outWidth = width - band;
  const out = Buffer.alloc(outWidth * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const o = (y * outWidth + x) * 4;
      const a = (y * width + x) * 4;
      if (x < band) {
        const t = x / band;
        const b = (y * width + outWidth + x) * 4;
        // Blend premultiplied by alpha. Keyed-out pixels keep the backdrop magenta in their RGB (alpha 0), so a plain
        // per-channel mix would smear that magenta into every pixel where scenery meets sky across the seam - a purple
        // smudge that then repeats once per tile.
        const wb = (1 - t) * data[b + 3];
        const wa = t * data[a + 3];
        const sum = wa + wb;
        if (sum > 0) for (let c = 0; c < 3; c += 1) out[o + c] = Math.round((data[b + c] * wb + data[a + c] * wa) / sum);
        out[o + 3] = Math.round(data[b + 3] * (1 - t) + data[a + 3] * t);
      } else {
        data.copy(out, o, a, a + 4);
      }
    }
  }
  return { data: out, width: outWidth, height };
}

/** Share of opaque pixels in the top `fraction` of the image. */
export function topOpacity(raw: Raw, fraction: number) {
  const rows = Math.max(1, Math.round(raw.height * fraction));
  let opaque = 0;
  for (let p = 0; p < raw.width * rows; p += 1) if (raw.data[p * 4 + 3] > 127) opaque += 1;
  return opaque / (raw.width * rows);
}
/** Share of visible pixels that are still backdrop magenta after keying. */
export function keyResidue(raw: Raw) {
  let visible = 0;
  let magenta = 0;
  for (let i = 0; i < raw.data.length; i += 4) {
    if (raw.data[i + 3] < 128) continue;
    visible += 1;
    if (raw.data[i] > 150 && raw.data[i + 2] > 150 && raw.data[i + 1] < 110) magenta += 1;
  }
  return visible ? magenta / visible : 0;
}
/** A parallax layer: opaque far layers are only made seamless; mid layers are keyed first. */
export async function prepareParallaxLayer(input: Buffer, options: { keyed: boolean; maxWidth?: number; pixel?: boolean }): Promise<KeyedImage> {
  const raw = await toRaw(input, options.maxWidth ?? 1600);
  let coverage = 1;
  if (options.keyed) {
    coverage = keyRaw(raw, { shaded: true }).coverage;
    if (coverage > 0.97 || coverage < 0.03) throw new Error("parallax layer was not keyable");
    // A mid layer must have an open sky: the top quarter mostly transparent and no key colour left.
    if (topOpacity(raw, 0.25) > 0.45 || keyResidue(raw) > 0.01) throw new Error("parallax layer was not keyable");
  }
  let seamless = seamlessX(raw);
  let image = sharp(seamless.data, { raw: { width: seamless.width, height: seamless.height, channels: 4 } });
  if (options.pixel) {
    const small = await image.resize({ height: 360, fit: "inside", kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });
    if (options.keyed) for (let i = 3; i < small.data.length; i += 4) small.data[i] = small.data[i] >= 110 ? 255 : 0;
    seamless = { data: small.data, width: small.info.width, height: small.info.height };
    image = sharp(seamless.data, { raw: { width: seamless.width, height: seamless.height, channels: 4 } });
  }
  const encoded = options.keyed
    ? await image.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer({ resolveWithObject: true })
    : await image.removeAlpha().jpeg({ quality: 86, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { buffer: encoded.data, width: encoded.info.width, height: encoded.info.height, coverage };
}
