import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import superjson from "superjson";
import { appRouter } from "./routers";
import { publicProcedure, router } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { CreditShortfall, creditNoun, creditShortfallData, creditShortfallError, creditShortfallMessage } from "./creditShortfall";
import { toMarketingError } from "./marketing/router";
import { InsufficientCreditsError } from "./db";

function context(role: "user" | "admin" | null): TrpcContext {
  const base: TrpcContext = {
    user: null,
    identity: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => undefined } as unknown as TrpcContext["res"],
  };
  if (!role) return base;
  return {
    ...base,
    user: { id: 9, openId: `grant-${role}`, email: "notandi@example.is", name: "Notandi", loginMethod: "manus", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(), tenantId: null },
    identity: { userId: 9, subject: `grant-${role}`, provider: "manus", email: "notandi@example.is", name: "Notandi" },
  };
}

describe("credit shortfall marker", () => {
  it("uses Icelandic noun agreement for credit counts", () => {
    expect([1, 2, 6, 11, 21, 101, 111].map(creditNoun)).toEqual(["inneign", "inneignir", "inneignir", "inneignir", "inneign", "inneign", "inneignir"]);
  });

  it("names the Amplify balance, the action and the cost", () => {
    expect(creditShortfallMessage(6, "kóðasmíð")).toBe("Amplify-inneignin þín dugar ekki: kóðasmíð kostar 6 inneignir.");
    expect(creditShortfallMessage(1, "þessi aðgerð")).toBe("Amplify-inneignin þín dugar ekki: þessi aðgerð kostar 1 inneign.");
  });

  it("is a PRECONDITION_FAILED error carrying the cost", () => {
    const error = creditShortfallError(6, "kóðasmíð");
    expect(error).toBeInstanceOf(TRPCError);
    expect(error.code).toBe("PRECONDITION_FAILED");
    expect(error.cause).toBeInstanceOf(CreditShortfall);
    expect((error.cause as CreditShortfall).cost).toBe(6);
  });

  it("exposes canGrant only to admins and nothing for other errors", () => {
    expect(creditShortfallData(new CreditShortfall(8), "admin")).toEqual({ cost: 8, canGrant: true });
    expect(creditShortfallData(new CreditShortfall(8), "user")).toEqual({ cost: 8, canGrant: false });
    expect(creditShortfallData(new CreditShortfall(8), undefined)).toEqual({ cost: 8, canGrant: false });
    expect(creditShortfallData(new Error("Inneignin var endurgreidd"), "admin")).toBeNull();
    expect(creditShortfallData(undefined, "admin")).toBeNull();
  });

  it("marks marketing shortfalls but not refunded failures that mention credits", () => {
    const short = toMarketingError(new InsufficientCreditsError(), 4);
    expect(short.cause).toBeInstanceOf(CreditShortfall);
    expect(short.message).toContain("kostar 4 inneignir");
    expect(toMarketingError(new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Inneignin var endurgreidd" })).cause).toBeUndefined();
  });
});

describe("tRPC error formatter", () => {
  const testRouter = router({
    short: publicProcedure.mutation(() => {
      throw creditShortfallError(6, "kóðasmíð");
    }),
    other: publicProcedure.mutation(() => {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Inneignin var endurgreidd; reyndu aftur." });
    }),
  });

  async function call(path: "short" | "other", role: "user" | "admin" | null) {
    const response = await fetchRequestHandler({
      endpoint: "/api/trpc",
      req: new Request(`http://localhost/api/trpc/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) }),
      router: testRouter,
      createContext: () => context(role),
      onError: () => undefined,
    });
    const body = (await response.json()) as { error: unknown };
    return { status: response.status, error: superjson.deserialize(body.error as Parameters<typeof superjson.deserialize>[0]) as { message: string; data: Record<string, unknown> } };
  }

  it("sends data.creditShortfall to the browser for shortfalls", async () => {
    const asUser = await call("short", "user");
    expect(asUser.status).toBe(412);
    expect(asUser.error.message).toBe("Amplify-inneignin þín dugar ekki: kóðasmíð kostar 6 inneignir.");
    expect(asUser.error.data.creditShortfall).toEqual({ cost: 6, canGrant: false });
    const asAdmin = await call("short", "admin");
    expect(asAdmin.error.data.creditShortfall).toEqual({ cost: 6, canGrant: true });
  });

  it("leaves other precondition errors unmarked even when they mention credits", async () => {
    const result = await call("other", "admin");
    expect(result.error.data.code).toBe("PRECONDITION_FAILED");
    expect(result.error.data.creditShortfall).toBeNull();
  });
});

describe("admin credit top-up access", () => {
  const valid = { targetOpenId: "someone", amount: 100, requestId: "6f1d2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f" };

  it("rejects anonymous visitors and regular users", async () => {
    for (const role of [null, "user"] as const) {
      const caller = appRouter.createCaller(context(role));
      await expect(caller.admin.grantCredits(valid)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller.admin.creditAccounts()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("validates amount bounds and the idempotency key before touching the ledger", async () => {
    const caller = appRouter.createCaller(context("admin"));
    for (const input of [
      { ...valid, amount: 0 },
      { ...valid, amount: -50 },
      { ...valid, amount: 10_001 },
      { ...valid, amount: 2.5 },
      { ...valid, requestId: "not-a-uuid" },
      { ...valid, targetOpenId: "" },
    ]) {
      await expect(caller.admin.grantCredits(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });
});
