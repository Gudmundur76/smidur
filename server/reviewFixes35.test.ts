import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GENERIC_INVALID_MESSAGE, friendlyValidationMessage, icelandicIssueMessage } from "./_core/zodMessages";
import { MAX_STORED_IMAGE_BYTES, loadStoredImage } from "./marketing/service";

describe("Icelandic validation messages", () => {
  const schema = z.object({
    id: z.uuid(),
    count: z.number().int().min(1),
    text: z.string().min(3).max(5),
    kind: z.enum(["a", "b"]),
    attest: z.literal(true, { error: "Staðfestu að þú eigir vefinn" }),
  });
  const issues = (value: unknown) => {
    const result = schema.safeParse(value);
    if (result.success) throw new Error("expected failure");
    return result.error;
  };

  it("maps library messages to short Icelandic text and keeps Icelandic schema messages", () => {
    const error = issues({ id: "x", count: 0, text: "abcdefg", kind: "c", attest: false });
    const messages = error.issues.map(icelandicIssueMessage);
    expect(messages).toEqual([
      "Gildið er á röngu sniði.",
      "Gildið er of lágt (minnst 1).",
      "Textinn er of langur (mest 5 stafir).",
      "Ógilt val.",
      "Staðfestu að þú eigir vefinn",
    ]);
    expect(friendlyValidationMessage(error)).toBe("Gildið er á röngu sniði.");
    for (const message of messages) expect(message).not.toMatch(/[[\]{}]|Invalid|Expected|regex/);
  });

  it("only handles validation errors", () => {
    expect(friendlyValidationMessage(new Error("boom"))).toBeNull();
    expect(friendlyValidationMessage({ issues: [] })).toBeNull();
    expect(icelandicIssueMessage({ code: "custom", message: "English only" })).toBe(GENERIC_INVALID_MESSAGE);
  });
});

describe("stored image byte cap", () => {
  const signedUrl = async (key: string) => `https://storage.test/${key}`;

  it("refuses an oversized declared length before buffering", async () => {
    const fetchImpl = async () => new Response(new Uint8Array(8), { headers: { "content-length": String(MAX_STORED_IMAGE_BYTES + 1) } });
    await expect(loadStoredImage("cap/declared.png", { signedUrl, fetchImpl: fetchImpl as typeof fetch })).rejects.toThrow(/too large/);
  });

  it("stops reading a body that grows past the cap", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 20) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const fetchImpl = async () => new Response(body);
    await expect(loadStoredImage("cap/stream.png", { signedUrl, fetchImpl: fetchImpl as typeof fetch })).rejects.toThrow(/too large/);
    expect(sent).toBeLessThanOrEqual(17);
  });

  it("still loads ordinary images", async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#123456" } }).png().toBuffer();
    const fetchImpl = async () => new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
    const loaded = await loadStoredImage("cap/ok.png", { signedUrl, fetchImpl: fetchImpl as typeof fetch });
    expect(loaded).toBeTruthy();
  });
});
