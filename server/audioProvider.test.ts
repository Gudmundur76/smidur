import { describe, expect, it } from "vitest";
import { AudioGenerationError, generateMusicClip, generateSpeech, parseAudioStream } from "./audioProvider";
import { withProvenance } from "./assetPipeline";

const mp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(3000, 1)]);
const env = { OPENROUTER_API_KEY: "k" } as NodeJS.ProcessEnv;
const stream = (b: Buffer, cost = 0.04) =>
  `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: b.subarray(0, 1500).toString("base64") } } }] })}\n\n` +
  `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: b.subarray(1500).toString("base64") } } }], usage: { cost } })}\n\ndata: [DONE]\n`;

describe("audio provider", () => {
  it("joins streamed audio chunks and reads the cost", () => {
    const { audio, costUsd } = parseAudioStream(stream(mp3));
    expect(audio.equals(mp3)).toBe(true);
    expect(costUsd).toBe(0.04);
  });
  it("generates a music clip, tracks spend and sends the style tone", async () => {
    let sent = "";
    const fetchImpl = (async (_u: string, init: RequestInit) => { sent = String(init.body); return new Response(stream(mp3)); }) as unknown as typeof fetch;
    const ctx = { projectId: null, kind: "audio", maxCostUsd: 1, spentUsd: 0, style: { artStyle: "x", palette: [], fonts: [], tone: "grim", banned: [] } };
    const result = await withProvenance(ctx, () => generateMusicClip({ prompt: "fjord ambience" }, { env, fetchImpl }));
    expect(result.costUsd).toBe(0.04);
    expect(ctx.spentUsd).toBe(0.04);
    expect(sent).toContain("Tone: grim.");
  });
  it("refuses once the cost cap is spent and rejects non-audio or bad requests", async () => {
    const fetchImpl = (async () => new Response("nope")) as unknown as typeof fetch;
    await expect(withProvenance({ projectId: null, kind: "audio", maxCostUsd: 0.01, spentUsd: 0.02 }, () => generateMusicClip({ prompt: "x" }, { env, fetchImpl }))).rejects.toThrow(/cost cap/);
    await expect(generateMusicClip({ prompt: "x" }, { env, fetchImpl })).rejects.toMatchObject({ kind: "invalid" });
    await expect(generateSpeech({ text: "" }, { env })).rejects.toBeInstanceOf(AudioGenerationError);
    await expect(generateSpeech({ text: "hi" }, { env: {} as NodeJS.ProcessEnv })).rejects.toMatchObject({ kind: "not_configured" });
  });
  it("maps provider status codes and prices speech per character", async () => {
    const f402 = (async () => new Response("{}", { status: 402 })) as unknown as typeof fetch;
    await expect(generateSpeech({ text: "hello" }, { env, fetchImpl: f402 })).rejects.toMatchObject({ kind: "quota" });
    const ok = (async () => new Response(mp3)) as unknown as typeof fetch;
    const r = await generateSpeech({ text: "x".repeat(100) }, { env, fetchImpl: ok });
    expect(r.costUsd).toBeCloseTo(0.004, 6);
  });
});
