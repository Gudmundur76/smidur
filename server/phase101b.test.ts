import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("Phase 101b — phone tap and seamless mode-7 sky", () => {
  const playtest = readFileSync("server/gameQa/playtest.ts", "utf8");
  const twod = readFileSync("client/src/runtime/twod.ts", "utf8");
  it("phone taps use dispatchTouchEvent (synthesizeTapGesture never clicks in headless Chrome)", () => {
    const fn = playtest.slice(playtest.indexOf("async function tapGesture"), playtest.indexOf("async function tapGesture") + 200);
    expect(fn).toContain("touch(page, x, y, 80)");
    expect(fn).not.toContain("synthesizeTapGesture");
  });
  it("drawMode7Sky mirrors alternate tiles by default", () => {
    const fn = twod.slice(twod.indexOf("export function drawMode7Sky"), twod.indexOf("export function drawMode7("));
    expect(fn).toContain("mirror?: boolean");
    expect(fn).toContain("ctx.scale(-1, 1)");
  });
});
