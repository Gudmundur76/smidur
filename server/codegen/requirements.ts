import type { CodeFile } from "./files";

/**
 * Deterministic check that explicit, machine-checkable requirements in the user's idea
 * actually made it into the generated code. Cheap (no model call); a miss triggers one repair edit.
 */
export function missingRequirements(prompt: string, files: Pick<CodeFile, "path" | "content">[]): string[] {
  const all = files.map(f => f.content).join("\n");
  const lower = all.toLowerCase();
  const out: string[] = [];
  if (/local\s?storage|saved in (the |your )?browser|stored in (the |your )?browser|vistað í vafra|vistast í vafra/i.test(prompt) && !/localstorage/.test(lower)) {
    out.push("Progress/state must persist in the browser: read and write it with localStorage (wrapped in try/catch, JSON, with a versioned key) and restore it on load. Today it only lives in React state and is lost on reload.");
  }
  for (const url of new Set(prompt.match(/https?:\/\/[^\s"'”)<>]+/g) ?? [])) {
    const clean = url.replace(/[.,;]+$/, "");
    if (!all.includes(clean)) out.push(`The link ${clean} requested in the idea is missing; add it as a real <a href> exactly where the idea says.`);
  }
  const hexes = new Set((prompt.match(/#[0-9a-fA-F]{6}\b/g) ?? []).map(h => h.toLowerCase()));
  for (const hex of hexes) if (!lower.includes(hex)) out.push(`The requested brand color ${hex} is not used anywhere; apply it as a CSS variable and use it in the UI.`);
  if (/\btimed\b|\bcombo\b|\bstreak\b/i.test(prompt)) {
    for (const word of ["timed", "combo", "streak"]) {
      if (new RegExp(`\\b${word}\\b`, "i").test(prompt) && !new RegExp(word === "timed" ? "timer|countdown|seconds|setinterval|remaining" : word, "i").test(all)) {
        out.push(`The idea asks for a "${word}" mechanic but no code implements it.`);
      }
    }
  }
  return out;
}

export function buildRequirementFixRequest(missing: string[]): string {
  return [
    "Kröfuskoðun (sjálfvirk): eftirfarandi skýr atriði úr hugmynd notandans vantar í kóðann. Lagaðu þau öll án þess að breyta öðru:",
    ...missing.map((m, i) => `${i + 1}. ${m}`),
  ].join("\n");
}
