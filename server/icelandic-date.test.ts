import { describe, expect, it } from "vitest";
import { formatIsDateLong, formatIsDateShort, formatIsDateTime, formatIsDayLong } from "../shared/icelandicDate";

// Local-time constructor keeps these tests independent of the machine time zone.
const sample = new Date(2026, 9, 6, 9, 5); // þriðjudagur 6. október 2026 kl. 09:05

describe("Icelandic date formatting without Intl locale data", () => {
  it("formats long dates", () => {
    expect(formatIsDateLong(sample)).toBe("6. október 2026");
    expect(formatIsDateLong(new Date(2026, 7, 1))).toBe("1. ágúst 2026");
  });

  it("formats short dates with Icelandic month abbreviations", () => {
    expect(formatIsDateShort(sample)).toBe("6. okt.");
    expect(formatIsDateShort(new Date(2026, 4, 17))).toBe("17. maí");
  });

  it("formats weekday headings", () => {
    expect(formatIsDayLong(sample)).toBe("þriðjudagur, 6. október");
  });

  it("formats date and 24-hour time", () => {
    expect(formatIsDateTime(sample)).toBe("6. okt. 2026, kl. 09:05");
  });

  it("accepts ISO strings and timestamps", () => {
    const iso = sample.toISOString();
    expect(formatIsDateLong(iso)).toBe("6. október 2026");
    expect(formatIsDateShort(sample.getTime())).toBe("6. okt.");
  });

  it("returns an em dash for invalid input instead of throwing", () => {
    expect(formatIsDateLong("not a date")).toBe("—");
    expect(formatIsDateTime(Number.NaN)).toBe("—");
  });
});
