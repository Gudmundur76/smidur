import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { aiUsageEvents, creditPurchases, creditsLedger, marketingImageJobs, projectBuilds, projects } from "../drizzle/schema";
import {
  DEFAULT_MANUS_IMAGE_COST_USD,
  DEFAULT_STRIPE_FEE_RATE,
  DEFAULT_STRIPE_FIXED_FEE_ISK,
  DEFAULT_USD_ISK,
  OPENROUTER_CREDIT_FEE_RATE,
  VAT_RATE,
  buildCost,
  creditValueFromPurchases,
  marginRatio,
  netCreditValueIsk,
  summarizeEconomics,
  summarizeMarketingImages,
  summarizeUsageEvents,
  type AiUsageEventRow,
  type BuildEconomicsRow,
  type EconomicsPeriod,
  type MarketingImageEconomicsRow,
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

/** projectBuilds.model is varchar(128); staged builds join several model ids — clamp for the DB write. */
export function clampBuildModelColumn(model: string): string {
  return model.slice(0, 128);
}

export function resolveStripeFeeConfig(env: Record<string, string | undefined> = process.env) {
  const rate = Number(env.STRIPE_FEE_RATE);
  const fixed = Number(env.STRIPE_FIXED_FEE_ISK);
  return {
    rate: Number.isFinite(rate) && rate >= 0 && rate <= 0.1 ? rate : DEFAULT_STRIPE_FEE_RATE,
    fixedIsk: Number.isFinite(fixed) && fixed >= 0 && fixed <= 500 ? fixed : DEFAULT_STRIPE_FIXED_FEE_ISK,
  };
}

export function resolveEstimatedImageCostUsd(env: Record<string, string | undefined> = process.env) {
  if (env.MANUS_IMAGE_ESTIMATED_COST_USD === "null") return null;
  const parsed = Number(env.MANUS_IMAGE_ESTIMATED_COST_USD);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 10 ? parsed : DEFAULT_MANUS_IMAGE_COST_USD;
}

/** Estimated Stripe fees on the charged amount (fees apply to gross, not the VAT-exclusive part). */
export function estimateStripeFeesIsk(purchases: Array<{ amountIsk: number }>, config: { rate: number; fixedIsk: number }) {
  const amountIsk = purchases.reduce((sum, purchase) => sum + Math.max(0, purchase.amountIsk), 0);
  return amountIsk * config.rate + purchases.length * config.fixedIsk;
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

  const [rows, usageRows, marketingRows, [ledger], [allPaid], [allPaidCount], [periodPaid], openRouter] = await Promise.all([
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
      .select({
        id: aiUsageEvents.id,
        projectBuildId: aiUsageEvents.projectBuildId,
        category: aiUsageEvents.category,
        provider: aiUsageEvents.provider,
        model: aiUsageEvents.model,
        promptTokens: aiUsageEvents.promptTokens,
        completionTokens: aiUsageEvents.completionTokens,
        costMicroUsd: aiUsageEvents.costMicroUsd,
        estimated: aiUsageEvents.estimated,
        createdAt: aiUsageEvents.createdAt,
      })
      .from(aiUsageEvents)
      .where(gte(aiUsageEvents.createdAt, since))
      .orderBy(desc(aiUsageEvents.createdAt))
      .limit(MAX_ECONOMICS_ROWS * 8),
    db
      .select({
        id: marketingImageJobs.id,
        status: marketingImageJobs.status,
        quality: marketingImageJobs.quality,
        model: marketingImageJobs.model,
        creditsCharged: marketingImageJobs.creditsCharged,
        costMicroUsd: marketingImageJobs.costMicroUsd,
        createdAt: marketingImageJobs.createdAt,
        finishedAt: marketingImageJobs.finishedAt,
      })
      .from(marketingImageJobs)
      .where(gte(marketingImageJobs.createdAt, since))
      .orderBy(desc(marketingImageJobs.createdAt))
      .limit(MAX_ECONOMICS_ROWS),
    db
      .select({
        chargedCredits: sql<number>`coalesce(sum(case when ${creditsLedger.amount} < 0 then -${creditsLedger.amount} else 0 end), 0)`,
        refundedCredits: sql<number>`coalesce(sum(case when ${creditsLedger.amount} > 0 and (lower(${creditsLedger.idempotencyKey}) like '%refund%' or lower(${creditsLedger.reason}) like '%refund%' or lower(${creditsLedger.reason}) like '%endurgreið%') then ${creditsLedger.amount} else 0 end), 0)`,
      })
      .from(creditsLedger)
      .where(gte(creditsLedger.createdAt, since)),
    db
      .select({ amountIsk: sql<number>`coalesce(sum(${creditPurchases.amountIsk}), 0)`, credits: sql<number>`coalesce(sum(${creditPurchases.credits}), 0)` })
      .from(creditPurchases)
      .where(eq(creditPurchases.status, "paid")),
    db
      .select({ count: sql<number>`count(*)` })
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
  const usageEventRows: AiUsageEventRow[] = usageRows;
  const marketingImageRows: MarketingImageEconomicsRow[] = marketingRows;

  const usd = resolveUsdIskRate(input.env);
  const stripeConfig = resolveStripeFeeConfig(input.env);
  const allPurchaseRows = [{ amountIsk: Number(allPaid?.amountIsk ?? 0), credits: Number(allPaid?.credits ?? 0) }];
  const grossCreditValue = creditValueFromPurchases(allPurchaseRows);
  const allCredits = Number(allPaid?.credits ?? 0);
  const allPurchaseCount = Number(allPaidCount?.count ?? 0);
  const allPurchaseFees = allCredits > 0
    ? estimateStripeFeesIsk(Array.from({ length: allPurchaseCount }, () => ({ amountIsk: Number(allPaid?.amountIsk ?? 0) / Math.max(1, allPurchaseCount) })), stripeConfig)
    : estimateStripeFeesIsk([{ amountIsk: 4_900 }], stripeConfig);
  const netCreditValue = netCreditValueIsk(grossCreditValue.valueIsk, allPurchaseFees, allCredits > 0 ? allCredits : 100);
  const rates = { usdIsk: usd.rate, creditValueIsk: netCreditValue, estimatedImageCostUsd: resolveEstimatedImageCostUsd(input.env) };

  const buildSummary = summarizeEconomics(buildRows, rates, undefined, usageEventRows);
  const usageSummary = summarizeUsageEvents(usageEventRows, rates);
  const marketingImageSummary = summarizeMarketingImages(marketingImageRows, rates);
  const eventBuildIds = new Set(usageEventRows.map(event => event.projectBuildId).filter((id): id is number => id !== null));
  const legacyBuildCostUsd = buildRows
    .filter(row => !eventBuildIds.has(row.id) && row.llmCalls > 0)
    .reduce((sum, row) => sum + buildCost(row, rates).costUsd, 0);
  const totalCostUsd = usageSummary.costUsd + marketingImageSummary.costUsd + legacyBuildCostUsd;
  const totalCostIsk = totalCostUsd * usd.rate;

  const chargedCredits = Number(ledger?.chargedCredits ?? 0);
  const refundedCredits = Number(ledger?.refundedCredits ?? 0);
  const netConsumedCredits = Math.max(0, chargedCredits - refundedCredits);
  const revenueBeforePaymentFeesIsk = netConsumedCredits * grossCreditValue.valueIsk;
  const revenueIsk = netConsumedCredits * netCreditValue;
  const allocatedPaymentFeesIsk = Math.max(0, revenueBeforePaymentFeesIsk - revenueIsk);
  const periodAmountIsk = Number(periodPaid?.amountIsk ?? 0);
  const periodPurchaseCount = Number(periodPaid?.count ?? 0);
  const periodPaymentFeesIsk = estimateStripeFeesIsk(
    Array.from({ length: periodPurchaseCount }, () => ({ amountIsk: periodAmountIsk / Math.max(1, periodPurchaseCount) })),
    stripeConfig,
  );

  return {
    periodDays: input.days,
    generatedAt: now,
    truncated,
    assumptions: {
      usdIsk: usd.rate,
      usdIskSource: usd.source,
      creditValueIsk: netCreditValue,
      creditValueBeforeFeesIsk: grossCreditValue.valueIsk,
      creditValueSource: grossCreditValue.source,
      vatRate: VAT_RATE,
      stripeFeeRate: stripeConfig.rate,
      stripeFixedFeeIsk: stripeConfig.fixedIsk,
      stripeFeesEstimated: true,
      openRouterFeeRate: OPENROUTER_CREDIT_FEE_RATE,
      openRouterFeeEstimated: true,
      estimatedImageCostUsd: rates.estimatedImageCostUsd,
    },
    purchases: {
      count: periodPurchaseCount,
      amountIsk: periodAmountIsk,
      amountExVatIsk: periodAmountIsk / (1 + VAT_RATE),
      estimatedStripeFeesIsk: periodPaymentFeesIsk,
      netAfterFeesIsk: Math.max(0, periodAmountIsk / (1 + VAT_RATE) - periodPaymentFeesIsk),
      credits: Number(periodPaid?.credits ?? 0),
    },
    credits: {
      charged: chargedCredits,
      refunded: refundedCredits,
      consumed: netConsumedCredits,
      revenueBeforePaymentFeesIsk,
      allocatedPaymentFeesIsk,
    },
    aiUsage: usageSummary,
    marketingImages: marketingImageSummary,
    openRouter,
    ...buildSummary,
    totals: {
      ...buildSummary.totals,
      creditsEarned: netConsumedCredits,
      revenueIsk,
      costUsd: totalCostUsd,
      costIsk: totalCostIsk,
      profitIsk: revenueIsk - totalCostIsk,
      margin: marginRatio(revenueIsk, totalCostIsk),
    },
  };
}

export type EconomicsReport = Awaited<ReturnType<typeof loadEconomicsReport>>;
