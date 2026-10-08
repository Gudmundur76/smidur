/**
 * Minimal RFC 9309 robots.txt evaluation for the user-initiated site importer.
 * The group for "amplifybot" applies if present, otherwise "*". Longest matching rule wins; on a tie
 * Allow wins. `*` matches any sequence and a trailing `$` anchors the end of the path.
 */
export type RobotsRules = { rules: Array<{ allow: boolean; pattern: string }>; crawlDelayMs?: number };
export const ALLOW_ALL: RobotsRules = { rules: [] };
export const DISALLOW_ALL: RobotsRules = { rules: [{ allow: false, pattern: "/" }] };
const OUR_AGENT = "amplifybot";

export function parseRobots(text: string): RobotsRules {
  type Group = { agents: string[]; rules: RobotsRules["rules"]; crawlDelayMs?: number };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.slice(0, 500_000).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      // An empty Disallow means "allow everything" and adds no rule.
      if (!value) continue;
      current.rules.push({ allow: key === "allow", pattern: value.startsWith("/") || value.startsWith("*") ? value : `/${value}` });
    } else if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelayMs = Math.min(seconds, 10) * 1000;
    }
  }
  const ours = groups.filter(group => group.agents.some(agent => agent !== "*" && OUR_AGENT.includes(agent.replace(/\/.*$/, ""))));
  const chosen = ours.length ? ours : groups.filter(group => group.agents.includes("*"));
  if (!chosen.length) return ALLOW_ALL;
  const delays = chosen.map(group => group.crawlDelayMs).filter((delay): delay is number => typeof delay === "number");
  return { rules: chosen.flatMap(group => group.rules), ...(delays.length ? { crawlDelayMs: Math.max(...delays) } : {}) };
}

function patternMatches(pattern: string, path: string) {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const regex = body.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${regex}${anchored ? "$" : ""}`).test(path);
}

/** Path including query, e.g. "/um-okkur?x=1". Percent-encoding is compared as given. */
export function isAllowedByRobots(rules: RobotsRules, pathWithQuery: string) {
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of rules.rules) {
    if (!patternMatches(rule.pattern, pathWithQuery)) continue;
    const length = rule.pattern.length;
    if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) best = { allow: rule.allow, length };
  }
  return best ? best.allow : true;
}
