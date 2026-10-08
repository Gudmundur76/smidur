import { describe, expect, it, vi } from "vitest";
import { buildCodeFrameDocument, sandboxMediaPaths } from "../shared/codeFrame";
import { clearMediaProxyCache, createMediaProxyHandler, mediaKeyFromPath } from "./mediaProxy";

function fakeRes() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 200,
    headersSent: false,
    ended: false,
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
    status(code: number) { this.statusCode = code; return this; },
    end() { this.ended = true; return this; },
    destroy() {},
  };
  return { res, headers };
}

describe("media proxy (Visual Kit images in the sandbox)", () => {
  it("accepts only Visual Kit keys", () => {
    expect(mediaKeyFromPath("/visual-kit/asset-3b60_f9e4.jpg")).toBe("visual-kit/asset-3b60_f9e4.jpg");
    for (const bad of ["/visual-kit/../secret", "/visual-kit/..%2Fx", "/marketing/x.jpg", "/visual-kit/a b.jpg", "/visual-kit/", "/visual-kit/%E0%A4%A", "/visual-kit/x/y.jpg"]) {
      expect(mediaKeyFromPath(bad)).toBeNull();
    }
  });

  it("rejects non-image upstream content and unknown keys without signing", async () => {
    clearMediaProxyCache();
    const sign = vi.fn(async (key: string) => `https://cdn.example/${key}?sig=1`);
    const fetchImpl = vi.fn(async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
    const handler = createMediaProxyHandler({ sign, fetchImpl: fetchImpl as unknown as typeof fetch });
    const a = fakeRes();
    await handler({ method: "GET", path: "/other/x.jpg" } as never, a.res as never);
    expect(a.res.statusCode).toBe(404);
    expect(sign).not.toHaveBeenCalled();
    const b = fakeRes();
    await handler({ method: "GET", path: "/visual-kit/asset-1.jpg" } as never, b.res as never);
    expect(b.res.statusCode).toBe(404);
  });

  it("serves images immutable and cross-origin for the opaque sandbox, caching the signed URL", async () => {
    clearMediaProxyCache();
    const sign = vi.fn(async (key: string) => `https://cdn.example/${key}?sig=1`);
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg", "content-length": "3" } }));
    const handler = createMediaProxyHandler({ sign, fetchImpl: fetchImpl as unknown as typeof fetch });
    for (let i = 0; i < 2; i++) {
      const { res, headers } = fakeRes();
      await handler({ method: "HEAD", path: "/visual-kit/asset-2.jpg" } as never, res as never);
      expect(res.statusCode).toBe(200);
      expect(headers["content-type"]).toBe("image/jpeg");
      expect(headers["cache-control"]).toContain("immutable");
      expect(headers["cross-origin-resource-policy"]).toBe("cross-origin");
    }
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it("rewrites only Visual Kit storage paths inside the sandbox document", () => {
    expect(sandboxMediaPaths('src="/manus-storage/visual-kit/a.jpg" url(/manus-storage/visual-kit/b.jpg) "/manus-storage/other/c.jpg"'))
      .toBe('src="/api/media/visual-kit/a.jpg" url(/api/media/visual-kit/b.jpg) "/manus-storage/other/c.jpg"');
    const doc = buildCodeFrameDocument({ bundle: 'const hero = "/manus-storage/visual-kit/a.jpg";', css: ".h{background:url(/manus-storage/visual-kit/b.jpg)}", origin: "https://amplify.test" });
    expect(doc).toContain("/api/media/visual-kit/a.jpg");
    expect(doc).toContain("/api/media/visual-kit/b.jpg");
    expect(doc).not.toContain("/manus-storage/visual-kit/");
    expect(doc).toMatch(/img-src https:\/\/amplify\.test data: blob:/);
  });
});
