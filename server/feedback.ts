import { z } from "zod";

export const FEEDBACK_CATEGORIES = ["bug", "idea", "question", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const feedbackCategoryLabels: Record<FeedbackCategory, string> = {
  bug: "Villa",
  idea: "Hugmynd",
  question: "Spurning",
  other: "Annað",
};

export const feedbackInputSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  message: z
    .string()
    .trim()
    .min(5, "Skrifaðu aðeins meira — að minnsta kosti 5 stafi.")
    .max(2000, "Ábendingin má vera að hámarki 2.000 stafir."),
  pagePath: z
    .string()
    .trim()
    .max(200)
    // Relative app paths only: must start with a single "/" (rejects protocol-relative "//host").
    .regex(/^\/(?!\/)[A-Za-z0-9/_\-.]*$/, "Ógild slóð.")
    .optional(),
  projectId: z.coerce.number().int().positive().optional(),
});

export type FeedbackInput = z.infer<typeof feedbackInputSchema>;

const FEEDBACK_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_MAX_PER_WINDOW = 5;
const feedbackRateLimit = new Map<string, { windowStart: number; count: number }>();

export class FeedbackRateLimitError extends Error {
  constructor() {
    super("Þú hefur sent margar ábendingar á stuttum tíma. Prófaðu aftur eftir nokkrar mínútur.");
    this.name = "FeedbackRateLimitError";
  }
}

export function enforceFeedbackRateLimit(identity: string, now = Date.now()) {
  const current = feedbackRateLimit.get(identity);
  if (!current || now - current.windowStart >= FEEDBACK_WINDOW_MS) {
    feedbackRateLimit.set(identity, { windowStart: now, count: 1 });
    if (feedbackRateLimit.size > 10_000) {
      for (const [key, entry] of feedbackRateLimit) {
        if (now - entry.windowStart >= FEEDBACK_WINDOW_MS) feedbackRateLimit.delete(key);
      }
    }
    return;
  }
  if (current.count >= FEEDBACK_MAX_PER_WINDOW) throw new FeedbackRateLimitError();
  current.count += 1;
}

export function buildFeedbackNotification(input: {
  feedbackId: number;
  category: FeedbackCategory;
  message: string;
  pagePath?: string | null;
  projectId?: number | null;
  userName?: string | null;
  userEmail?: string | null;
}) {
  const label = feedbackCategoryLabels[input.category];
  const sender = [input.userName, input.userEmail].filter(Boolean).join(" · ") || "Innskráður notandi";
  const lines = [
    `Flokkur: ${label}`,
    `Frá: ${sender}`,
    input.pagePath ? `Síða: ${input.pagePath}` : null,
    input.projectId ? `Verkefni: #${input.projectId}` : null,
    `Ábending #${input.feedbackId}:`,
    "",
    input.message.slice(0, 2000),
  ].filter((line): line is string => line !== null);
  return {
    title: `Amplify beta — ${label.toLowerCase()} (#${input.feedbackId})`,
    content: lines.join("\n"),
  };
}
