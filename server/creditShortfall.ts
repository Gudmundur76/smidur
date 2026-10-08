import { TRPCError } from "@trpc/server";

/**
 * Attached as the `cause` of a tRPC error when the user's Amplify credit balance is too low.
 * The tRPC error formatter exposes it as `data.creditShortfall`, so the client never has to
 * guess from message text (other errors may mention "inneign", e.g. "Inneignin var endurgreidd").
 */
export class CreditShortfall extends Error {
  constructor(readonly cost: number) {
    super(`Credit shortfall (${cost})`);
    this.name = "CreditShortfall";
  }
}

/** Icelandic noun agreement: 1, 21, 31 … "inneign"; otherwise "inneignir" (11 is plural). */
export function creditNoun(count: number) {
  const n = Math.abs(Math.trunc(count));
  return n % 10 === 1 && n % 100 !== 11 ? "inneign" : "inneignir";
}

export function creditShortfallMessage(cost: number, action: string) {
  return `Amplify-inneignin þín dugar ekki: ${action} kostar ${cost} ${creditNoun(cost)}.`;
}

/** The one way routers report "not enough Amplify credits" to the client. */
export function creditShortfallError(cost: number, action: string) {
  return new TRPCError({ code: "PRECONDITION_FAILED", message: creditShortfallMessage(cost, action), cause: new CreditShortfall(cost) });
}

/** Shape added to every tRPC error's `data`; `canGrant` lets admins top up instead of buying. */
export function creditShortfallData(cause: unknown, role: string | null | undefined) {
  return cause instanceof CreditShortfall ? { cost: cause.cost, canGrant: role === "admin" } : null;
}
