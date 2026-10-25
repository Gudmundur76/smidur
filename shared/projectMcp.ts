/** Owner settings for a project's public MCP endpoint. Shared by server (enforcement) and Builder (UI). */
export const PROJECT_MCP_TOOLS = [
  { id: "get_info", write: false, is: "Yfirlit yfir leikinn", en: "Game overview" },
  { id: "get_game_info", write: false, is: "Nánari upplýsingar og stýringar", en: "Details and controls" },
  { id: "get_faq", write: false, is: "Algengar spurningar", en: "FAQ" },
  { id: "search_content", write: false, is: "Leit í efni leiksins", en: "Search the game's content" },
  { id: "get_play_link", write: false, is: "Tengill til að spila", en: "Play link" },
] as const;
export type ProjectMcpToolId = (typeof PROJECT_MCP_TOOLS)[number]["id"];
export type ProjectMcpSettings = { enabled: boolean; tools: ProjectMcpToolId[] };
const ALL: ProjectMcpToolId[] = PROJECT_MCP_TOOLS.map(t => t.id);

/** null / garbage = defaults: on, every read-only tool. Unknown tool ids are dropped; write tools can never be listed. */
export function resolveMcpSettings(raw: unknown): ProjectMcpSettings {
  if (!raw || typeof raw !== "object") return { enabled: true, tools: [...ALL] };
  const v = raw as { enabled?: unknown; tools?: unknown };
  const tools = Array.isArray(v.tools) ? ALL.filter(id => (v.tools as unknown[]).includes(id)) : [...ALL];
  return { enabled: v.enabled !== false, tools };
}
