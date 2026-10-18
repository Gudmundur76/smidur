import { CREDIT_PACKS, formatCount } from "./creditPacks";

/** Icelandic VAT on digital services; pack prices are VAT-inclusive. */
export const VAT_RATE = 0.24;
/**
 * OpenRouter charges this when credits are bought (minimum $0.80). Usage itself has no markup.
 * We allocate the purchase fee proportionally to reported usage as an explicit estimate.
 */
export const OPENROUTER_CREDIT_FEE_RATE = 0.055;
/** Stripe's standard domestic/EEA card assumption; overridden by env on the server. */
export const DEFAULT_STRIPE_FEE_RATE = 0.015;
export const DEFAULT_STRIPE_FIXED_FEE_ISK = 10;
/** Fallback exchange rate (USD → ISK, 7 Oct 2026); override with USD_ISK_RATE. */
export const DEFAULT_USD_ISK = 122;
export const ECONOMICS_PERIODS = [7, 30, 90] as const;
export type EconomicsPeriod = (typeof ECONOMICS_PERIODS)[number];
export const RECENT_BUILD_LIMIT = 50;

/**
 * List prices (USD per 1M tokens) used to ESTIMATE Manus calls that report no cost.
 * Manus' own markup is not known, so these estimates are a lower bound.
 */
export const MANUS_LIST_PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "gemini-3-flash-preview": { input: 0.5, output: 3 },
  "gpt-5-mini": { input: 0.25, output: 2 },
};
/** Conservative fallback for unpriced calls whose model is unknown (most expensive Manus model). */
const FALLBACK_LIST_PRICE = MANUS_LIST_PRICES["claude-sonnet-4-6"];
/** Current public benchmark for one medium GPT Image 2 generation; server can override by env. */
export const DEFAULT_MANUS_IMAGE_COST_USD = 0.13;

export type BuildKind = "create" | "edit" | "fix";
export type BuildState = "running" | "succeeded" | "failed";
export type AiUsageCategory = "suggestion" | "design_plan" | "architect" | "codegen" | "visual" | "marketing_copy";
export type AiProvider = "openrouter" | "manus";

export type BuildEconomicsRow = {
  id: number;
  projectId: number;
  projectName: string;
  kind: BuildKind;
  status: BuildState;
  model: string | null;
  creditsCharged: number;
  llmCalls: number;
  unpricedCalls: number;
  promptTokens: number;
  completionTokens: number;
  costMicroUsd: number;
  createdAt: Date;
  finishedAt: Date | null;
};

export type AiUsageEventRow = {
  id: number;
  projectBuildId: number | null;
  category: AiUsageCategory;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costMicroUsd: number | null;
  estimated: boolean;
  createdAt: Date;
};

export type MarketingImageEconomicsRow = {
  id: number;
  status: "running" | "succeeded" | "failed";
  quality: string;
  model: string | null;
  creditsCharged: number;
  costMicroUsd: number;
  createdAt: Date;
  finishedAt: Date | null;
};

export type EconomicsRates = {
  usdIsk: number;
  /** Net value of one consumed credit in ISK: paid price excluding VAT and estimated Stripe fees. */
  creditValueIsk: number;
  /** List-price estimate for one unpriced Manus image; null means it is unmeasured. */
  estimatedImageCostUsd: number | null;
};

export type UsageCost = {
  providerCostUsd: number;
  providerFeeUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  costIsk: number;
  estimated: boolean;
  unmeasured: boolean;
};

export type BuildCost = UsageCost & {
  /** False for builds from before usage metering (no calls/events recorded). */
  measured: boolean;
  unmeasuredCalls: number;
};

export function modelLabel(model: string | null) {
  if (!model) return "Óþekkt líkan";
  return model.startsWith("openrouter:") ? model.slice("openrouter:".length) : model;
}

export function modelProvider(model: string | null): "OpenRouter" | "Manus" | "—" {
  if (!model) return "—";
  return model.startsWith("openrouter:") ? "OpenRouter" : "Manus";
}

function listPriceUsd(model: string | null, promptTokens: number, completionTokens: number) {
  const price = (model && MANUS_LIST_PRICES[model]) || FALLBACK_LIST_PRICE;
  return (promptTokens * price.input + completionTokens * price.output) / 1_000_000;
}

function emptyUsageCost(rates: EconomicsRates): UsageCost {
  return { providerCostUsd: 0, providerFeeUsd: 0, estimatedCostUsd: 0, costUsd: 0, costIsk: 0, estimated: false, unmeasured: false };
}

/** Costs one recorded AI event. OpenRouter's purchase fee is kept separate from provider inference cost. */
export function usageEventCost(event: Pick<AiUsageEventRow, "provider" | "model" | "category" | "promptTokens" | "completionTokens" | "costMicroUsd">, rates: EconomicsRates): UsageCost {
  const result = emptyUsageCost(rates);
  if (event.costMicroUsd !== null) {
    const providerCostUsd = event.costMicroUsd / 1_000_000;
    result.providerCostUsd = providerCostUsd;
    result.providerFeeUsd = event.provider === "openrouter" ? providerCostUsd * OPENROUTER_CREDIT_FEE_RATE : 0;
  } else if (event.provider === "manus" && (event.promptTokens > 0 || event.completionTokens > 0)) {
    result.estimatedCostUsd = listPriceUsd(event.model, event.promptTokens, event.completionTokens);
    result.estimated = true;
  } else if (event.provider === "manus" && (event.category === "visual" || event.category === "marketing_copy") && rates.estimatedImageCostUsd !== null && event.category === "visual") {
    result.estimatedCostUsd = rates.estimatedImageCostUsd;
    result.estimated = true;
  } else {
    result.unmeasured = true;
  }
  result.costUsd = result.providerCostUsd + result.providerFeeUsd + result.estimatedCostUsd;
  result.costIsk = result.costUsd * rates.usdIsk;
  return result;
}

function legacyBuildCost(row: BuildEconomicsRow, rates: EconomicsRates): BuildCost {
  const empty = emptyUsageCost(rates);
  if (row.llmCalls <= 0) return { ...empty, measured: false, unmeasuredCalls: 0 };
  const providerCostUsd = row.costMicroUsd / 1_000_000;
  let estimatedUsd = 0;
  if (row.unpricedCalls > 0) {
    // Token totals are per build, so a legacy mixed-provider build is split by call share.
    const share = row.costMicroUsd > 0 ? Math.min(1, row.unpricedCalls / row.llmCalls) : 1;
    const manusModel = row.model && modelProvider(row.model) === "Manus" ? row.model : null;
    estimatedUsd = listPriceUsd(manusModel, row.promptTokens * share, row.completionTokens * share);
  }
  const providerFeeUsd = providerCostUsd * OPENROUTER_CREDIT_FEE_RATE;
  const costUsd = providerCostUsd + providerFeeUsd + estimatedUsd;
  return {
    providerCostUsd,
    providerFeeUsd,
    estimatedCostUsd: estimatedUsd,
    costUsd,
    costIsk: costUsd * rates.usdIsk,
    estimated: row.unpricedCalls > 0,
    unmeasured: false,
    measured: true,
    unmeasuredCalls: 0,
  };
}

/** Cost of one build from its event ledger when available, with a legacy aggregate fallback. */
export function buildCost(row: BuildEconomicsRow, rates: EconomicsRates, events: AiUsageEventRow[] = []): BuildCost {
  const buildEvents = events.filter(event => event.projectBuildId === row.id);
  if (!buildEvents.length) return legacyBuildCost(row, rates);
  const result = buildEvents.reduce((total, event) => {
    const cost = usageEventCost(event, rates);
    return {
      providerCostUsd: total.providerCostUsd + cost.providerCostUsd,
      providerFeeUsd: total.providerFeeUsd + cost.providerFeeUsd,
      estimatedCostUsd: total.estimatedCostUsd + cost.estimatedCostUsd,
      costUsd: total.costUsd + cost.costUsd,
      costIsk: total.costIsk + cost.costIsk,
      estimated: total.estimated || cost.estimated,
      unmeasured: total.unmeasured || cost.unmeasured,
    };
  }, emptyUsageCost(rates));
  return { ...result, measured: true, unmeasuredCalls: buildEvents.filter(event => usageEventCost(event, rates).unmeasured).length };
}

/** Failed builds are refunded, so only succeeded charged builds earn revenue. Kept for per-build rows. */
export function buildRevenueIsk(row: BuildEconomicsRow, rates: EconomicsRates) {
  return row.status === "succeeded" ? row.creditsCharged * rates.creditValueIsk : 0;
}

export function buildSeconds(row: Pick<BuildEconomicsRow, "createdAt" | "finishedAt">) {
  if (!row.finishedAt) return null;
  const seconds = (row.finishedAt.getTime() - row.createdAt.getTime()) / 1000;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export function marginRatio(revenueIsk: number, costIsk: number) {
  return revenueIsk > 0 ? (revenueIsk - costIsk) / revenueIsk : null;
}

/** Average paid price per credit excluding VAT; falls back to the entry pack's list price. */
export function creditValueFromPurchases(purchases: Array<{ amountIsk: number; credits: number }>) {
  const credits = purchases.reduce((sum, row) => sum + Math.max(0, row.credits), 0);
  const amountIsk = purchases.reduce((sum, row) => sum + Math.max(0, row.amountIsk), 0);
  if (credits > 0 && amountIsk > 0) return { valueIsk: amountIsk / (1 + VAT_RATE) / credits, source: "purchases" as const };
  const entry = CREDIT_PACKS[0];
  return { valueIsk: entry.priceIsk / (1 + VAT_RATE) / entry.credits, source: "list" as const };
}

/** Net value after estimated Stripe fees; this is the value used for contribution margin. */
export function netCreditValueIsk(creditValueIsk: number, estimatedFeesIsk: number, credits: number) {
  if (credits <= 0) return creditValueIsk;
  return Math.max(0, creditValueIsk - estimatedFeesIsk / credits);
}

export type EconomicsBuild = {
  id: number;
  projectId: number;
  projectName: string;
  kind: BuildKind;
  status: BuildState;
  model: string | null;
  models: string[];
  seconds: number | null;
  llmCalls: number;
  promptTokens: number;
  completionTokens: number;
  measured: boolean;
  estimated: boolean;
  unmeasuredCalls: number;
  providerCostUsd: number;
  providerFeeUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  costIsk: number;
  creditsCharged: number;
  revenueIsk: number;
  margin: number | null;
  createdAt: Date;
};

export type EconomicsModel = {
  model: string | null;
  builds: number;
  succeeded: number;
  avgSeconds: number | null;
  costIsk: number;
  avgCostIsk: number;
  estimated: boolean;
};

export type EconomicsTotals = {
  builds: number;
  succeeded: number;
  failed: number;
  running: number;
  measured: number;
  unmeasured: number;
  estimated: number;
  unmeasuredCalls: number;
  creditsEarned: number;
  revenueIsk: number;
  providerCostUsd: number;
  providerFeeUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  costIsk: number;
  profitIsk: number;
  margin: number | null;
  avgCostIsk: number | null;
  avgSeconds: number | null;
};

function average(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function summarizeEconomics(rows: BuildEconomicsRow[], rates: EconomicsRates, recentLimit = RECENT_BUILD_LIMIT, usageEvents: AiUsageEventRow[] = []) {
  const eventsByBuild = new Map<number, AiUsageEventRow[]>();
  for (const event of usageEvents) {
    if (event.projectBuildId === null) continue;
    eventsByBuild.set(event.projectBuildId, [...(eventsByBuild.get(event.projectBuildId) ?? []), event]);
  }
  const builds: EconomicsBuild[] = rows.map(row => {
    const events = eventsByBuild.get(row.id) ?? [];
    const cost = buildCost(row, rates, events);
    const revenueIsk = buildRevenueIsk(row, rates);
    return {
      id: row.id,
      projectId: row.projectId,
      projectName: row.projectName,
      kind: row.kind,
      status: row.status,
      model: row.model,
      models: [...new Set(events.map(event => event.model))],
      seconds: buildSeconds(row),
      llmCalls: events.length || row.llmCalls,
      promptTokens: events.length ? events.reduce((sum, event) => sum + event.promptTokens, 0) : row.promptTokens,
      completionTokens: events.length ? events.reduce((sum, event) => sum + event.completionTokens, 0) : row.completionTokens,
      measured: cost.measured,
      estimated: cost.estimated,
      unmeasuredCalls: cost.unmeasuredCalls,
      providerCostUsd: cost.providerCostUsd,
      providerFeeUsd: cost.providerFeeUsd,
      estimatedCostUsd: cost.estimatedCostUsd,
      costUsd: cost.costUsd,
      costIsk: cost.costIsk,
      creditsCharged: row.status === "succeeded" ? row.creditsCharged : 0,
      revenueIsk,
      margin: cost.measured ? marginRatio(revenueIsk, cost.costIsk) : null,
      createdAt: row.createdAt,
    };
  });

  const measured = builds.filter(build => build.measured);
  const revenueIsk = measured.reduce((sum, build) => sum + build.revenueIsk, 0);
  const costIsk = measured.reduce((sum, build) => sum + build.costIsk, 0);
  const finishedSeconds = (list: EconomicsBuild[]) => list.flatMap(build => (build.status === "succeeded" && build.seconds !== null ? [build.seconds] : []));

  const totals: EconomicsTotals = {
    builds: builds.length,
    succeeded: builds.filter(build => build.status === "succeeded").length,
    failed: builds.filter(build => build.status === "failed").length,
    running: builds.filter(build => build.status === "running").length,
    measured: measured.length,
    unmeasured: builds.length - measured.length,
    estimated: measured.filter(build => build.estimated).length,
    unmeasuredCalls: measured.reduce((sum, build) => sum + build.unmeasuredCalls, 0),
    creditsEarned: measured.reduce((sum, build) => sum + build.creditsCharged, 0),
    revenueIsk,
    providerCostUsd: measured.reduce((sum, build) => sum + build.providerCostUsd, 0),
    providerFeeUsd: measured.reduce((sum, build) => sum + build.providerFeeUsd, 0),
    estimatedCostUsd: measured.reduce((sum, build) => sum + build.estimatedCostUsd, 0),
    costUsd: measured.reduce((sum, build) => sum + build.costUsd, 0),
    costIsk,
    profitIsk: revenueIsk - costIsk,
    margin: marginRatio(revenueIsk, costIsk),
    avgCostIsk: average(measured.map(build => build.costIsk)),
    avgSeconds: average(finishedSeconds(measured)),
  };

  const groups = new Map<string, EconomicsBuild[]>();
  for (const build of measured) {
    const key = build.model ?? "";
    groups.set(key, [...(groups.get(key) ?? []), build]);
  }
  const byModel: EconomicsModel[] = Array.from(groups.entries())
    .map(([key, list]) => {
      const cost = list.reduce((sum, build) => sum + build.costIsk, 0);
      return {
        model: key || null,
        builds: list.length,
        succeeded: list.filter(build => build.status === "succeeded").length,
        avgSeconds: average(finishedSeconds(list)),
        costIsk: cost,
        avgCostIsk: cost / list.length,
        estimated: list.some(build => build.estimated),
      };
    })
    .sort((a, b) => b.builds - a.builds || b.costIsk - a.costIsk);

  const recent = [...builds].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id).slice(0, recentLimit);
  return { totals, byModel, recent };
}

export type UsageSummaryRow = {
  key: string;
  events: number;
  costUsd: number;
  costIsk: number;
  estimated: boolean;
  unmeasured: number;
};

export type UsageSummary = {
  events: number;
  promptTokens: number;
  completionTokens: number;
  providerCostUsd: number;
  providerFeeUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  costIsk: number;
  estimatedEvents: number;
  unmeasuredEvents: number;
  byCategory: UsageSummaryRow[];
  byProvider: UsageSummaryRow[];
};

function summarizeUsageGroup(events: AiUsageEventRow[], rates: EconomicsRates, key: (event: AiUsageEventRow) => string) {
  const groups = new Map<string, AiUsageEventRow[]>();
  for (const event of events) groups.set(key(event), [...(groups.get(key(event)) ?? []), event]);
  return Array.from(groups.entries()).map(([groupKey, list]): UsageSummaryRow => {
    const costs = list.map(event => usageEventCost(event, rates));
    const costUsd = costs.reduce((sum, cost) => sum + cost.costUsd, 0);
    return {
      key: groupKey,
      events: list.length,
      costUsd,
      costIsk: costUsd * rates.usdIsk,
      estimated: costs.some(cost => cost.estimated),
      unmeasured: costs.filter(cost => cost.unmeasured).length,
    };
  }).sort((a, b) => b.costUsd - a.costUsd || b.events - a.events);
}

export function summarizeUsageEvents(events: AiUsageEventRow[], rates: EconomicsRates): UsageSummary {
  const costs = events.map(event => usageEventCost(event, rates));
  const providerCostUsd = costs.reduce((sum, cost) => sum + cost.providerCostUsd, 0);
  const providerFeeUsd = costs.reduce((sum, cost) => sum + cost.providerFeeUsd, 0);
  const estimatedCostUsd = costs.reduce((sum, cost) => sum + cost.estimatedCostUsd, 0);
  const costUsd = providerCostUsd + providerFeeUsd + estimatedCostUsd;
  return {
    events: events.length,
    promptTokens: events.reduce((sum, event) => sum + event.promptTokens, 0),
    completionTokens: events.reduce((sum, event) => sum + event.completionTokens, 0),
    providerCostUsd,
    providerFeeUsd,
    estimatedCostUsd,
    costUsd,
    costIsk: costUsd * rates.usdIsk,
    estimatedEvents: costs.filter(cost => cost.estimated).length,
    unmeasuredEvents: costs.filter(cost => cost.unmeasured).length,
    byCategory: summarizeUsageGroup(events, rates, event => event.category),
    byProvider: summarizeUsageGroup(events, rates, event => event.provider),
  };
}

export type MarketingImageSummary = {
  jobs: number;
  succeeded: number;
  failed: number;
  running: number;
  providerCostUsd: number;
  providerFeeUsd: number;
  estimatedCostUsd: number;
  costUsd: number;
  costIsk: number;
  estimated: number;
  unmeasured: number;
};

export function summarizeMarketingImages(rows: MarketingImageEconomicsRow[], rates: EconomicsRates): MarketingImageSummary {
  const costs = rows.map(row => {
    const provider = row.model?.startsWith("openrouter:") ? "openrouter" : row.model ? "manus" : "unknown";
    if (row.costMicroUsd > 0) {
      const providerCostUsd = row.costMicroUsd / 1_000_000;
      const providerFeeUsd = provider === "openrouter" ? providerCostUsd * OPENROUTER_CREDIT_FEE_RATE : 0;
      return { providerCostUsd, providerFeeUsd, estimatedCostUsd: 0, costUsd: providerCostUsd + providerFeeUsd, estimated: false, unmeasured: false };
    }
    if (provider === "manus" && rates.estimatedImageCostUsd !== null) {
      return { providerCostUsd: 0, providerFeeUsd: 0, estimatedCostUsd: rates.estimatedImageCostUsd, costUsd: rates.estimatedImageCostUsd, estimated: true, unmeasured: false };
    }
    return { providerCostUsd: 0, providerFeeUsd: 0, estimatedCostUsd: 0, costUsd: 0, estimated: false, unmeasured: true };
  });
  const providerCostUsd = costs.reduce((sum, cost) => sum + cost.providerCostUsd, 0);
  const providerFeeUsd = costs.reduce((sum, cost) => sum + cost.providerFeeUsd, 0);
  const estimatedCostUsd = costs.reduce((sum, cost) => sum + cost.estimatedCostUsd, 0);
  const costUsd = providerCostUsd + providerFeeUsd + estimatedCostUsd;
  return {
    jobs: rows.length,
    succeeded: rows.filter(row => row.status === "succeeded").length,
    failed: rows.filter(row => row.status === "failed").length,
    running: rows.filter(row => row.status === "running").length,
    providerCostUsd,
    providerFeeUsd,
    estimatedCostUsd,
    costUsd,
    costIsk: costUsd * rates.usdIsk,
    estimated: costs.filter(cost => cost.estimated).length,
    unmeasured: costs.filter(cost => cost.unmeasured).length,
  };
}

/* Deterministic Icelandic formatting (no Intl dependence between server and browser). */

function withDecimalComma(value: number, digits: number, lang: "is" | "en" = "is") {
  const fixed = Math.abs(value).toFixed(digits);
  const [whole, fraction] = fixed.split(".");
  const sign = value < 0 && Number(fixed) !== 0 ? "−" : "";
  return `${sign}${formatCount(Number(whole), lang)}${fraction ? `${lang === "en" ? "." : ","}${fraction}` : ""}`;
}

export function formatIskAmount(value: number, lang: "is" | "en" = "is") {
  return lang === "en"
    ? `ISK ${withDecimalComma(value, Math.abs(value) < 100 ? 1 : 0, "en")}`
    : `${withDecimalComma(value, Math.abs(value) < 100 ? 1 : 0)} kr.`;
}

export function formatUsd(value: number, lang: "is" | "en" = "is") {
  return `$${withDecimalComma(value, Math.abs(value) < 1 ? 3 : 2, lang)}`;
}

export function formatPercent(ratio: number | null, lang: "is" | "en" = "is") {
  return ratio === null ? "—" : `${withDecimalComma(ratio * 100, 0, lang)}%`;
}

export function formatSeconds(seconds: number | null, lang: "is" | "en" = "is") {
  if (seconds === null) return "—";
  const rounded = Math.round(seconds);
  if (rounded < 90) return `${rounded} s`;
  return lang === "en"
    ? `${Math.floor(rounded / 60)} min ${rounded % 60} s`
    : `${Math.floor(rounded / 60)} mín ${rounded % 60} s`;
}

export function formatTokens(value: number, lang: "is" | "en" = "is") {
  return value >= 1000
    ? lang === "en" ? `${withDecimalComma(value / 1000, 1, "en")}k` : `${withDecimalComma(value / 1000, 1)} þ.`
    : formatCount(value, lang);
}
