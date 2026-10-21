/**
 * Network packages for the product playable ad. Every network gets the same single self-contained HTML
 * (the click adapter inside handles MRAID, Meta, Google, TikTok); this only adds the wrapper files some
 * networks want and a README with the checks we have NOT been able to run for the advertiser.
 */
import { strToU8, zipSync } from "fflate";
import { buildProductAd, photoDataUri, validateProductAd, type ProductAdInput } from "./playableAdProduct";
import { PLAYABLE_MAX_BYTES } from "./playableAd";
import { buildGameAd, validateGameAd, type GameAdInput } from "./playableAdGame";

export type ProductAdRequest = Omit<ProductAdInput, "colors"> & {
  colors: { name: string; hex: string; /** png/jpeg/webp data URI, resized server-side */ imageData?: string }[];
};

const RAW_IMG = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
const MAX_RAW_IMAGE_BYTES = 4 * 1024 * 1024;

export async function buildProductAdBundle(req: ProductAdRequest): Promise<{ html: string; zip: Uint8Array; bytes: number; warnings: string[] }> {
  const colors: ProductAdInput["colors"] = [];
  for (const c of req.colors) {
    if (!c.imageData) { colors.push({ name: c.name, hex: c.hex }); continue; }
    const m = RAW_IMG.exec(c.imageData);
    if (!m) throw new Error("images must be png, jpeg or webp");
    const buf = Buffer.from(m[2], "base64");
    if (buf.length > MAX_RAW_IMAGE_BYTES) throw new Error("each image must be under 4 MB");
    colors.push({ name: c.name, hex: c.hex, image: await photoDataUri(buf) });
  }
  const html = buildProductAd({ ...req, colors });
  const check = validateProductAd(html);
  if (check.errors.length) throw new Error("ad failed validation: " + check.errors.join("; "));
  if (check.bytes > PLAYABLE_MAX_BYTES) throw new Error("ad is over 5 MB");
  const readme = `Playable ad: ${req.brand} ${req.product}
Size: ${(check.bytes / 1024).toFixed(0)} KB, single HTML file, no network requests.

Files
  playable.html        Meta, Google, AppLovin, Mintegral, Unity and similar (upload the single file).
  tiktok/              TikTok / Pangle: zip this folder (index.html + config.json).

Click-through is handled for MRAID, Meta (FbPlayableAd), Google (ExitApi) and TikTok (openAppStore),
with a plain window.open fallback for a browser.

NOT verified: we tested with simulated ad-network calls in a browser, not inside the live networks.
Each network's current spec and preview tool is the final check. Confirm file size, orientation and
required config fields there before you spend budget.
`;
  const files = {
    "playable.html": strToU8(html),
    "tiktok/index.html": strToU8(html),
    "tiktok/config.json": strToU8(JSON.stringify({ playable_orientation: 0, playable_languages: ["en"] }, null, 2)),
    "README.txt": strToU8(readme),
  };
  return { html, zip: zipSync(files, { level: 6 }), bytes: check.bytes, warnings: check.warnings };
}

/** Packages a playable ad made from a real, built game (see playableAdGame.ts). */
export async function buildGameAdBundle(input: GameAdInput): Promise<{ html: string; zip: Uint8Array; bytes: number; warnings: string[]; notes: string[] }> {
  const out = await buildGameAd(input);
  const check = validateGameAd(out.html);
  if (check.errors.length) throw new Error("ad failed validation: " + check.errors.join("; "));
  const readme = `Playable ad: ${input.title}
Size: ${(out.bytes / 1048576).toFixed(2)} MB, single HTML file.
This is the real game, running inside a sandboxed frame with the network blocked and in-memory storage.
Progress is not saved and online features are hidden. The ad adds tap-to-play, a ${Math.min(Math.max(Math.floor(input.seconds ?? 25), 10), 60)}-second countdown,
a persistent button and an end card. Click-through works for MRAID, Meta (FbPlayableAd), Google (ExitApi)
and TikTok (openAppStore), with a window.open fallback.
${out.notes.map((n) => "Note: " + n).join("\n")}
NOT verified: we tested in a desktop browser with the network blocked, not inside the live ad networks.
Game ads are heavier than most networks' recommended size. Check each network's current limit and preview tool
before you spend budget.
`;
  const files = {
    "playable.html": strToU8(out.html),
    "tiktok/index.html": strToU8(out.html),
    "tiktok/config.json": strToU8(JSON.stringify({ playable_orientation: 0, playable_languages: ["en"] }, null, 2)),
    "README.txt": strToU8(readme),
  };
  return { html: out.html, zip: zipSync(files, { level: 6 }), bytes: out.bytes, warnings: out.warnings, notes: out.notes };
}
