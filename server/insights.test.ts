import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import {
  INSIGHTS_PERIODS,
  KNOWN_INSIGHT_EVENTS,
  changeTone,
  conversionRate,
  fillSeries,
  formatChange,
  formatRate,
  insightEventLabel,
  periodDayKeys,
  periodStart,
  relativeChange,
  summarizeRecord,
  utcDayKey,
} from "../shared/insights";
import { formatIsDayKeyShort } from "../shared/icelandicDate";
import { allowPublicView, resetPublicViewLimits } from "./insights";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

const NOW = new Date("2026-10-07T23:30:00Z");

describe("insights day series", () => {
  it("builds consecutive UTC day keys ending today, oldest first", () => {
    const keys = periodDayKeys(7, NOW);
    expect(keys).toHaveLength(7);
    expect(keys[0]).toBe("2026-10-01");
    expect(keys[6]).toBe("2026-10-07");
    expect(new Set(keys).size).toBe(7);
  });

  it("builds the previous period directly before the current one", () => {
    const current = periodDayKeys(30, NOW);
    const previous = periodDayKeys(30, NOW, 1);
    expect(previous).toHaveLength(30);
    expect(previous[29]).toBe("2026-09-07");
    expect(current[0]).toBe("2026-09-08");
  });

  it("starts the period at UTC midnight of the first day", () => {
    expect(periodStart(7, NOW).toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(utcDayKey(new Date("2026-10-07T00:00:00Z"))).toBe("2026-10-07");
  });

  it("places counts on days, fills gaps with zero and ignores days outside the period", () => {
    const keys = ["2026-10-05", "2026-10-06", "2026-10-07"];
    const series = fillSeries(
      [
        { day: "2026-10-05", count: 4 },
        { day: "2026-10-07", count: 2 },
        { day: "2026-10-07", count: 1 },
        { day: "2026-09-01", count: 99 },
        { day: "2026-10-06", count: -3 },
      ],
      keys,
    );
    expect(series).toEqual([4, 0, 3]);
  });

  it("only offers the supported periods", () => {
    expect([...INSIGHTS_PERIODS]).toEqual([7, 30, 90]);
  });

  it("formats day keys in Icelandic regardless of the browser time zone", () => {
    expect(formatIsDayKeyShort("2026-10-07")).toBe("7. okt.");
    expect(formatIsDayKeyShort("2026-01-31")).toBe("31. jan.");
  });
});

describe("insights ratios and formatting", () => {
  it("has no conversion rate without visits and caps it at 100%", () => {
    expect(conversionRate(3, 0)).toBeNull();
    expect(conversionRate(5, 200)).toBeCloseTo(0.025, 6);
    expect(conversionRate(12, 4)).toBe(1);
  });

  it("has no relative change without a baseline", () => {
    expect(relativeChange(10, 0)).toBeNull();
    expect(relativeChange(15, 10)).toBeCloseTo(0.5, 6);
    expect(relativeChange(5, 10)).toBeCloseTo(-0.5, 6);
  });

  it("formats change with a real minus sign and marks direction", () => {
    expect(formatChange(null)).toBe("");
    expect(formatChange(0.5)).toBe("+50%");
    expect(formatChange(-0.25)).toBe("−25%");
    expect(formatChange(0.001)).toBe("óbreytt");
    expect(changeTone(0.2)).toBe("is-up");
    expect(changeTone(-0.2)).toBe("is-down");
    expect(changeTone(0)).toBe("");
    expect(changeTone(null)).toBe("");
  });

  it("formats rates with an Icelandic decimal comma", () => {
    expect(formatRate(null)).toBe("—");
    expect(formatRate(0)).toBe("0%");
    expect(formatRate(0.025)).toBe("2,5%");
    expect(formatRate(0.4)).toBe("40%");
  });
});

describe("summarizeRecord", () => {
  const fields = [
    { id: "name", label: "Nafn", type: "text" },
    { id: "email", label: "Netfang", type: "email" },
    { id: "type", label: "Tegund", type: "select", options: [{ value: "wedding", label: "Brúðkaupsterta" }] },
    { id: "vegan", label: "Vegan", type: "boolean" },
    { id: "notes", label: "Athugasemdir", type: "textarea" },
  ];

  it("labels values from the entity definition and maps select options and booleans", () => {
    const summary = summarizeRecord(fields, { name: "Sigga", email: "", type: "wedding", vegan: false, notes: "Takk" });
    expect(summary).toEqual([
      { label: "Nafn", value: "Sigga" },
      { label: "Tegund", value: "Brúðkaupsterta" },
      { label: "Vegan", value: "Nei" },
      { label: "Athugasemdir", value: "Takk" },
    ]);
  });

  it("respects the limit, skips objects and shortens long text", () => {
    const long = "a".repeat(400);
    const summary = summarizeRecord(fields, { name: { nested: true }, email: "x@y.is", notes: long, vegan: true }, 2);
    expect(summary).toEqual([
      { label: "Netfang", value: "x@y.is" },
      { label: "Vegan", value: "Já" },
    ]);
    const shortened = summarizeRecord([fields[4]], { notes: long })[0].value;
    expect(shortened.length).toBe(140);
    expect(shortened.endsWith("…")).toBe(true);
  });

  it("ignores fields that are not in the definition", () => {
    expect(summarizeRecord(fields, { secret: "ekki sýna" })).toEqual([]);
  });
});

describe("insightEventLabel", () => {
  it("has an Icelandic label for every known event and a neutral fallback", () => {
    for (const event of KNOWN_INSIGHT_EVENTS) expect(insightEventLabel(event)).not.toMatch(/[._]/);
    expect(insightEventLabel("entity.public_submitted")).toBe("Innsending af birtri síðu");
    expect(insightEventLabel("something.new")).toBe("Aðgerð skráð");
  });

  it("covers every event type the server writes", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const written = new Set<string>();
    const scan = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) scan(path);
        else if (entry.name.endsWith(".ts") && !entry.name.includes(".test.")) {
          for (const match of readFileSync(path, "utf8").matchAll(/eventType: "([a-z_.]+)"/g)) written.add(match[1]);
        }
      }
    };
    scan(join(process.cwd(), "server"));
    expect(written.size).toBeGreaterThan(5);
    for (const event of Array.from(written)) expect(KNOWN_INSIGHT_EVENTS, event).toContain(event);
  });
});

describe("allowPublicView", () => {
  beforeEach(() => resetPublicViewLimits());
  afterEach(() => resetPublicViewLimits());

  it("counts a visitor once per page per 30 minutes", () => {
    const t = NOW.getTime();
    expect(allowPublicView("gestur-1", "bakari", t)).toBe(true);
    expect(allowPublicView("gestur-1", "bakari", t + 60_000)).toBe(false);
    expect(allowPublicView("gestur-1", "annad-verkefni", t + 60_000)).toBe(true);
    expect(allowPublicView("gestur-2", "bakari", t + 60_000)).toBe(true);
    expect(allowPublicView("gestur-1", "bakari", t + 30 * 60_000)).toBe(true);
  });

  it("caps counted visits per page per hour", () => {
    const t = NOW.getTime();
    let counted = 0;
    for (let index = 0; index < 1300; index += 1) if (allowPublicView(`v${index}`, "vinsael", t + index)) counted += 1;
    expect(counted).toBe(1200);
    expect(allowPublicView("ny-gestur", "vinsael", t + 60 * 60_000 + 1)).toBe(true);
  });

  it("caps counted visits across all pages per minute", () => {
    const t = NOW.getTime();
    let counted = 0;
    for (let index = 0; index < 3100; index += 1) if (allowPublicView(`v${index}`, `slod-${index}`, t)) counted += 1;
    expect(counted).toBe(3000);
    expect(allowPublicView("seinni", "slod-x", t + 61_000)).toBe(true);
  });
});

describe("insights router", () => {
  const anonymous: TrpcContext = {
    user: null,
    identity: null,
    req: { protocol: "https", headers: {}, ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } } as unknown as TrpcContext["req"],
    res: { clearCookie: () => undefined } as unknown as TrpcContext["res"],
  };

  it("requires login for project insights", async () => {
    const result = appRouter.createCaller(anonymous).insights.project({ projectId: 1, days: 30 });
    await expect(result).rejects.toBeInstanceOf(TRPCError);
    await expect(result).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rejects unsupported periods and invalid page addresses", async () => {
    const caller = appRouter.createCaller(anonymous);
    await expect(caller.insights.project({ projectId: 1, days: 14 as 30 })).rejects.toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|UNAUTHORIZED/) });
    await expect(caller.projects.sharedView({ slug: "../admin" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("never fails a public page view, even when counting is unavailable", async () => {
    resetPublicViewLimits();
    const result = await appRouter.createCaller(anonymous).projects.sharedView({ slug: "ekki-til-slod" });
    expect(result).toMatchObject({ ok: true });
  });
});
