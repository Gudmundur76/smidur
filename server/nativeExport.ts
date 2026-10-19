import sharp from "sharp";
import { GRADLE_RELEASE_SIGNING_LINE, GRADLE_SIGNING_BLOCK, IOS_RELEASE_SCRIPT, KEYSTORE_SCRIPT, SIGNING_GITIGNORE, SIGNING_MARKER, patchIosPlist } from "./nativeSigning";
import { strToU8, zipSync } from "fflate";
import { buildStaticExport, type StaticExportInput } from "./exportStatic";
import { gameIconBackground } from "./gameIcons";
import { PWA_THEME_COLOR, projectIconSvg, shortAppName, slugHue } from "./publishedPwa";

/**
 * Phase 89 — native app packages. Wraps the standalone static export (www/) in a Capacitor 8
 * project with generated icons/splash, a patch script and GitHub Actions that build an Android
 * APK/AAB and an iOS archive. Native folders are generated in CI (`cap add`), so the ZIP stays
 * small, deterministic and always matches the current Capacitor templates.
 */

export const CAPACITOR_VERSION = "8.5.3";
export const CAPACITOR_ASSETS_VERSION = "3.0.5";
export type NativeOrientation = "any" | "portrait" | "landscape";

export type NativeExportInput = StaticExportInput & {
  submitBase: string | null;
  projectId: number;
  /** Games are English and default to landscape; web apps follow the device. */
  isGame?: boolean;
  orientation?: NativeOrientation;
  versionName?: string;
  versionCode?: number;
  fetchImpl?: Parameters<typeof buildStaticExport>[0]["fetchImpl"];
  sign?: (key: string) => Promise<string>;
};

/** Reverse-DNS bundle id, ASCII only: is.amplify.<slug> (Android requires each segment to start with a letter). */
export function nativeAppId(slug: string | null | undefined, projectId: number): string {
  const segment = (slug ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[þÞ]/g, "th")
    .replace(/[ðÐ]/g, "d")
    .replace(/[æÆ]/g, "ae")
    .replace(/[öÖøØ]/g, "o")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 40);
  const safe = segment && /^[a-z]/.test(segment) ? segment : `app${segment}`;
  return `is.amplify.${safe.length > 3 ? safe : `p${projectId}`}`;
}

export function nativeAppName(title: string): string {
  return shortAppName(title.replace(/[<>&"'\\]/g, "").trim() || "Amplify app");
}

/** Safe areas + viewport-fit for edge-to-edge Android 15+/iOS notches; keeps the page background dark under bars. */
export function nativeDocument(html: string): string {
  const viewport = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';
  let out = html.replace(/<meta name="viewport"[^>]*>/, viewport);
  const style = `<style>html{background:${PWA_THEME_COLOR}}body{margin:0;min-height:100vh;box-sizing:border-box;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}</style>`;
  out = out.replace("</head>", `${style}\n</head>`);
  return out;
}

function foregroundSvg(slug: string) {
  // Adaptive-icon foreground: mark only, inside the 66% safe zone, transparent background.
  const inner = projectIconSvg(slug, true)
    .replace(/<rect[^>]*\/>/, "")
    .replace(/<defs>[\s\S]*?<\/defs>/, "")
    .replace(/ clip-path="url\(#c\)"/, "");
  return inner.replace('scale(0.72)', "scale(0.6)").replace(/translate\([^)]*\) scale\([^)]*\)/, "translate(102.4 102.4) scale(0.6)");
}

function backgroundSvg(slug: string) {
  const custom = gameIconBackground(slug);
  if (custom) return custom;
  const hue = slugHue(slug);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 46%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 75% 22%)"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/></svg>`;
}

/** Source images for @capacitor/assets (it renders every density/idiom from these). */
export async function nativeAssetImages(slug: string): Promise<Record<string, Uint8Array>> {
  const png = async (svg: string, size: number) => new Uint8Array(await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer());
  const icon = new Uint8Array(await sharp(Buffer.from(projectIconSvg(slug, true))).resize(1024, 1024).flatten({ background: PWA_THEME_COLOR }).removeAlpha().png().toBuffer());
  const splashMark = await sharp(Buffer.from(projectIconSvg(slug, false))).resize(640, 640).png().toBuffer();
  const splash = async () =>
    new Uint8Array(
      await sharp({ create: { width: 2732, height: 2732, channels: 4, background: PWA_THEME_COLOR } })
        .composite([{ input: splashMark, gravity: "center" }])
        .png()
        .toBuffer(),
    );
  return {
    "assets/icon-only.png": icon,
    "assets/icon-foreground.png": await png(foregroundSvg(slug), 1024),
    "assets/icon-background.png": await png(backgroundSvg(slug), 1024),
    "assets/splash.png": await splash(),
    "assets/splash-dark.png": await splash(),
  };
}

export function capacitorConfig(appId: string, appName: string) {
  return {
    appId,
    appName,
    webDir: "www",
    // https://localhost on Android so fetch/cookies behave like a normal secure origin.
    server: { androidScheme: "https" },
    backgroundColor: PWA_THEME_COLOR,
    plugins: {
      SplashScreen: { launchShowDuration: 900, backgroundColor: PWA_THEME_COLOR, showSpinner: false },
    },
  };
}

export function nativePackageJson(appId: string, appName: string, versionName: string) {
  const name = appId.split(".").pop() ?? "amplify-app";
  return {
    name: `${name}-native`,
    private: true,
    version: versionName,
    description: `${appName} — native app built with Amplify (amplify.is)`,
    type: "module",
    engines: { node: ">=22" },
    scripts: {
      "native:setup": "node scripts/native-setup.mjs",
      "native:sync": "cap sync",
      "android:open": "cap open android",
      "ios:open": "cap open ios",
      "android:debug": "cd android && ./gradlew assembleDebug",
      "android:keystore": "node scripts/android-keystore.mjs",
      "ios:release": "node scripts/ios-release.mjs",
      "android:release": "cd android && ./gradlew bundleRelease",
      "android:apk-release": "cd android && ./gradlew assembleRelease",
    },
    dependencies: {
      "@capacitor/android": CAPACITOR_VERSION,
      "@capacitor/core": CAPACITOR_VERSION,
      "@capacitor/ios": CAPACITOR_VERSION,
    },
    devDependencies: {
      "@capacitor/assets": CAPACITOR_ASSETS_VERSION,
      "@capacitor/cli": CAPACITOR_VERSION,
    },
  };
}

/** Idempotent: adds missing platforms, renders icons/splash, then applies orientation + version. */
export function nativeSetupScript(orientation: NativeOrientation, versionName: string, versionCode: number) {
  return `// Generated by Amplify — safe to run repeatedly.
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const ORIENTATION = process.env.APP_ORIENTATION || ${JSON.stringify(orientation)};
const VERSION_NAME = process.env.APP_VERSION_NAME || ${JSON.stringify(versionName)};
const VERSION_CODE = Number(process.env.APP_VERSION_CODE || ${versionCode});
const only = process.argv.slice(2); // e.g. "android" in CI on Linux
const want = only.length ? only : process.platform === "darwin" ? ["android", "ios"] : ["android"];
const run = cmd => { console.log("> " + cmd); execSync(cmd, { stdio: "inherit" }); };
// Release signing: env vars (CI) or android-signing.properties (local, from npm run android:keystore).
const SIGNING_MARKER = ${JSON.stringify(SIGNING_MARKER)};
const SIGNING_BLOCK = ${JSON.stringify(GRADLE_SIGNING_BLOCK)};
const RELEASE_LINE = ${JSON.stringify(GRADLE_RELEASE_SIGNING_LINE)};
function patchSigning(g) {
  if (g.includes(SIGNING_MARKER)) return g;
  const w = g.replace(/\\n(\\s*)buildTypes\\s*\\{/, m => "\\n" + SIGNING_BLOCK + "\\n" + m.slice(1));
  if (w === g) return g;
  return w.replace(/(buildTypes\\s*\\{\\s*release\\s*\\{)/, "$1\\n" + RELEASE_LINE);
}

const patchIosPlist = ${patchIosPlist.toString()};
// App Store rejects app icons with an alpha channel (ITMS-90717), even fully opaque ones.
async function stripIconAlpha(dir) {
  if (!existsSync(dir)) return;
  const { default: sharp } = await import("sharp");
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".png")) continue;
    const file = dir + "/" + f;
    const buf = await sharp(file).flatten({ background: "${PWA_THEME_COLOR}" }).removeAlpha().png().toBuffer();
    writeFileSync(file, buf);
  }
  console.log("flattened iOS app icons (no alpha)");
}
for (const platform of want) if (!existsSync(platform)) run("npx cap add " + platform);
run("npx capacitor-assets generate " + want.map(p => "--" + p).join(" ") + " --iconBackgroundColor '${PWA_THEME_COLOR}' --splashBackgroundColor '${PWA_THEME_COLOR}'");

function patch(file, edit) {
  if (!existsSync(file)) return;
  const before = readFileSync(file, "utf8");
  const after = edit(before);
  if (after !== before) { writeFileSync(file, after); console.log("patched " + file); }
}

if (want.includes("android")) {
  const value = { portrait: "portrait", landscape: "sensorLandscape", any: "" }[ORIENTATION] ?? "";
  patch("android/app/src/main/AndroidManifest.xml", xml => {
    let out = xml.replace(/\\s+android:screenOrientation="[^"]*"/g, "");
    if (value) out = out.replace(/<activity(\\s)/, '<activity android:screenOrientation="' + value + '"$1');
    return out;
  });
  patch("android/app/build.gradle", gradle => patchSigning(gradle)
    .replace(/versionCode\\s*=?\\s*\\d+/, "versionCode = " + VERSION_CODE)
    .replace(/versionName\\s*=?\\s*"[^"]*"/, 'versionName = "' + VERSION_NAME + '"'));
}

if (want.includes("ios")) {
  const masks = {
    portrait: ["UIInterfaceOrientationPortrait"],
    landscape: ["UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"],
    any: ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"],
  }[ORIENTATION];
  patch("ios/App/App/Info.plist", plist => {
    const list = "<array>\\n" + masks.map(m => "\\t\\t<string>" + m + "</string>").join("\\n") + "\\n\\t</array>";
    return plist
      .replace(/(<key>UISupportedInterfaceOrientations<\\/key>\\s*)<array>[\\s\\S]*?<\\/array>/, "$1" + list)
      .replace(/(<key>CFBundleShortVersionString<\\/key>\\s*)<string>[^<]*<\\/string>/, "$1<string>" + VERSION_NAME + "</string>")
      .replace(/(<key>CFBundleVersion<\\/key>\\s*)<string>[^<]*<\\/string>/, "$1<string>" + VERSION_CODE + "</string>");
  });
  patch("ios/App/App/Info.plist", patchIosPlist);
  await stripIconAlpha("ios/App/App/Assets.xcassets/AppIcon.appiconset");
}

run("npx cap sync " + want.join(" ").trim());
console.log("Native projects ready: " + want.join(", "));
`;
}

export const ANDROID_WORKFLOW = `name: Android
on:
  workflow_dispatch:
  push:
    branches: [main]
jobs:
  build:
    runs-on: ubuntu-latest
    env:
      HAS_KEYSTORE: \${{ secrets.ANDROID_KEYSTORE_BASE64 != '' }}
      HAS_PLAY: \${{ secrets.PLAY_SERVICE_ACCOUNT_JSON != '' }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: 21 }
      - uses: android-actions/setup-android@v3
      - run: npm install --no-audit --no-fund
      - run: echo "APP_ID=$(node -p "require('./capacitor.config.json').appId")" >> "$GITHUB_ENV"
      - run: npm run native:setup -- android
        env:
          APP_VERSION_CODE: \${{ github.run_number }}
      - name: Debug APK (install directly on a phone)
        run: cd android && ./gradlew assembleDebug --no-daemon
      - name: Signed release bundle (.aab) for Google Play
        if: env.HAS_KEYSTORE == 'true'
        env:
          KEYSTORE_B64: \${{ secrets.ANDROID_KEYSTORE_BASE64 }}
          ANDROID_KEYSTORE_PASSWORD: \${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          ANDROID_KEY_ALIAS: \${{ secrets.ANDROID_KEY_ALIAS }}
          ANDROID_KEY_PASSWORD: \${{ secrets.ANDROID_KEY_PASSWORD }}
        run: |
          echo "$KEYSTORE_B64" | base64 -d > "$RUNNER_TEMP/upload.jks"
          export ANDROID_KEYSTORE_FILE="$RUNNER_TEMP/upload.jks"
          cd android && ./gradlew bundleRelease assembleRelease --no-daemon
      - name: Upload to Google Play (internal testing)
        if: env.HAS_KEYSTORE == 'true' && env.HAS_PLAY == 'true'
        uses: r0adkll/upload-google-play@v1
        with:
          serviceAccountJsonPlainText: \${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
          packageName: \${{ env.APP_ID }}
          releaseFiles: android/app/build/outputs/bundle/release/app-release.aab
          track: internal
          status: draft
      - uses: actions/upload-artifact@v4
        with:
          name: android
          path: |
            android/app/build/outputs/apk/debug/*.apk
            android/app/build/outputs/bundle/release/*.aab
            android/app/build/outputs/apk/release/*.apk
          if-no-files-found: warn
`;

export const IOS_WORKFLOW = `name: iOS
on:
  workflow_dispatch:
  push:
    tags: ["v*"]
jobs:
  build:
    # Capacitor 8 needs Xcode 26+.
    runs-on: macos-26
    env:
      HAS_APPSTORE: \${{ secrets.APPSTORE_API_KEY_ID != '' }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm install --no-audit --no-fund
      - run: npm run native:setup -- ios
        env:
          APP_VERSION_CODE: \${{ github.run_number }}
      - name: Simulator build (checks the project compiles; no signing needed)
        run: xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
      - name: Check App Store secrets
        env:
          A: \${{ secrets.APPSTORE_API_KEY_ID }}
          B: \${{ secrets.APPSTORE_API_ISSUER_ID }}
          C: \${{ secrets.APPSTORE_API_KEY_P8 }}
          D: \${{ secrets.APPLE_TEAM_ID }}
        run: |
          missing=""
          [ -z "$A" ] && missing="$missing APPSTORE_API_KEY_ID"; [ -z "$B" ] && missing="$missing APPSTORE_API_ISSUER_ID"
          [ -z "$C" ] && missing="$missing APPSTORE_API_KEY_P8"; [ -z "$D" ] && missing="$missing APPLE_TEAM_ID"
          if [ -n "$missing" ]; then echo "::notice::TestFlight upload skipped. Missing secrets:$missing"; fi
          if [ -n "$A$B$C$D" ] && [ -n "$missing" ]; then echo "::error::Some App Store secrets are set but not all:$missing"; exit 1; fi
      - name: App Store archive (needs an Apple Developer account)
        if: env.HAS_APPSTORE == 'true'
        env:
          API_KEY_ID: \${{ secrets.APPSTORE_API_KEY_ID }}
          API_ISSUER_ID: \${{ secrets.APPSTORE_API_ISSUER_ID }}
          API_KEY_P8: \${{ secrets.APPSTORE_API_KEY_P8 }}
          TEAM_ID: \${{ secrets.APPLE_TEAM_ID }}
        run: |
          mkdir -p ~/.appstoreconnect/private_keys
          echo "$API_KEY_P8" > ~/.appstoreconnect/private_keys/AuthKey_$API_KEY_ID.p8
          xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -archivePath "$RUNNER_TEMP/App.xcarchive" \\
            -destination 'generic/platform=iOS' DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates \\
            -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_$API_KEY_ID.p8 -authenticationKeyID "$API_KEY_ID" -authenticationKeyIssuerID "$API_ISSUER_ID" archive
          printf '%s' '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>upload</string></dict></plist>' > "$RUNNER_TEMP/export.plist"
          xcodebuild -exportArchive -archivePath "$RUNNER_TEMP/App.xcarchive" -exportOptionsPlist "$RUNNER_TEMP/export.plist" -allowProvisioningUpdates \\
            -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_$API_KEY_ID.p8 -authenticationKeyID "$API_KEY_ID" -authenticationKeyIssuerID "$API_ISSUER_ID" -exportPath "$RUNNER_TEMP/export"
`;

export function nativeReadme(appName: string, appId: string, isGame: boolean) {
  return `# ${appName} — native app (Android + iOS)

Built with Amplify (https://amplify.is). The app itself lives in \`www/\` (the same standalone build as the web export);
Capacitor ${CAPACITOR_VERSION} wraps it as a real Android and iOS app. App id: \`${appId}\`.

## Quick start (your computer)
Requirements: Node 22+, JDK 21 + Android Studio (Otter 2025.2.1+) for Android, Xcode 26+ on a Mac for iOS.

    npm install
    npm run native:setup        # adds android/ (and ios/ on a Mac), icons, splash, orientation
    npm run android:debug       # APK in android/app/build/outputs/apk/debug/
    npm run android:open        # or open in Android Studio / Xcode (ios:open)

## Without installing anything: GitHub Actions
Push this folder to a (private) GitHub repository. \`.github/workflows/android.yml\` builds an installable debug APK on every push;
open the run and download the **android** artifact. \`ios.yml\` (run manually) checks the iOS build on a macOS runner.

### Store releases
- **Google Play — signed release:**
  1. \`npm run android:keystore\` once. It creates \`upload.jks\`, \`android-signing.properties\` and \`github-secrets.txt\` (all gitignored).
     Back up \`upload.jks\` + its password: every future update must be signed with the same key (Play App Signing can reset a lost upload key, but it takes days).
  2. Local: \`npm run native:setup && npm run android:release\` → \`android/app/build/outputs/bundle/release/app-release.aab\`. Upload it in Play Console.
  3. CI: paste the four lines from \`github-secrets.txt\` as repository secrets (ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD),
     then delete the file. Every push builds a signed \`.aab\` + release APK (artifact **android**).
  4. Optional auto-upload: create the app in Play Console and upload the first \`.aab\` by hand (Google requires this), then add a service account with
     release access and store its JSON key as secret PLAY_SERVICE_ACCOUNT_JSON. Each push then uploads a draft to the **internal testing** track.
  - Play needs: a developer account (USD 25 once), app listing, privacy policy URL, content rating and data-safety form. New personal accounts must run a
    closed test with at least 12 testers for 14 days before production.
- **App Store / TestFlight — signed release:**
  1. Join the Apple Developer Program (99 USD/year) and note your Team ID (developer.apple.com → Membership details).
  2. Create the app in App Store Connect → Apps → + with bundle id \`${appId}\` (Xcode can also register it on first archive).
  3. App Store Connect → Users and Access → Integrations → App Store Connect API → generate a key with the **Admin** role
     (needed so Xcode can create the distribution certificate and profile automatically). Download \`AuthKey_<KEY_ID>.p8\` once — Apple won't show it again.
  4. CI: add repository secrets APPLE_TEAM_ID, APPSTORE_API_KEY_ID, APPSTORE_API_ISSUER_ID and APPSTORE_API_KEY_P8 (the .p8 file contents).
     Run **iOS** from the Actions tab, or push a tag like \`v1.0.1\`. It archives, signs and uploads the build to TestFlight.
  5. On a Mac instead: \`npm run native:setup && APPLE_TEAM_ID=... APPSTORE_API_KEY_ID=... APPSTORE_API_ISSUER_ID=... npm run ios:release\`
     (key file at \`./AuthKey_<KEY_ID>.p8\`, gitignored). Without the API variables it exports a signed .ipa you can upload with Apple's Transporter app.
  - Handled for you: build number = CI run number (must rise each upload), app icons have no alpha channel, and
    \`ITSAppUsesNonExemptEncryption = false\` (the app uses only standard HTTPS) so TestFlight doesn't stop at export compliance.
  - Before review Apple needs screenshots, a privacy policy URL, the privacy "nutrition label" and age rating. Apps that are only a wrapped
    website can be rejected (guideline 4.2); games and apps with real interaction usually pass.

## What keeps working
- Login, data, forms${isGame ? ", leaderboards" : ""} and payments talk to Amplify over HTTPS, exactly like the web version.
- Payments open Stripe in the phone's browser and return to the published web page. Apple and Google require their own
  in-app purchase systems for digital goods inside apps; Stripe is fine for physical goods and services.
- Replace \`assets/icon-only.png\` (1024×1024), \`assets/icon-foreground.png\`, \`assets/icon-background.png\` and \`assets/splash.png\` (2732×2732) with your own art and run \`npm run native:setup\` again.
- Orientation: ${isGame ? "landscape (games)" : "follows the device"}. Change with \`APP_ORIENTATION=portrait|landscape|any npm run native:setup\`.

## Updating
Export again from Amplify, replace \`www/\` and run \`npm run native:sync\`. Bump the version with \`APP_VERSION_NAME\` / \`APP_VERSION_CODE\`.
`;
}

export type NativeExportResult = { fileName: string; files: Record<string, Uint8Array>; zip: Uint8Array; notes: string[]; appId: string };

export async function buildNativeExport(input: NativeExportInput): Promise<NativeExportResult> {
  const web = await buildStaticExport({ ...input, lang: input.isGame ? "en" : input.lang });
  const appId = nativeAppId(input.publicSlug, input.projectId);
  const appName = nativeAppName(input.title);
  const orientation: NativeOrientation = input.orientation ?? (input.isGame ? "landscape" : "any");
  const versionName = input.versionName ?? "1.0.0";
  const versionCode = input.versionCode ?? 1;
  const files: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(web.files)) {
    if (path === "README.txt") continue;
    files[`www/${path}`] = path === "index.html" ? strToU8(nativeDocument(new TextDecoder().decode(bytes))) : bytes;
  }
  Object.assign(files, await nativeAssetImages(input.publicSlug || `p${input.projectId}`));
  const json = (value: unknown) => strToU8(`${JSON.stringify(value, null, 2)}\n`);
  files["capacitor.config.json"] = json(capacitorConfig(appId, appName));
  files["package.json"] = json(nativePackageJson(appId, appName, versionName));
  files["scripts/native-setup.mjs"] = strToU8(nativeSetupScript(orientation, versionName, versionCode));
  files[".github/workflows/android.yml"] = strToU8(ANDROID_WORKFLOW);
  files[".github/workflows/ios.yml"] = strToU8(IOS_WORKFLOW);
  files[".gitignore"] = strToU8(["node_modules/", "android/", "ios/", ...SIGNING_GITIGNORE, ""].join("\n"));
  files["scripts/android-keystore.mjs"] = strToU8(KEYSTORE_SCRIPT);
  files["scripts/ios-release.mjs"] = strToU8(IOS_RELEASE_SCRIPT);
  files["README.md"] = strToU8(nativeReadme(appName, appId, Boolean(input.isGame)));
  const zip = zipSync(files, { level: 6 });
  return { fileName: `${appId.split(".").pop()}-native-amplify.zip`, files, zip, notes: web.notes, appId };
}
