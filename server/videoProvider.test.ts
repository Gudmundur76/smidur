import { describe, expect, it } from "vitest";
import { generateVideo, VideoGenerationError } from "./videoProvider";
const models = { data: [{ id: "x-ai/grok-imagine-video-1.5-lite", pricing_skus: { cents_per_video_output_second_720p: "3", cents_per_image_input: "1" } }] };
function fakeFetch(steps: string[] = ["in_progress", "completed"]) {
  const calls: string[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/videos/models")) return new Response(JSON.stringify(models));
    if (url.endsWith("/videos") && init?.method === "POST") return new Response(JSON.stringify({ id: "j1", polling_url: "https://openrouter.ai/api/v1/videos/j1", status: "pending" }), { status: 202 });
    if (url.endsWith("/videos/j1")) { const s = steps.shift() ?? "completed"; return new Response(JSON.stringify(s === "completed" ? { status: s, unsigned_urls: ["https://openrouter.ai/api/v1/videos/j1/content?index=0"], usage: { cost: 0.25 } } : { status: s })); }
    return new Response(Buffer.alloc(2000, 1));
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const base = { env: { OPENROUTER_API_KEY: "k" } as NodeJS.ProcessEnv, sleep: async () => {}, pollMs: 0 };
describe("videoProvider", () => {
  it("submits, polls and downloads", async () => {
    const f = fakeFetch();
    const v = await generateVideo({ prompt: "a rune glows", maxCostUsd: 1 }, { ...base, fetchImpl: f.impl });
    expect(v.buffer.length).toBe(2000);
    expect(v.costUsd).toBe(0.25);
    expect(f.calls.filter(c => c.startsWith("POST")).length).toBe(1);
  });
  it("refuses when the estimate exceeds the cap or the key is missing", async () => {
    const f = fakeFetch();
    await expect(generateVideo({ prompt: "x", durationSec: 15, maxCostUsd: 0.4 }, { ...base, fetchImpl: f.impl })).rejects.toMatchObject({ kind: "too_expensive" });
    expect(f.calls.some(c => c.startsWith("POST"))).toBe(false);
    await expect(generateVideo({ prompt: "x", maxCostUsd: 1 }, { env: {} as NodeJS.ProcessEnv, fetchImpl: f.impl })).rejects.toBeInstanceOf(VideoGenerationError);
  });
  it("prices 8s 720p lite with an image at $0.25", async () => {
    const { estimateVideoCostUsd } = await import("./videoProvider");
    expect(await estimateVideoCostUsd("x-ai/grok-imagine-video-1.5-lite", 8, "720p", { fetchImpl: fakeFetch().impl }, 1)).toBeCloseTo(0.25, 5);
    expect(await estimateVideoCostUsd("x-ai/grok-imagine-video-1.5-lite", 8, "4k", { fetchImpl: fakeFetch().impl })).toBeNull();
  });
  it("surfaces provider failures", async () => {
    const f = fakeFetch(["failed"]);
    await expect(generateVideo({ prompt: "x", maxCostUsd: 1 }, { ...base, fetchImpl: f.impl })).rejects.toMatchObject({ kind: "provider" });
  });
});
