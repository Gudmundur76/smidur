import { beforeEach, describe, expect, it, vi } from "vitest";
const notify = vi.fn();
vi.mock("./_core/notification", () => ({ notifyOwner: (...a: unknown[]) => notify(...a) }));
import { _resetOwnerAlertsForTest, alertOwner } from "./ownerAlerts";

describe("alertOwner", () => {
  beforeEach(() => { notify.mockReset(); notify.mockResolvedValue(true); _resetOwnerAlertsForTest(); });
  it("sends a compact title and content", () => {
    expect(alertOwner("Ný fyrirspurn", ["Nafn: Jón", null, "Netfang: j@x.is"])).toBe(true);
    expect(notify).toHaveBeenCalledWith({ title: "Ný fyrirspurn", content: "Nafn: Jón\nNetfang: j@x.is" });
  });
  it("dedupes the same key for a minute", () => {
    expect(alertOwner("a", ["x"], "k", 1000)).toBe(true);
    expect(alertOwner("a", ["x"], "k", 30_000)).toBe(false);
    expect(alertOwner("a", ["x"], "k", 62_000)).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it("never throws when the service rejects or returns false", async () => {
    notify.mockRejectedValueOnce(new Error("down"));
    expect(() => alertOwner("b", ["y"])).not.toThrow();
    notify.mockResolvedValueOnce(false);
    expect(() => alertOwner("c", ["z"])).not.toThrow();
    await new Promise(r => setTimeout(r, 5));
  });
  it("limits oversized input", () => {
    alertOwner("t".repeat(500), ["l".repeat(2000)]);
    const arg = notify.mock.calls[0][0];
    expect(arg.title.length).toBe(200); expect(arg.content.length).toBe(400);
  });
});
