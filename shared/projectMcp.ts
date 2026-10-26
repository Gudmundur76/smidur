/** Owner settings for a project's public MCP endpoint. Shared by server (enforcement) and Builder (UI). */
export const PROJECT_MCP_TOOLS = [
  { id: "get_info", write: false, is: "Yfirlit yfir leikinn", en: "Game overview" },
  { id: "get_game_info", write: false, is: "Nánari upplýsingar og stýringar", en: "Details and controls" },
  { id: "get_faq", write: false, is: "Algengar spurningar", en: "FAQ" },
  { id: "search_content", write: false, is: "Leit í efni leiksins", en: "Search the game's content" },
  { id: "get_play_link", write: false, is: "Tengill til að spila", en: "Play link" },
  { id: "get_leaderboard", write: false, is: "Stigatafla (nafnlaus: vefur og Telegram)", en: "Leaderboard (anonymous: web and Telegram)" },
  { id: "get_daily_challenge", write: false, is: "Dagleg áskorun: stigatafla dagsins", en: "Daily challenge: today's board" },
] as const;
/** Read-only tools for published websites (no write tools exist yet). */
export const SITE_MCP_TOOLS = [
  { id: "get_info", write: false, is: "Yfirlit yfir vefinn", en: "Website overview" },
  { id: "get_pages", write: false, is: "Listi yfir síður", en: "List of pages" },
  { id: "get_page", write: false, is: "Texti einnar síðu", en: "Text of one page" },
  { id: "search_content", write: false, is: "Leit í texta vefsins", en: "Search the site's text" },
  { id: "list_entities", write: false, is: "Listi yfir opin gagnasöfn", en: "List shared data collections" },
  { id: "list_items", write: false, is: "Færslur úr völdum gagnasöfnum", en: "Records from chosen collections" },
  { id: "get_item", write: false, is: "Ein færsla úr völdum gagnasöfnum", en: "One record from chosen collections" },
  { id: "submit_contact_form", write: true, is: "Senda skilaboð í opið form (slökkt sjálfgefið, staðfesting)", en: "Send a message through an open form (off by default, confirmation)" },
  { id: "create_item", write: true, is: "Búa til færslu (innskráning + staðfesting)", en: "Create a record (sign-in + confirmation)" },
  { id: "update_item", write: true, is: "Breyta færslu (innskráning + staðfesting)", en: "Update a record (sign-in + confirmation)" },
] as const;
/** Write tools exist only for apps, are never on by default, and there is deliberately no delete tool. */
export const WRITE_MCP_TOOLS: readonly ProjectMcpToolId[] = ["create_item", "update_item"];
/** Never on by default: the authenticated write tools plus the anonymous contact-form tool (it sends a message to the site owner). */
export const OFF_BY_DEFAULT_MCP_TOOLS: readonly string[] = ["create_item", "update_item", "submit_contact_form"];
export type ProjectMcpToolId = (typeof PROJECT_MCP_TOOLS)[number]["id"] | (typeof SITE_MCP_TOOLS)[number]["id"];
/** `entities` = data collections the owner chose to expose read-only. Default none; the server re-checks eligibility on every read. */
export type ProjectMcpSettings = { enabled: boolean; tools: ProjectMcpToolId[]; entities: string[]; writeEntities: string[] };
const ALL: ProjectMcpToolId[] = PROJECT_MCP_TOOLS.map(t => t.id);
const KNOWN = new Set<string>([...ALL, ...SITE_MCP_TOOLS.map(t => t.id)]);

/** null / garbage = defaults: on, every read-only tool. Unknown tool ids are dropped; write tools can never be listed. */
export function resolveMcpSettings(raw: unknown, available: ProjectMcpToolId[] = ALL): ProjectMcpSettings {
  if (!raw || typeof raw !== "object") return { enabled: true, tools: available.filter(id => !OFF_BY_DEFAULT_MCP_TOOLS.includes(id)), entities: [], writeEntities: [] };
  const v = raw as { enabled?: unknown; tools?: unknown };
  const tools = Array.isArray(v.tools) ? available.filter(id => KNOWN.has(id) && (v.tools as unknown[]).includes(id)) : available.filter(id => !OFF_BY_DEFAULT_MCP_TOOLS.includes(id));
  const idList = (x: unknown) => Array.isArray(x) ? [...new Set(x.filter((e): e is string => typeof e === "string" && /^[a-z][a-z0-9-]{0,48}$/.test(e)))].slice(0, 30) : [];
  return { enabled: v.enabled !== false, tools, entities: idList((v as { entities?: unknown }).entities), writeEntities: idList((v as { writeEntities?: unknown }).writeEntities) };
}
