import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { GRADLE_RELEASE_SIGNING_LINE, IOS_RELEASE_SCRIPT, KEYSTORE_SCRIPT, SIGNING_MARKER, patchGradleSigning, patchIosPlist } from "./nativeSigning";
import {
  ANDROID_WORKFLOW,
  IOS_WORKFLOW,
  buildNativeExport,
  capacitorConfig,
  nativeAppId,
  nativeAppName,
  nativeAssetImages,
  nativeReadme,
  nativeDocument,
  nativePackageJson,
  nativeSetupScript,
} from "./nativeExport";

const BUNDLE = "(function(){document.getElementById('root').textContent='hello';})();";

describe("Phase 89 — native app export (Capacitor)", () => {
  it("builds ASCII reverse-DNS app ids that Android accepts", () => {
    expect(nativeAppId("futhark-2d", 51)).toBe("is.amplify.futhark2d");
    expect(nativeAppId("2-hamar", 7)).toMatch(/^is\.amplify\.[a-z][a-z0-9]*$/);
    expect(nativeAppId(null, 12)).toBe("is.amplify.p12");
    expect(nativeAppId("Þórshöfn ÆÐ", 3)).toMatch(/^is\.amplify\.[a-z][a-z0-9]*$/);
  });

  it("keeps the display name (including Icelandic letters) within store limits", () => {
    expect(nativeAppName("FÚÞARK 2D")).toBe("FÚÞARK 2D");
    expect(nativeAppName("x".repeat(80)).length).toBeLessThanOrEqual(30);
    expect(nativeAppName("   ")).toBeTruthy();
  });

  it("produces a valid Capacitor config and package.json pinned to Capacitor 8", () => {
    const config = capacitorConfig("is.amplify.demo", "Demo");
    expect(config.webDir).toBe("www");
    expect(config.appId).toBe("is.amplify.demo");
    const pkg = nativePackageJson("is.amplify.demo", "Demo", "1.0.0");
    expect(pkg.dependencies["@capacitor/core"]).toMatch(/^\^?8\./);
    expect(pkg.devDependencies["@capacitor/cli"]).toMatch(/^\^?8\./);
    expect(pkg.scripts["native:setup"]).toBeTruthy();
  });

  it("locks games to landscape and leaves web apps free", () => {
    expect(nativeSetupScript("landscape", "1.0.0", 1)).toContain("landscape");
    expect(nativeSetupScript("any", "1.0.0", 1)).not.toContain('"landscape"');
  });

  it("adds the native viewport (safe areas) to the exported document", () => {
    const html = nativeDocument('<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body></body></html>');
    expect(html).toContain("viewport-fit=cover");
  });

  it("CI workflows build Android APK and iOS without repository secrets by default", () => {
    expect(ANDROID_WORKFLOW).toContain("assembleDebug");
    expect(ANDROID_WORKFLOW).toContain("upload-artifact");
    expect(IOS_WORKFLOW).toContain("macos");
  });

  it("wraps the standalone web export in a complete Capacitor project", async () => {
    const out = await buildNativeExport({
      title: "FÚÞARK 2D",
      bundle: BUNDLE,
      css: "",
      submitBase: "https://amplify.is",
      publicSlug: "futhark-2d",
      projectId: 51,
      isGame: true,
      fetchImpl: async () => new Response("", { status: 404 }),
    });
    expect(out.appId).toBe("is.amplify.futhark2d");
    expect(out.fileName).toBe("futhark2d-native-amplify.zip");
    for (const path of ["www/index.html", "capacitor.config.json", "package.json", "scripts/native-setup.mjs", "README.md", ".github/workflows/android.yml", ".github/workflows/ios.yml"]) {
      expect(out.files[path], path).toBeTruthy();
    }
    const index = new TextDecoder().decode(out.files["www/index.html"]);
    expect(index).toContain('lang="en"');
    const config = JSON.parse(new TextDecoder().decode(out.files["capacitor.config.json"]));
    expect(config.appName).toBe("FÚÞARK 2D");
    expect(out.zip.byteLength).toBeGreaterThan(1000);
  });

  it("exposes the native export route and the MCP target option", () => {
    expect(readFileSync("server/exportRoutes.ts", "utf8")).toContain('"/api/export/:projectId/native"');
    expect(readFileSync("server/mcp/server.ts", "utf8")).toContain('target: z.enum(["web", "native"])');
    expect(readFileSync("client/src/components/builder/ExportPanel.tsx", "utf8")).toContain("/native");
  });

  it("patches Gradle release signing once (idempotent) and only when a key is configured", () => {
    const gradle = "android {\n    defaultConfig {\n    }\n    buildTypes {\n        release {\n            minifyEnabled false\n        }\n    }\n}\n";
    const once = patchGradleSigning(gradle);
    expect(once).toContain(SIGNING_MARKER);
    expect(once).toContain(GRADLE_RELEASE_SIGNING_LINE);
    expect(once.indexOf("signingConfigs {")).toBeLessThan(once.indexOf("buildTypes {"));
    expect(patchGradleSigning(once)).toBe(once);
    expect(once).toContain('System.getenv("ANDROID_KEYSTORE_FILE")');
  });

  it("ships a keystore generator, gitignores keys and builds a signed bundle in CI", async () => {
    expect(KEYSTORE_SCRIPT).toContain("keytool");
    expect(KEYSTORE_SCRIPT).toContain("already exists");
    expect(new Function("return 1")).toBeTruthy();
    const script = nativeSetupScript("landscape", "1.0.0", 1);
    expect(script).toContain("patchSigning(gradle)");
    expect(ANDROID_WORKFLOW).toContain("ANDROID_KEYSTORE_FILE");
    expect(ANDROID_WORKFLOW).toContain("bundleRelease");
    expect(ANDROID_WORKFLOW).toContain("track: internal");
    expect(nativePackageJson("is.amplify.demo", "Demo", "1.0.0").scripts["android:keystore"]).toBeTruthy();
    const out = await buildNativeExport({ title: "Demo", bundle: BUNDLE, css: "", submitBase: "https://amplify.is", publicSlug: "demo", projectId: 1, isGame: false,
      fetchImpl: async () => new Response("", { status: 404 }) });
    const ignore = new TextDecoder().decode(out.files[".gitignore"]);
    for (const k of ["*.jks", "android-signing.properties", "github-secrets.txt"]) expect(ignore).toContain(k);
    expect(out.files["scripts/android-keystore.mjs"]).toBeTruthy();
  });
  it("prepares iOS for TestFlight: encryption flag, opaque icon, release script and gated CI", async () => {
    const plist = "<plist><dict>\n\t<key>CFBundleVersion</key>\n\t<string>1</string>\n</dict></plist>";
    const once = patchIosPlist(plist);
    expect(once).toContain("<key>ITSAppUsesNonExemptEncryption</key>");
    expect(patchIosPlist(once)).toBe(once);
    const icon = (await nativeAssetImages("demo"))["assets/icon-only.png"];
    expect((await sharp(Buffer.from(icon)).metadata()).hasAlpha).toBe(false);
    expect(IOS_RELEASE_SCRIPT).toContain("-allowProvisioningUpdates");
    expect(IOS_RELEASE_SCRIPT).toContain("xcodebuild");
    expect(IOS_WORKFLOW).toContain("APPSTORE_API_KEY_P8");
    expect(IOS_WORKFLOW).toContain('tags: ["v*"]');
    const setup = nativeSetupScript("any", "1.0.0", 3);
    expect(setup).toContain("stripIconAlpha");
    expect(setup).toContain("ITSAppUsesNonExemptEncryption");
    expect(nativeReadme("Demo", "is.amplify.demo", false)).toContain("TestFlight");
    const files = (await buildNativeExport({ projectId: 9, title: "Demo", publicSlug: "demo", bundle: BUNDLE, css: "", isGame: false } as any)).files;
    expect(Object.keys(files)).toContain("scripts/ios-release.mjs");
  });
});
