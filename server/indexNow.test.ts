import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildIndexNowPayload, findIndexNowKey, pingIndexNow, sharePageUrl } from "./indexNow";

const KEY = "0123456789abcdef0123456789abcdef";
function dirWithKey() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inow-"));
  fs.writeFileSync(path.join(dir, `${KEY}.txt`), KEY);
  fs.writeFileSync(path.join(dir, "robots.txt"), "x");
  return dir;
}

describe("indexNow", () => {
  it("finds the 32-hex key file and ignores other txt files", () => {
    expect(findIndexNowKey(dirWithKey())).toBe(KEY);
    expect(findIndexNowKey("/nonexistent-dir")).toBeNull();
  });
  it("only submits amplify.is URLs", () => {
    const payload = buildIndexNowPayload(KEY, [sharePageUrl("a b"), "https://evil.example/x"]);
    expect(payload.urlList).toEqual(["https://amplify.is/share/a%20b"]);
    expect(payload.keyLocation).toBe(`https://amplify.is/${KEY}.txt`);
  });
  it("is skipped outside production and without a key", async () => {
    const fetchImpl = vi.fn();
    expect(await pingIndexNow([sharePageUrl("x")], { staticDir: dirWithKey(), fetchImpl: fetchImpl as any })).toBe("skipped");
    expect(await pingIndexNow([sharePageUrl("x")], { staticDir: "/nonexistent-dir", fetchImpl: fetchImpl as any, force: true })).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("sends once and dedupes repeats", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ status: 202 });
    const dir = dirWithKey();
    const url = sharePageUrl("dedupe-test");
    expect(await pingIndexNow([url], { staticDir: dir, fetchImpl: fetchImpl as any, force: true })).toBe("sent");
    expect(await pingIndexNow([url], { staticDir: dir, fetchImpl: fetchImpl as any, force: true })).toBe("skipped");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("never throws when the endpoint fails", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("down"));
    expect(await pingIndexNow([sharePageUrl("fail-test")], { staticDir: dirWithKey(), fetchImpl: fetchImpl as any, force: true })).toBe("skipped");
  });
});
