/**
 * Phase 77 — CC0 game asset library: shared types, lookup and prompt-driven selection.
 *
 * The catalogue (`shared/gameAssetCatalog.json`) is produced by `scripts/build-game-assets.ts`.
 * Every asset is a single optimised file in project storage served by `/api/game-assets/<id>`.
 * Selection is deterministic keyword scoring, so the same prompt always gets the same shortlist.
 */
export type GameAssetKind = "model" | "character" | "hdri" | "texture";
export type GameAssetStyle = "stylized" | "realistic";

export type GameAsset = {
  id: string;
  key: string;
  maps?: Record<string, string>;
  bytes: number;
  source: "quaternius" | "kaykit" | "polyhaven";
  license: "CC0";
  style: GameAssetStyle;
  kind: GameAssetKind;
  pack: string;
  name: string;
  tags: string[];
  /** Bounding box size in metres (x, y, z) and the lowest y, for models/characters. */
  size?: [number, number, number];
  minY?: number;
  triangles?: number;
  animations?: { name: string; duration: number }[];
  skinned?: boolean;
};

export type GameAssetCatalog = { version: 1; generatedAt: string; assets: GameAsset[] };

export const GAME_ASSET_ROUTE = "/api/game-assets/";
export const GAME_ASSET_ID_PATTERN = /^(q|kk|ph|hdri|tex)\/[a-z0-9_]+(\/[a-z0-9_]+)?$/;

export function gameAssetUrl(id: string, slot?: string) {
  return `${GAME_ASSET_ROUTE}${id}${slot ? `/${slot}` : ""}`;
}

const STOP = new Set([
  "the", "and", "with", "for", "from", "into", "that", "this", "game", "games", "player", "players", "build", "make",
  "use", "using", "each", "all", "are", "has", "have", "will", "can", "while", "when", "between", "over", "under",
  "english", "text", "screen", "button", "buttons", "ui", "hud", "mode", "click", "key", "keys", "score", "level",
  "waves", "wave", "boss", "phase", "phases", "3d", "browser", "real", "realistic", "style", "like", "not", "no",
]);

/** Synonyms that map prompt vocabulary onto catalogue tags. */
const SYNONYMS: Record<string, string[]> = {
  viking: ["viking", "medieval", "barbarian", "axe", "shield", "boat"],
  norse: ["viking", "medieval", "rune", "barbarian", "nature", "rock"],
  undead: ["skeleton", "zombie", "ghost"],
  draugr: ["skeleton", "zombie", "warrior"],
  zombie: ["zombie", "skeleton"],
  dragon: ["dragon", "dinosaur", "monster"],
  serpent: ["dragon", "snake", "monster"],
  giant: ["giant", "golem", "monster", "ogre"],
  wolf: ["wolf", "fox", "husky", "dog"],
  hound: ["wolf", "dog", "husky"],
  forest: ["tree", "pine", "bush", "grass", "rock", "nature", "forest"],
  tree: ["tree", "pine", "trunk", "bark", "nature"],
  roots: ["tree", "root", "trunk", "bark", "nature"],
  snow: ["snow", "winter", "ice", "pine"],
  ice: ["ice", "snow", "winter", "crystal"],
  fire: ["fire", "torch", "lava", "campfire"],
  lava: ["lava", "fire", "rock"],
  water: ["water", "boat", "ship", "dock"],
  harbor: ["dock", "crate", "container", "ship", "boat", "crane"],
  container: ["container", "crate", "barrel", "industrial"],
  industrial: ["industrial", "pipe", "crate", "barrel", "container", "metal"],
  city: ["building", "street", "car", "city", "road"],
  street: ["street", "car", "road", "building", "light"],
  space: ["space", "spaceship", "planet", "rocket", "astronaut", "sci"],
  scifi: ["sci", "fi", "space", "robot", "mech", "gun"],
  robot: ["robot", "mech", "android"],
  mech: ["mech", "robot"],
  soldier: ["soldier", "gun", "rifle", "character"],
  knight: ["knight", "sword", "shield", "castle"],
  dungeon: ["dungeon", "wall", "torch", "chest", "barrel", "skeleton"],
  castle: ["castle", "tower", "wall", "medieval"],
  pirate: ["pirate", "ship", "barrel", "chest", "cannon"],
  farm: ["farm", "crop", "fence", "barn", "animal"],
  racing: ["car", "road", "tire", "track"],
  car: ["car", "vehicle", "road"],
  weapon: ["sword", "axe", "gun", "rifle", "bow", "shield"],
  gun: ["gun", "pistol", "rifle", "shotgun"],
  rifle: ["rifle", "gun"],
  axe: ["axe"],
  sword: ["sword"],
  ship: ["ship", "boat"],
  longship: ["boat", "ship", "viking"],
  stone: ["rock", "stone", "wall"],
  rock: ["rock", "stone", "cliff", "boulder"],
  night: ["night", "moon", "dark"],
  sunset: ["sunset", "sunrise", "evening"],
  aurora: ["night", "snow", "sky"],
  mist: ["overcast", "fog", "mist"],
  rain: ["overcast", "rain", "wet"],
  desert: ["sand", "desert", "cactus", "rock"],
  cyberpunk: ["cyberpunk", "neon", "street", "car", "city"],
  horror: ["halloween", "grave", "skeleton", "ghost", "pumpkin"],
  graveyard: ["grave", "tomb", "halloween", "fence"],
  animal: ["animal", "deer", "fox", "wolf", "horse"],
  hero: ["character", "knight", "barbarian", "adventurer"],
  wanderer: ["character", "rogue", "hooded", "adventurer"],
  hooded: ["hooded", "rogue"],
};

export function promptTerms(text: string) {
  const raw = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(word => word.length > 2 && !STOP.has(word));
  const terms = new Map<string, number>();
  for (const word of raw) {
    const singular = word.endsWith("s") && word.length > 4 ? word.slice(0, -1) : word;
    terms.set(singular, (terms.get(singular) ?? 0) + 2);
    for (const synonym of SYNONYMS[singular] ?? []) terms.set(synonym, (terms.get(synonym) ?? 0) + 1);
  }
  return terms;
}

/** Realistic unless the prompt asks for a stylised look. */
export function preferredGameStyle(text: string): GameAssetStyle {
  return /\b(low[- ]?poly|styli[sz]ed|cartoon|cute|toon|voxel|chibi|cozy|casual|kids?)\b/i.test(text) ? "stylized" : "realistic";
}

function scoreAsset(asset: GameAsset, terms: Map<string, number>, style: GameAssetStyle) {
  let score = 0;
  const haystack = new Set([...asset.tags, ...asset.name.split(" "), ...asset.pack.split("_")]);
  for (const [term, weight] of terms) if (haystack.has(term)) score += weight;
  if (score === 0) return 0;
  if (asset.style === style) score *= 1.6;
  if (asset.kind === "character" && (asset.animations?.length ?? 0) >= 4) score *= 1.25;
  if ((asset.triangles ?? 0) > 60_000) score *= 0.7;
  return score;
}

export type GameAssetSelection = {
  style: GameAssetStyle;
  characters: GameAsset[];
  models: GameAsset[];
  hdris: GameAsset[];
  textures: GameAsset[];
};

/** Pick a coherent, bounded shortlist for one game prompt. */
export function selectGameAssets(
  catalog: Pick<GameAssetCatalog, "assets">,
  text: string,
  limits = { characters: 8, models: 28, hdris: 3, textures: 6 },
): GameAssetSelection {
  const terms = promptTerms(text);
  const style = preferredGameStyle(text);
  const ranked = (kind: GameAssetKind, max: number, perPack = 6) => {
    const scored = catalog.assets
      .filter(asset => asset.kind === kind)
      .map(asset => ({ asset, score: scoreAsset(asset, terms, style) }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.asset.id.localeCompare(b.asset.id));
    const picked: GameAsset[] = [];
    const packs = new Map<string, number>();
    const names = new Set<string>();
    for (const { asset } of scored) {
      if (picked.length >= max) break;
      const base = asset.name.replace(/\s*\d+$/, "");
      if (names.has(`${asset.pack}:${base}`) && kind !== "character") continue;
      const used = packs.get(asset.pack) ?? 0;
      if (used >= perPack) continue;
      packs.set(asset.pack, used + 1);
      names.add(`${asset.pack}:${base}`);
      picked.push(asset);
    }
    return picked;
  };
  const hdris = ranked("hdri", limits.hdris, 3);
  if (!hdris.length) {
    const fallback = catalog.assets.find(asset => asset.kind === "hdri" && asset.tags.includes(/night|dark/.test(text) ? "night" : "outdoor"));
    if (fallback) hdris.push(fallback);
  }
  return {
    style,
    characters: ranked("character", limits.characters, 4),
    models: ranked("model", limits.models, 8),
    hdris,
    textures: ranked("texture", limits.textures, 6),
  };
}

function sizeText(asset: GameAsset) {
  return asset.size ? `${asset.size.map(n => n.toFixed(1)).join("×")} m` : "";
}

/** Compact prompt block listing the selected assets and exactly how to load them. */
export function gameAssetPromptBlock(selection: GameAssetSelection) {
  const total = selection.characters.length + selection.models.length + selection.hdris.length + selection.textures.length;
  if (!total) return "";
  const line = (asset: GameAsset) => {
    const clips = asset.animations?.length
      ? ` · clips: ${asset.animations.slice(0, 14).map(clip => clip.name.slice(clip.name.lastIndexOf("|") + 1)).join(", ")}${asset.animations.length > 14 ? "…" : ""}`
      : "";
    return `- "${asset.id}" — ${asset.name} (${asset.style}, ${sizeText(asset)}${asset.triangles ? `, ${Math.round(asset.triangles / 1000)}k tris` : ""})${clips}`;
  };
  const parts = [
    "EIGNASAFN (CC0, hýst hjá Amplify — notaðu ÞESSAR eignir í stað frumstæðra forma þar sem þær passa):",
    "Hleðsla: `import { loadAsset, loadCharacter, loadEnvironment, loadSurfaceSet, placeOnGround } from \"@amplify/game/assets\";`",
    "- `const tree = await loadAsset(\"<id>\", { height?: metrar, castShadow?: true })` → THREE.Group (sjálfvirkt kvarðað, botn á y=0, klónanlegt með `tree.clone(true)`).",
    "- `const hero = await loadCharacter(\"<id>\", { height: 1.8 })` → { root, play(name, { fade?, loop? }), clips, update(dt) } — kallaðu `hero.update(dt)` í game loop; notaðu raunveruleg clip-nöfn hér að neðan.",
    "- `await loadEnvironment(kit, \"<hdri-id>\", { background?: false })` setur IBL-lýsingu (og himinn ef background) á render kit.",
    "- `const mat = await loadSurfaceSet(\"<tex-id>\", { repeat: [8, 8] })` → MeshStandardMaterial með map/normal/ARM.",
    "Reglur: hlaðið titilskjá + fyrstu bylgju fyrst og restina í bakgrunni (Promise.all, sýna framvindu); endurnýtið með clone(true) / InstancedMesh fyrir mörg eintök (gróður, steinar); haldið ~60 FPS (samtals < 1.5M þríhyrningar á skjá). Eignir sem bila mega ekki fella leikinn — notið try/catch og procedural varaform.",
    `Stíll: ${selection.style === "realistic" ? "raunsær (Poly Haven PBR fyrst, stílfærðar eignir aðeins þar sem raunsæjar vantar og þá með dökkum, veðruðum efnum)" : "stílfærður (Quaternius/KayKit)"}.`,
  ];
  if (selection.characters.length) parts.push("Persónur (með beinagrind og hreyfingum):", ...selection.characters.map(line));
  if (selection.models.length) parts.push("Líkön:", ...selection.models.map(line));
  if (selection.hdris.length) parts.push("Umhverfislýsing (HDRI):", ...selection.hdris.map(asset => `- "${asset.id}" — ${asset.name} (${asset.tags.slice(0, 6).join(", ")})`));
  if (selection.textures.length) parts.push("PBR-yfirborð:", ...selection.textures.map(asset => `- "${asset.id}" — ${asset.name}`));
  return parts.join("\n");
}
