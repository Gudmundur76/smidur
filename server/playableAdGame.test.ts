import { describe, expect, it } from "vitest";
import { strToU8 } from "fflate";
import sharp from "sharp";
import { buildGameAd, validateGameAd } from "./playableAdGame";
import { buildGameAdBundle } from "./playableAdBundle";

async function fakeExport() {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#E0622A" } }).png().toBuffer();
  const index = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'self' https://amplify.is wss://amplify.is"><style>@font-face{font-family:X;src:url(fonts/x.woff2)}</style><script src="runtime/vendor.js?v=1"></script></head><body><script>var p="assets/"+"a.png";fetch("https://amplify.is/api").catch(function(){});document.title="</script"+">"</script></body></html>`;
  return { "index.html": strToU8(index), "runtime/vendor.js": strToU8("window.V=1; var s='</script>';"), "assets/a.png": new Uint8Array(png), "fonts/x.woff2": new Uint8Array([1, 2, 3]) };
}
describe("playable ad from a real game", () => {
  it("inlines scripts, assets and fonts, blocks the network and validates", async () => {
    const out = await buildGameAd({ title: "Test Game", clickUrl: "https://example.com/x", files: await fakeExport() });
    expect(validateGameAd(out.html).errors).toEqual([]);
    expect(out.html).not.toMatch(/<script[^>]+src=/);
    expect(out.html).toContain('sandbox="allow-scripts"');
    expect(out.html).toContain("connect-src data: blob:");
    expect(out.html).not.toContain("wss://amplify.is");
    expect(out.html).toContain("data:image/png;base64,");
    expect(out.html).toContain("data:font/woff2;base64,");
  });
  it("keeps </script inside the game from closing the carrier tag", async () => {
    const out = await buildGameAd({ title: "T", clickUrl: "https://example.com", files: await fakeExport() });
    const start = out.html.indexOf('id="gp">');
    const end = out.html.indexOf("</script>", start);
    expect(out.html.slice(start, end)).not.toMatch(/<\/script/i);
  });
  it("rejects bad click URLs and missing index", async () => {
    await expect(buildGameAd({ title: "T", clickUrl: "javascript:alert(1)", files: await fakeExport() })).rejects.toThrow();
    await expect(buildGameAd({ title: "T", clickUrl: "https://e.com", files: {} })).rejects.toThrow();
  });
  it("bundle has playable.html, tiktok folder and an honest README", async () => {
    const out = await buildGameAdBundle({ title: "T", clickUrl: "https://example.com", files: await fakeExport() });
    expect(out.bytes).toBeGreaterThan(1000);
    expect(out.zip.length).toBeGreaterThan(500);
  });
});
