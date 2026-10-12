/**
 * Phase 70 — "Velja hluta": an element the user clicked in the live preview. The sandboxed frame
 * reports a small, text-only descriptor; the server turns it into an edit-prompt block and ranks the
 * source files most likely to render it (text and class matches), so the model edits the right spot.
 */
export type ElementSelection = {
  tag: string;
  text: string;
  classes: string[];
  /** Up to 4 ancestors, nearest first, e.g. `section.hero`, `header`. */
  ancestors: string[];
  route: string;
  /** alt / aria-label / href / placeholder — whichever the element has. */
  attributes: Record<string, string>;
};

const TAG = /^[a-z][a-z0-9-]{0,24}$/;
const ATTRIBUTE_KEYS = ["alt", "aria-label", "href", "placeholder", "role", "type", "id"] as const;

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/** Validates an untrusted descriptor (from postMessage or the API). Returns null when unusable. */
export function normalizeSelection(input: unknown): ElementSelection | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const tag = clean(raw.tag, 24).toLowerCase();
  if (!TAG.test(tag)) return null;
  const classes = (Array.isArray(raw.classes) ? raw.classes : [])
    .map(value => clean(value, 60))
    .filter(value => /^[A-Za-z0-9_:/.[\]#%-]+$/.test(value))
    .slice(0, 12);
  const ancestors = (Array.isArray(raw.ancestors) ? raw.ancestors : []).map(value => clean(value, 80)).filter(Boolean).slice(0, 4);
  const attributes: Record<string, string> = {};
  if (raw.attributes && typeof raw.attributes === "object") {
    for (const key of ATTRIBUTE_KEYS) {
      const value = clean((raw.attributes as Record<string, unknown>)[key], 160);
      if (value) attributes[key] = value;
    }
  }
  const route = clean(raw.route, 120) || "/";
  return { tag, text: clean(raw.text, 240), classes, ancestors, route: route.startsWith("/") ? route : `/${route}`, attributes };
}

/** Short human label for chat chips: `<h1> „Byggjum framtíðina“`. */
export function selectionLabel(selection: ElementSelection) {
  const text = selection.text || selection.attributes.alt || selection.attributes["aria-label"] || selection.attributes.placeholder || "";
  const short = text.length > 48 ? `${text.slice(0, 47)}…` : text;
  return short ? `<${selection.tag}> „${short}“` : `<${selection.tag}>${selection.classes[0] ? ` .${selection.classes[0]}` : ""}`;
}

export const SELECTION_MARKER = "\n\n[[VALINN HLUTI]]\n";

type SourceFile = { path: string; content: string };

/** Rank files by how strongly they reference the selection's text, attributes and classes. */
export function rankSelectionFiles(selection: ElementSelection, files: SourceFile[]) {
  const needles: Array<{ value: string; weight: number }> = [];
  const words = selection.text.split(/(?<=[.!?])\s+|\s{2,}/)[0] ?? "";
  if (selection.text.length >= 3) needles.push({ value: selection.text.slice(0, 60), weight: 10 });
  if (words.length >= 3 && words !== selection.text) needles.push({ value: words.slice(0, 40), weight: 6 });
  for (const value of Object.values(selection.attributes)) if (value.length >= 3) needles.push({ value: value.slice(0, 60), weight: 5 });
  for (const value of selection.classes) if (value.length >= 4) needles.push({ value, weight: 1 });
  return files
    .filter(file => file.path.endsWith(".tsx"))
    .map(file => ({ path: file.path, score: needles.reduce((sum, needle) => sum + (file.content.includes(needle.value) ? needle.weight : 0), 0) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 3)
    .map(entry => entry.path);
}

/** Prompt block appended after the user's request (after SELECTION_MARKER). */
export function describeSelection(selection: ElementSelection, files: SourceFile[]) {
  const lines = [
    "VALINN HLUTI (notandinn smellti á þetta í forskoðuninni; breytingin á við hann):",
    `- Element: <${selection.tag}>${selection.classes.length ? ` class="${selection.classes.join(" ")}"` : ""}`,
    `- Síða í appinu: ${selection.route}`,
  ];
  if (selection.text) lines.push(`- Sýnilegur texti: „${selection.text}“`);
  for (const [key, value] of Object.entries(selection.attributes)) lines.push(`- ${key}: „${value}“`);
  if (selection.ancestors.length) lines.push(`- Innan í: ${selection.ancestors.join(" › ")}`);
  const candidates = rankSelectionFiles(selection, files);
  lines.push(candidates.length ? `- Líklegast skilgreint í: ${candidates.join(", ")}` : "- Skrá fannst ekki sjálfkrafa (textinn gæti komið úr gagnafylki eða verið reiknaður) — finndu hana út frá texta og klösum.");
  return lines.join("\n");
}

/** Stored build request = user's words + marker + JSON descriptor (resolved against the files at build time). */
export function encodeSelectionRequest(request: string, selection: ElementSelection | null) {
  return selection ? `${request}${SELECTION_MARKER}${JSON.stringify(selection)}` : request;
}

export function decodeSelectionRequest(request: string): { text: string; selection: ElementSelection | null } {
  const index = request.indexOf(SELECTION_MARKER);
  if (index < 0) return { text: request, selection: null };
  let selection: ElementSelection | null = null;
  try {
    selection = normalizeSelection(JSON.parse(request.slice(index + SELECTION_MARKER.length)));
  } catch {
    selection = null;
  }
  return { text: request.slice(0, index), selection };
}
