/**
 * Phase 80 — generates and stores the public English game listing used for SEO/GEO on
 * /share/:slug (server/publishedPages.ts) and the visible "About" section (PublishedPreview).
 * Fail-soft: any LLM failure stores the deterministic fallback so the page is never empty.
 */
import { and, eq } from "drizzle-orm";
import { projects, projectVersions } from "../drizzle/schema";
import {
  fallbackGameListing,
  gameDimensionOfSpec,
  gameListingSchema,
  isGameSpec,
  normalizeGameListing,
  type GameListing,
} from "../shared/gameListing";
import { getDb, recordAiUsageEvents } from "./db";
import { planningChat, type PlanningDeps } from "./planningLlm";

const SYSTEM = `You write the public store listing for a free browser game, like a Steam / itch.io page, optimised for Google and AI answer engines (ChatGPT, Perplexity, Gemini).
Return ONLY JSON:
{"title": string (40-60 chars, starts with the game's name, e.g. "NAME — Norse 2D Action Platformer | Play Free"),
 "description": string (120-155 chars, concrete: genre, setting, core loop, "free in your browser"),
 "tagline": string (<= 100 chars, evocative one-liner),
 "about": string (2 short paragraphs, 90-150 words total, plain text, separate paragraphs with \\n\\n: premise and setting, then how a run plays),
 "genres": string[] (2-4, e.g. "Action", "Platformer", "Roguelite"),
 "keywords": string[] (4-8 search phrases people actually type, e.g. "norse mythology game"),
 "features": string[] (4-6 concrete bullet facts, <= 120 chars each),
 "controls": [{"input": "A / D or ◀ ▶", "action": "Move"}] (desktop keys and the touch buttons; 4-10 rows),
 "faq": [{"q": string, "a": string}] (3-5 questions a player would ask: is it free, does it work on mobile, how long is a run, what is the goal, how to unlock X; answers 1-3 sentences, factual)}
Rules:
- ENGLISH ONLY, even when the brief is Icelandic. Keep proper names exactly as written (diacritics included).
- Only state facts present in the brief. Never invent multiplayer, prices, platforms stores or release dates.
- It is free, runs in the web browser on desktop and mobile with no download.
- DIMENSION decides the visual wording: for 2d call it a "2D" game (side-scrolling / top-down as the brief implies) and NEVER call it 3D or third-person, even if the brief says so; for 3d you may say 3D.
- No marketing fluff ("ultimate", "epic adventure awaits"), no emoji, no markdown.`;

export type GenerateGameListingInput = {
  name: string;
  prompt: string;
  dimension: "2d" | "3d";
  ownerOpenId?: string;
  projectId?: number;
  signal?: AbortSignal;
};

export async function generateGameListing(input: GenerateGameListingInput, deps: PlanningDeps = {}): Promise<GameListing> {
  try {
    const reply = await planningChat<GameListing>({
      purpose: "game listing",
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `GAME NAME: ${input.name}\nDIMENSION: ${input.dimension}\nGAME BRIEF:\n${input.prompt.slice(0, 6000)}` },
      ],
      maxTokens: 1600,
      json: true,
      parse: content => {
        const unfenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
        const start = unfenced.indexOf("{");
        const end = unfenced.lastIndexOf("}");
        if (start < 0 || end <= start) throw new Error("no json");
        return normalizeGameListing(JSON.parse(unfenced.slice(start, end + 1)), { name: input.name, dimension: input.dimension, source: "llm" });
      },
      signal: input.signal,
      attemptTimeoutMs: 45_000,
      ...(input.ownerOpenId ? { usage: { ownerOpenId: input.ownerOpenId, projectId: input.projectId ?? null, projectBuildId: null, category: "marketing_copy" as const } } : {}),
    }, { recordUsage: event => recordAiUsageEvents([event]), ...deps });
    return reply.value;
  } catch (error) {
    console.warn("[GameListing] generation failed, using fallback", error instanceof Error ? error.message : "unknown");
    return fallbackGameListing({ name: input.name, prompt: input.prompt, dimension: input.dimension });
  }
}

/** Parses a stored listing (jsonb) defensively; null when absent or invalid. */
export function parseStoredListing(value: unknown): GameListing | null {
  const parsed = gameListingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const inflight = new Map<number, Promise<GameListing | null>>();

/**
 * Ensures a published game has a stored listing. Websites are skipped (returns null).
 * Regenerates when missing, when it is only the fallback, or when `force` is set.
 */
export async function ensureGameListing(projectId: number, opts: { force?: boolean; onStored?: (slug: string) => void } = {}): Promise<GameListing | null> {
  const running = inflight.get(projectId);
  if (running) return running;
  const job = (async () => {
    const db = await getDb();
    if (!db) return null;
    const [project] = await db
      .select({ id: projects.id, name: projects.name, prompt: projects.prompt, ownerOpenId: projects.ownerOpenId, publicSlug: projects.publicSlug, publishedVersion: projects.publishedVersion, listing: projects.listing })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!project?.publishedVersion || !project.publicSlug) return null;
    const [version] = await db
      .select({ spec: projectVersions.spec })
      .from(projectVersions)
      .where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.publishedVersion)))
      .limit(1);
    if (!version || !isGameSpec(version.spec)) return null;
    const existing = parseStoredListing(project.listing);
    const dimension = gameDimensionOfSpec(version.spec);
    if (existing && existing.source === "llm" && existing.dimension === dimension && !opts.force) return existing;
    const listing = await generateGameListing({ name: project.name, prompt: project.prompt, dimension, ownerOpenId: project.ownerOpenId, projectId });
    // Never replace a good LLM listing with a fallback after a transient failure.
    if (listing.source === "fallback" && existing?.source === "llm") return existing;
    await db.update(projects).set({ listing }).where(eq(projects.id, projectId));
    opts.onStored?.(project.publicSlug);
    return listing;
  })().finally(() => inflight.delete(projectId));
  inflight.set(projectId, job);
  return job;
}
