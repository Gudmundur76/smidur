import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { creditPurchases, projectBuilds, projects } from "../drizzle/schema";
import {
  DEFAULT_USD_ISK,
  VAT_RATE,
  creditValueFromPurchases,
  summarizeEconomics,
  type BuildEconomicsRow,
  type EconomicsPeriod,
} from "../shared/economics";
import { getDb } from "./db";

/** Upper bound on builds loaded per report; the report says so when it is reached. */
export const MAX_ECONOMICS_ROWS = 5000;
const OPENROUTER_KEY_URL = "https://openrouter.ai/api/v1/key";
const OPENROUTER_CACHE_MS = 60_000;
const OPENROUTER_TIMEOUT_MS = 8_000;

export function resolveUsdIskRate(env: Record<string, string | undefined> = process.env) {
  const parsed = Number(env.USD_ISK_RATE);
  return Number.isFinite(parsed) && parsed >= 50 && parsed <= 500 ? { rate: parsed, source: "env" as const } : { rate: DEFAULT_USD_ISK, source: "default" as const };
}

export type OpenRouterKeyStatus = { limitUsd: number | null; remainingUsd: number | null; usageUsd: number };

let keyCache: { at: number; value: OpenRouterKeyStatus | null } | null = null;

export function resetOpenRouterKeyCache() {
  keyCache = null;
}

/** Spend/limit of the configured OpenRouter key; null when unconfigured or unreachable. Never returns the key. */
export async function getOpenRouterKeyStatus(
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): Promise<OpenRouterKeyStatus | null> {
  const key = env.OPENROUTER_API_KEY?.trim();
  if (!key) return null;
  if (keyCache && now - keyCache.at < OPENROUTER_CACHE_MS) return keyCache.value;
  let value: OpenRouterKeyStatus | null = null;
  try {
    const response = await fetchImpl(OPENROUTER_KEY_URL, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
    });
    if (response.ok) {
      const body = (await response.json()) as { data?: { limit?: unknown; limit_remaining?: unknown; usage?: unknown } };
      const toNumber = (input: unknown) => (typeof input === "number" && Number.isFinite(input) ? input : null);
      const data = body.data ?? {};
      value = { limitUsd: toNumber(data.limit), remainingUsd: toNumber(data.limit_remaining), usageUsd: toNumber(data.usage) ?? 0 };
    }
  } catch {
    value = null;
  }
  keyCache = { at: now, value };
  return value;
}

export async function loadEconomicsReport(input: { days: EconomicsPeriod; now?: Date; fetchImpl?: typeof fetch; env?: Record<string, string | undefined> }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - input.days * 86_400_000);

  const [rows, [allPaid], [periodPaid], openRouter] = await Promise.all([
    db
      .select({
        id: projectBuilds.id,
        projectId: projectBuilds.projectId,
        projectName: projects.name,
        kind: projectBuilds.kind,
        status: projectBuilds.status,
        model: projectBuilds.model,
        creditsCharged: projectBuilds.creditsCharged,
        llmCalls: projectBuilds.llmCalls,
        unpricedCalls: projectBuilds.unpricedCalls,
        promptTokens: projectBuilds.promptTokens,
        completionTokens: projectBuilds.completionTokens,
        costMicroUsd: projectBuilds.costMicroUsd,
        createdAt: projectBuilds.createdAt,
        finishedAt: projectBuilds.finishedAt,
      })
      .from(projectBuilds)
      .innerJoin(projects, eq(projects.id, projectBuilds.projectId))
      // Manual code saves cost nothing and use no model; they are not builds for economics.
      .where(and(gte(projectBuilds.createdAt, since), ne(projectBuilds.kind, "manual")))
      .orderBy(desc(projectBuilds.createdAt))
      .limit(MAX_ECONOMICS_ROWS + 1),
    db
      .select({ amountIsk: sql<number>`coalesce(sum(${creditPurchases.amountIsk}), 0)`, credits: sql<number>`coalesce(sum(${creditPurchases.credits}), 0)` })
      .from(creditPurchases)
      .where(eq(creditPurchases.status, "paid")),
    db
      .select({
        count: sql<number>`count(*)`,
        amountIsk: sql<number>`coalesce(sum(${creditPurchases.amountIsk}), 0)`,
        credits: sql<number>`coalesce(sum(${creditPurchases.credits}), 0)`,
      })
      .from(creditPurchases)
      .where(and(eq(creditPurchases.status, "paid"), gte(creditPurchases.paidAt, since))),
    getOpenRouterKeyStatus(input.fetchImpl, input.env),
  ]);

  const truncated = rows.length > MAX_ECONOMICS_ROWS;
  const buildRows: BuildEconomicsRow[] = rows
    .slice(0, MAX_ECONOMICS_ROWS)
    .flatMap(row => (row.kind === "manual" ? [] : [{ ...row, kind: row.kind }]));
  const usd = resolveUsdIskRate(input.env);
  const creditValue = creditValueFromPurchases([{ amountIsk: Number(allPaid?.amountIsk ?? 0), credits: Number(allPaid?.credits ?? 0) }]);
  const summary = summarizeEconomics(buildRows, { usdIsk: usd.rate, creditValueIsk: creditValue.valueIsk });
  const periodAmountIsk = Number(periodPaid?.amountIsk ?? 0);

  return {
    periodDays: input.days,
    generatedAt: now,
    truncated,
    assumptions: {
      usdIsk: usd.rate,
      usdIskSource: usd.source,
      creditValueIsk: creditValue.valueIsk,
      creditValueSource: creditValue.source,
      vatRate: VAT_RATE,
    },
    purchases: {
      count: Number(periodPaid?.count ?? 0),
      amountIsk: periodAmountIsk,
      amountExVatIsk: periodAmountIsk / (1 + VAT_RATE),
      credits: Number(periodPaid?.credits ?? 0),
    },
    openRouter,
    ...summary,
  };
}

export type EconomicsReport = Awaited<ReturnType<typeof loadEconomicsReport>>;
