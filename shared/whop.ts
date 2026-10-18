/**
 * Whop app platform helpers (Phase 121, shared by client and server).
 * Whop embeds Amplify in an iframe on whop.com. The Whop build never shows Telegram Stars and the
 * Telegram build never shows Whop prices or links.
 */
export type Platform = "telegram" | "whop" | "web";

/** Amplify user ids for Whop sign-ins: `wh_<whop user id>` (fits users.openId, 64 chars). */
export function whopOpenId(whopUserId: string) {
  if (!/^user_[A-Za-z0-9]{6,40}$/.test(whopUserId)) throw new Error("Invalid Whop user id");
  return `wh_${whopUserId}`;
}
export function isWhopOpenId(openId: string | null | undefined) {
  return typeof openId === "string" && /^wh_user_[A-Za-z0-9]{6,40}$/.test(openId);
}

/** Whop view paths that Whop opens inside the iframe. */
export const WHOP_VIEW_PATTERN = /^\/(experiences|dashboard)\/[A-Za-z0-9_]{3,64}(\/|$)|^\/discover(\/|$)/;

export type WhopView =
  | { kind: "experience"; experienceId: string }
  | { kind: "dashboard"; companyId: string }
  | { kind: "discover" };

export function parseWhopView(pathname: string): WhopView | null {
  const exp = /^\/experiences\/(exp_[A-Za-z0-9]{3,60})(\/|$)/.exec(pathname);
  if (exp) return { kind: "experience", experienceId: exp[1] };
  const dash = /^\/dashboard\/(biz_[A-Za-z0-9]{3,60})(\/|$)/.exec(pathname);
  if (dash) return { kind: "dashboard", companyId: dash[1] };
  if (/^\/discover(\/|$)/.test(pathname)) return { kind: "discover" };
  return null;
}

/** Telegram initData wins; otherwise a Whop view path; otherwise plain web. */
export function detectPlatform(input: { telegramInitData?: string | null; pathname: string }): Platform {
  if (input.telegramInitData) return "telegram";
  if (parseWhopView(input.pathname)) return "whop";
  return "web";
}

/** Phase 122: Whop credit packs. Prices are USD list prices (cents); credits match the Telegram studio packs. */
export type WhopPack = { id: "single" | "creator" | "studio"; title: string; credits: number; priceCents: number };
export const WHOP_PACKS: readonly WhopPack[] = [
  { id: "single", title: "Single Game", credits: 6, priceCents: 499 },
  { id: "creator", title: "Creator Pack", credits: 18, priceCents: 999 },
  { id: "studio", title: "Studio Pack", credits: 60, priceCents: 2999 },
] as const;
/** Whop plan ids per pack. Sandbox and live have different ids, so live ones come from WHOP_PLAN_SINGLE / _CREATOR / _STUDIO. */
export const WHOP_SANDBOX_PLANS: Record<WhopPack["id"], string> = {
  single: "plan_E8S67odXkbNfI",
  creator: "plan_XiOGpCg0PDw99",
  studio: "plan_yXGOlK50JcVKs",
};
export function whopPlanIdFor(packId: WhopPack["id"], env: Record<string, string | undefined>): string | null {
  const fromEnv = env[`WHOP_PLAN_${packId.toUpperCase()}`]?.trim();
  if (fromEnv) return fromEnv;
  return env.WHOP_ENV === "sandbox" ? WHOP_SANDBOX_PLANS[packId] : null;
}
/** Reverse lookup (webhook fallback when metadata is missing). */
export function packForWhopPlan(planId: unknown, env: Record<string, string | undefined>): WhopPack | null {
  if (typeof planId !== "string") return null;
  return WHOP_PACKS.find(p => whopPlanIdFor(p.id, env) === planId) ?? null;
}
export function findWhopPack(id: unknown): WhopPack | null {
  return typeof id === "string" ? WHOP_PACKS.find(p => p.id === id) ?? null : null;
}
