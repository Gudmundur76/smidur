/**
 * Hand-built app icons for Amplify's own games (PWA install, desktop shortcut, APK, itch.io).
 * Nordic palette: moss #1E2B1F, bone #E8E1D1, ember #E0622A, glacier #7FB7C9, gold #C9A24B.
 * Pure geometry (no fonts) so sharp renders them identically everywhere.
 */
type GameIcon = { bg: [string, string]; art: string };

const GOLD = "#C9A24B", BONE = "#E8E1D1", EMBER = "#E0622A", GLACIER = "#7FB7C9", MOSS = "#1E2B1F";

const ICONS: Record<string, GameIcon> = {
  // Fehu rune carved in gold over an ember glow.
  "futhark-2d": {
    bg: ["#26382A", "#0C130E"],
    art: `<circle cx="256" cy="262" r="190" fill="${EMBER}" fill-opacity="0.22"/><circle cx="256" cy="262" r="120" fill="${EMBER}" fill-opacity="0.22"/>
<g stroke="${GOLD}" stroke-width="40" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M196 96 V416"/><path d="M196 192 L330 108"/><path d="M196 290 L330 206"/></g>
<g stroke="${BONE}" stroke-width="8" stroke-linecap="round" fill="none" stroke-opacity="0.55"><path d="M184 110 V400"/></g>`,
  },
  // Match-3: a 3x3 board of rune gems with one highlighted row.
  "rune-cascade": {
    bg: ["#2A2038", "#120D1A"],
    art: (() => {
      const colors = [EMBER, GOLD, GLACIER, GLACIER, EMBER, GOLD, GOLD, GLACIER, EMBER];
      return colors.map((c, i) => {
        const x = 96 + (i % 3) * 160, y = 96 + Math.floor(i / 3) * 160;
        const hot = Math.floor(i / 3) === 1;
        return `<g transform="translate(${x} ${y})"><path d="M0 -62 L62 0 L0 62 L-62 0 Z" fill="${c}" ${hot ? `stroke="${BONE}" stroke-width="10"` : ""}/><path d="M0 -62 L62 0 L0 0 Z" fill="#fff" fill-opacity="0.22"/><path d="M-14 -16 V16 M-14 0 L16 -18 M-14 8 L16 -10" stroke="${MOSS}" stroke-opacity="0.55" stroke-width="9" stroke-linecap="round" fill="none"/></g>`;
      }).join("") + `<rect x="24" y="224" width="464" height="144" rx="30" fill="none" stroke="${BONE}" stroke-opacity="0.5" stroke-width="8"/>`;
    })(),
  },
  // Stone guardian: a mossy standing stone with a sprout.
  "moss-warden": {
    bg: ["#2E4A32", "#0E1A10"],
    art: `<path d="M150 440 V210 Q150 96 256 96 Q362 96 362 210 V440 Z" fill="#8B8F86"/><path d="M150 440 V210 Q150 96 256 96 Q362 96 362 210 V440 Z" fill="none" stroke="${BONE}" stroke-opacity="0.5" stroke-width="10"/>
<path d="M150 330 Q200 300 240 330 Q290 360 362 316 V440 H150 Z" fill="#4F8A4B"/><path d="M150 372 Q210 346 262 376 Q310 400 362 372 V440 H150 Z" fill="#3B6E3B"/>
<circle cx="214" cy="226" r="16" fill="${GLACIER}"/><circle cx="298" cy="226" r="16" fill="${GLACIER}"/>
<path d="M256 150 V120 M256 128 Q226 96 196 112 Q214 144 256 128 M256 128 Q286 90 320 108 Q300 142 256 128" stroke="#7BC46A" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" fill="#7BC46A"/>`,
  },
  // Flame inside a dark cave mouth.
  "ember-hollow": {
    bg: ["#3A1D14", "#0D0706"],
    art: `<path d="M56 440 V300 Q56 90 256 90 Q456 90 456 300 V440 Z" fill="#150C0A" stroke="${BONE}" stroke-opacity="0.35" stroke-width="12"/>
<path d="M256 150 C300 218 350 252 336 332 C326 392 290 420 256 420 C220 420 186 392 176 332 C164 262 220 226 256 150 Z" fill="${EMBER}"/>
<path d="M256 250 C282 290 304 308 298 350 C294 382 276 396 256 396 C236 396 218 382 214 350 C208 312 238 290 256 250 Z" fill="${GOLD}"/>
<path d="M256 330 C268 346 276 356 272 372 C270 382 264 388 256 388 C248 388 242 382 240 372 C236 356 246 346 256 330 Z" fill="#FFF1CC"/>`,
  },
  // Longship on a glacier-blue fjord.
  "fjord-rally": {
    bg: ["#3E7C93", "#0F2A38"],
    art: `<path d="M256 86 V320" stroke="${BONE}" stroke-width="12" stroke-linecap="round"/><path d="M262 100 L386 290 H262 Z" fill="${EMBER}"/><path d="M262 100 L386 290 H262 Z" fill="none" stroke="${BONE}" stroke-width="8" stroke-linejoin="round"/>
<path d="M82 316 H430 Q410 392 330 404 H182 Q102 392 82 316 Z" fill="${GOLD}"/><path d="M82 316 Q70 290 92 262" stroke="${GOLD}" stroke-width="16" stroke-linecap="round" fill="none"/>
<path d="M60 436 Q108 410 156 436 T252 436 T348 436 T444 436" stroke="${BONE}" stroke-width="14" stroke-linecap="round" fill="none"/>`,
  },
  // Strike ship under aurora ribbons.
  "aurora-strike": {
    bg: ["#10243A", "#050A12"],
    art: `<path d="M0 150 Q120 60 230 130 T512 90 V190 Q380 240 250 190 T0 250 Z" fill="#5FE0A8" fill-opacity="0.45"/><path d="M0 220 Q130 140 250 210 T512 170 V250 Q380 300 250 262 T0 310 Z" fill="${GLACIER}" fill-opacity="0.4"/>
<path d="M256 150 L336 400 L256 356 L176 400 Z" fill="${BONE}"/><path d="M256 150 L296 280 L256 262 Z" fill="#fff" fill-opacity="0.5"/><path d="M256 356 L292 430 L256 412 L220 430 Z" fill="${EMBER}"/>`,
  },
};

export function hasGameIcon(slug: string): boolean {
  return Object.hasOwn(ICONS, slug);
}

/** Full icon SVG in the same structure as the generic one (defs, rect, scaled <g>) so adaptive-icon code can split it. */
export function gameIconSvg(slug: string, maskable: boolean): string | null {
  const icon = ICONS[slug];
  if (!icon) return null;
  const radius = maskable ? 0 : 112;
  const inset = maskable ? 0.14 : 0;
  const scale = 1 - inset * 2;
  const offset = 512 * inset;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${icon.bg[0]}"/><stop offset="1" stop-color="${icon.bg[1]}"/></linearGradient><clipPath id="c"><rect width="512" height="512" rx="${radius}"/></clipPath></defs>
<rect width="512" height="512" rx="${radius}" fill="url(#g)"/>
<g transform="translate(${offset} ${offset}) scale(${scale})"><g clip-path="url(#c)">${icon.art}</g></g>
</svg>`;
}

export function gameIconBackground(slug: string): string | null {
  const icon = ICONS[slug];
  return icon ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${icon.bg[0]}"/><stop offset="1" stop-color="${icon.bg[1]}"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/></svg>` : null;
}
