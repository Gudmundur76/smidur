import { CREDIT_PACKS, formatCount } from "./creditPacks";

/** Icelandic VAT on digital services; pack prices are VAT-inclusive. */
export const VAT_RATE = 0.24;
/** OpenRouter charges this fee when credits are bought, on top of the reported model cost. */
export const OPENROUTER_FEE_RATE = 0.055;
/** Fallback exchange rate (USD → ISK, 7 Oct 2026); override with USD_ISK_RATE. */
export const DEFAULT_USD_ISK = 122;
export const ECONOMICS_PERIODS = [7, 30, 90] as const;
export type EconomicsPeriod = (typeof ECONOMICS_PERIODS)[number];
export const RECENT_BUILD_LIMIT = 50;

/**
 * List prices (USD per 1M tokens) used to ESTIMATE calls that report no cost (Manus Service API).
 * Manus' own markup is not known, so these estimates are a lower bound.
 */
export const MANUS_LIST_PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "gemini-3-flash-preview": { input: 0.5, output: 3 },
};
/** Conservative fallback for unpriced calls whose model is unknown (most expensive Manus model). */
const FALLBACK_LIST_PRICE = MANUS_LIST_PRICES["claude-sonnet-4-6"];

export type BuildKind = "create" | "edit" | "fix";
export type BuildState = "running" | "succeeded" | "failed";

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

export type EconomicsRates = {
  usdIsk: number;
  /** Value of one credit in ISK excluding VAT. */
  creditValueIsk: number;
};

export type BuildCost = {
  /** False for builds from before usage metering (no calls recorded). */
  measured: boolean;
  /** True when any part of the cost is a list-price estimate. */
  estimated: boolean;
  costUsd: number;
  costIsk: number;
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

export function buildCost(row: BuildEconomicsRow, rates: EconomicsRates): BuildCost {
  if (row.llmCalls <= 0) return { measured: false, estimated: false, costUsd: 0, costIsk: 0 };
  const reportedUsd = (row.costMicroUsd / 1_000_000) * (1 + OPENROUTER_FEE_RATE);
  let estimatedUsd = 0;
  if (row.unpricedCalls > 0) {
    // Token totals are per build, so a build mixing providers is split by call share.
    const share = row.costMicroUsd > 0 ? Math.min(1, row.unpricedCalls / row.llmCalls) : 1;
    const manusModel = row.model && modelProvider(row.model) === "Manus" ? row.model : null;
    estimatedUsd = listPriceUsd(manusModel, row.promptTokens * share, row.completionTokens * share);
  }
  const costUsd = reportedUsd + estimatedUsd;
  return { measured: true, estimated: row.unpricedCalls > 0, costUsd, costIsk: costUsd * rates.usdIsk };
}

/** Failed builds are refunded, so only succeeded charged builds earn revenue. */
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

export type EconomicsBuild = {
  id: number;
  projectId: number;
  projectName: string;
  kind: BuildKind;
  status: BuildState;
  model: string | null;
  seconds: number | null;
  llmCalls: number;
  promptTokens: number;
  completionTokens: number;
  measured: boolean;
  estimated: boolean;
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
  creditsEarned: number;
  revenueIsk: number;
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

export function summarizeEconomics(rows: BuildEconomicsRow[], rates: EconomicsRates, recentLimit = RECENT_BUILD_LIMIT) {
  const builds: EconomicsBuild[] = rows.map(row => {
    const cost = buildCost(row, rates);
    const revenueIsk = buildRevenueIsk(row, rates);
    return {
      id: row.id,
      projectId: row.projectId,
      projectName: row.projectName,
      kind: row.kind,
      status: row.status,
      model: row.model,
      seconds: buildSeconds(row),
      llmCalls: row.llmCalls,
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      measured: cost.measured,
      estimated: cost.estimated,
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
    creditsEarned: measured.reduce((sum, build) => sum + build.creditsCharged, 0),
    revenueIsk,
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

/* Deterministic Icelandic formatting (no Intl dependence between server and browser). */

function withDecimalComma(value: number, digits: number) {
  const fixed = Math.abs(value).toFixed(digits);
  const [whole, fraction] = fixed.split(".");
  const sign = value < 0 && Number(fixed) !== 0 ? "−" : "";
  return `${sign}${formatCount(Number(whole))}${fraction ? `,${fraction}` : ""}`;
}

export function formatIskAmount(value: number) {
  return `${withDecimalComma(value, Math.abs(value) < 100 ? 1 : 0)} kr.`;
}

export function formatUsd(value: number) {
  return `$${withDecimalComma(value, Math.abs(value) < 1 ? 3 : 2)}`;
}

export function formatPercent(ratio: number | null) {
  return ratio === null ? "—" : `${withDecimalComma(ratio * 100, 0)}%`;
}

export function formatSeconds(seconds: number | null) {
  if (seconds === null) return "—";
  const rounded = Math.round(seconds);
  if (rounded < 90) return `${rounded} s`;
  return `${Math.floor(rounded / 60)} mín ${rounded % 60} s`;
}

export function formatTokens(value: number) {
  return value >= 1000 ? `${withDecimalComma(value / 1000, 1)} þ.` : formatCount(value);
}
