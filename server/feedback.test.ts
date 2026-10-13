import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import {
  FeedbackRateLimitError,
  buildFeedbackNotification,
  enforceFeedbackRateLimit,
  feedbackInputSchema,
} from "./feedback";

function anonymousContext(): TrpcContext {
  return {
    user: null,
    identity: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => undefined } as unknown as TrpcContext["res"],
  };
}

function userContext(role: "user" | "admin" = "user"): TrpcContext {
  return {
    ...anonymousContext(),
    user: {
      id: 7,
      openId: `feedback-${role}`,
      email: "beta@example.is",
      name: "Beta Notandi",
      loginMethod: "manus",
      role,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(), tenantId: null,
    },
  };
}

describe("feedbackInputSchema", () => {
  it("trims the message and accepts a safe relative page path", () => {
    const parsed = feedbackInputSchema.parse({ category: "bug", message: "  Byggja hnappurinn svarar ekki  ", pagePath: "/projects/12", projectId: "12" });
    expect(parsed.message).toBe("Byggja hnappurinn svarar ekki");
    expect(parsed.pagePath).toBe("/projects/12");
    expect(parsed.projectId).toBe(12);
  });

  it("rejects too short, too long and whitespace-only messages", () => {
    expect(feedbackInputSchema.safeParse({ category: "idea", message: "abc" }).success).toBe(false);
    expect(feedbackInputSchema.safeParse({ category: "idea", message: "      " }).success).toBe(false);
    expect(feedbackInputSchema.safeParse({ category: "idea", message: "x".repeat(2001) }).success).toBe(false);
    expect(feedbackInputSchema.safeParse({ category: "idea", message: "x".repeat(2000) }).success).toBe(true);
  });

  it("rejects absolute, protocol-relative and script page paths", () => {
    for (const pagePath of ["https://evil.example/x", "//evil.example", "javascript:alert(1)", "/a b", "/<script>"]) {
      expect(feedbackInputSchema.safeParse({ category: "other", message: "Gild ábending", pagePath }).success).toBe(false);
    }
  });

  it("rejects unknown categories and non-positive project ids", () => {
    expect(feedbackInputSchema.safeParse({ category: "spam", message: "Gild ábending" }).success).toBe(false);
    expect(feedbackInputSchema.safeParse({ category: "bug", message: "Gild ábending", projectId: 0 }).success).toBe(false);
  });
});

describe("enforceFeedbackRateLimit", () => {
  it("allows five submissions per window, blocks the sixth and resets after the window", () => {
    const identity = `rate-${Math.random()}`;
    const start = 1_000_000;
    for (let i = 0; i < 5; i += 1) expect(() => enforceFeedbackRateLimit(identity, start + i)).not.toThrow();
    expect(() => enforceFeedbackRateLimit(identity, start + 10)).toThrow(FeedbackRateLimitError);
    expect(() => enforceFeedbackRateLimit(identity, start + 10 * 60 * 1000)).not.toThrow();
  });

  it("tracks identities independently", () => {
    const start = 2_000_000;
    const first = `first-${Math.random()}`;
    for (let i = 0; i < 5; i += 1) enforceFeedbackRateLimit(first, start);
    expect(() => enforceFeedbackRateLimit(`second-${Math.random()}`, start)).not.toThrow();
  });
});

describe("buildFeedbackNotification", () => {
  it("builds an Icelandic owner notification without empty optional lines", () => {
    const notification = buildFeedbackNotification({ feedbackId: 42, category: "question", message: "Hvernig birti ég appið?", userName: "Beta Notandi", userEmail: null });
    expect(notification.title).toBe("Amplify beta — spurning (#42)");
    expect(notification.content).toContain("Frá: Beta Notandi");
    expect(notification.content).toContain("Hvernig birti ég appið?");
    expect(notification.content).not.toContain("Síða:");
    expect(notification.content).not.toContain("Verkefni:");
    expect(notification.content).not.toContain("undefined");
  });
});

describe("feedback router authorization", () => {
  it("requires login before feedback is stored", async () => {
    const caller = appRouter.createCaller(anonymousContext());
    await expect(caller.feedback.submit({ category: "bug", message: "Þetta ætti ekki að vistast" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("keeps the feedback inbox admin-only", async () => {
    const caller = appRouter.createCaller(userContext("user"));
    const result = caller.admin.feedback({ limit: 5 });
    await expect(result).rejects.toBeInstanceOf(TRPCError);
    await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
