/**
 * Phase 84 — interface strings for the white-label builder shell.
 * English is the source language; partners pick any locale and the server machine-translates
 * this dictionary once (stored per tenant, editable). `{name}` placeholders must be preserved.
 */
export const WL_MESSAGES_EN = {
  "nav.projects": "Projects",
  "nav.credits": "Credits",
  "nav.signIn": "Sign in",
  "nav.signOut": "Sign out",
  "nav.balance": "{count} credits",
  "home.eyebrow": "AI builder",
  "home.signInToBuild": "Sign in to start building.",
  "engine.web": "Website",
  "engine.app": "App",
  "engine.game": "Game",
  "composer.placeholder.web": "Describe the website you want: who it is for, the pages and the feel…",
  "composer.placeholder.app": "Describe the app: what users do, the data it keeps and the screens…",
  "composer.placeholder.game": "Describe the game: the player, the goal, the enemies and the world…",
  "composer.look": "Look",
  "composer.look.2d-pixel": "2D Pixel",
  "composer.look.2d-painted": "2D Painted",
  "composer.look.2d-vector": "2D Vector",
  "composer.look.3d": "3D",
  "composer.gameNote": "Games are always generated with an English in-game interface.",
  "composer.build": "Build",
  "composer.building": "Starting…",
  "composer.cost": "Costs {count} credits",
  "composer.tooShort": "Describe your idea in a little more detail.",
  "projects.title": "Your projects",
  "projects.empty": "Nothing here yet. Describe your first idea above.",
  "status.building": "Building",
  "status.ready": "Ready",
  "status.published": "Published",
  "status.failed": "Failed",
  "status.draft": "Draft",
  "stage.queued": "Waiting in line",
  "stage.planning": "Planning",
  "stage.designing": "Designing",
  "stage.generating": "Writing the code",
  "stage.compiling": "Compiling",
  "stage.fixing": "Fixing issues",
  "stage.default": "Building",
  "project.back": "All projects",
  "project.preview": "Preview",
  "project.buildingTitle": "Your project is being built",
  "project.buildingBody": "This usually takes a few minutes. You can leave this page and come back.",
  "project.failed": "The build failed. Any credits charged were refunded.",
  "project.retry": "Try again",
  "project.noPreview": "No preview yet.",
  "project.changeTitle": "Request a change",
  "project.changePlaceholder": "What should change? For example: make the header darker and add a contact form.",
  "project.changeSend": "Send change",
  "project.changeSent": "Change requested. The preview updates when it is ready.",
  "project.publish": "Publish",
  "project.unpublish": "Unpublish",
  "project.publishedAt": "Live at",
  "project.copyLink": "Copy link",
  "project.copied": "Link copied",
  "project.fullscreen": "Open full screen",
  "credits.title": "Credits",
  "credits.balance": "Balance",
  "credits.buy": "Buy",
  "credits.amount": "{count} credits",
  "credits.popular": "Most popular",
  "credits.history": "Purchase history",
  "credits.noHistory": "No purchases yet.",
  "credits.paid": "Paid",
  "credits.pending": "Pending",
  "credits.expired": "Expired",
  "credits.failed": "Failed",
  "credits.notConfigured": "Payments are not available yet.",
  "credits.success": "Payment received. Your credits have been added.",
  "credits.cancelled": "Payment cancelled.",
  "credits.explain": "Credits pay for building and changing projects. A new build costs {count} credits.",
  "error.generic": "Something went wrong. Please try again.",
  "error.credits": "Not enough credits. Buy more to continue.",
  "error.signIn": "Please sign in to continue.",
  "error.engine": "This builder does not offer that project type.",
  "footer.powered": "Powered by Amplify",
  "footer.support": "Support",
} as const;

export type WlMessageKey = keyof typeof WL_MESSAGES_EN;
export const WL_MESSAGE_KEYS = Object.keys(WL_MESSAGES_EN) as WlMessageKey[];

const PLACEHOLDER = /\{[a-z]+\}/g;

/** Keeps only known keys whose placeholders match the English source; missing keys fall back to English. */
export function sanitizeWlMessages(input: unknown): Partial<Record<WlMessageKey, string>> {
  if (!input || typeof input !== "object") return {};
  const out: Partial<Record<WlMessageKey, string>> = {};
  for (const key of WL_MESSAGE_KEYS) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value !== "string") continue;
    const text = value.trim().slice(0, 400);
    if (!text) continue;
    const want = (WL_MESSAGES_EN[key].match(PLACEHOLDER) ?? []).sort().join();
    const got = (text.match(PLACEHOLDER) ?? []).sort().join();
    if (want !== got) continue;
    out[key] = text;
  }
  return out;
}

export function formatWlMessage(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(PLACEHOLDER, token => {
    const name = token.slice(1, -1);
    return name in vars ? String(vars[name]) : token;
  });
}
