/**
 * Phase 69 — access rules for data in generated apps (pure; shared by server, prompts and tests).
 *
 * Every spec entity carries one preset. Actors:
 *  - "anyone": an anonymous visitor of the app
 *  - "member": a signed-in app user (any role)
 *  - "author": the signed-in app user who created the record
 *  - "staff":  a signed-in app user with role staff/admin (set by the project owner in Amplify)
 * The Amplify project owner always manages every record from the dashboard (not through these rules).
 */
export const ENTITY_ACCESS_PRESETS = ["public", "submit-only", "content", "member-owned", "members-shared"] as const;
export type EntityAccess = (typeof ENTITY_ACCESS_PRESETS)[number];
export type AccessActor = "anyone" | "member" | "author" | "staff" | "nobody";
export type AccessPolicy = { read: AccessActor; create: AccessActor; update: AccessActor; remove: AccessActor };
export type AppUserRole = "member" | "staff" | "admin";
export const APP_USER_ROLES: readonly AppUserRole[] = ["member", "staff", "admin"];

const POLICIES: Record<EntityAccess, AccessPolicy> = {
  // Legacy default (pre-Phase 69 specs, leaderboards): anyone reads and submits; PII fields are hidden on public reads.
  public: { read: "anyone", create: "anyone", update: "staff", remove: "staff" },
  // Contact/order/application forms: anyone submits, only staff (and the owner in Amplify) reads.
  "submit-only": { read: "staff", create: "anyone", update: "staff", remove: "staff" },
  // Owner-managed content (menu, products, team, articles): public read, staff writes.
  content: { read: "anyone", create: "staff", update: "staff", remove: "staff" },
  // Personal data (my bookings, my orders, my notes): each member sees only their own; staff sees all.
  "member-owned": { read: "author", create: "member", update: "author", remove: "author" },
  // Community data (forum posts, shared board): members read all, edit their own.
  "members-shared": { read: "member", create: "member", update: "author", remove: "author" },
};

export const ACCESS_DESCRIPTIONS: Record<EntityAccess, string> = {
  public: "allir lesa og senda inn (netföng/símanúmer falin í lestri)",
  "submit-only": "allir senda inn, aðeins starfsfólk les (samskiptaform, pantanir, umsóknir)",
  content: "allir lesa, aðeins starfsfólk skrifar (matseðill, vörur, greinar, teymi)",
  "member-owned": "innskráðir notendur búa til og sjá AÐEINS sínar færslur; starfsfólk sér allt (mínar bókanir, mínar pantanir)",
  "members-shared": "innskráðir notendur lesa allt og breyta sínu eigin (spjallþræðir, sameiginleg tafla)",
};

export function normalizeAccess(value: unknown): EntityAccess | undefined {
  return typeof value === "string" && (ENTITY_ACCESS_PRESETS as readonly string[]).includes(value) ? (value as EntityAccess) : undefined;
}

export function accessPolicy(access: EntityAccess | undefined): AccessPolicy {
  return POLICIES[access ?? "public"];
}

/** True when any entity requires signed-in app users (the app then needs sign-in/sign-up UI). */
export function needsAppUsers(entities: Array<{ access?: EntityAccess }>) {
  return entities.some(entity => {
    const policy = accessPolicy(entity.access);
    return [policy.read, policy.create, policy.update, policy.remove].some(actor => actor === "member" || actor === "author");
  });
}

export type AccessViewer = { userId: number; role: AppUserRole } | null;
export type AccessOperation = keyof AccessPolicy;

function isStaff(viewer: AccessViewer) {
  return Boolean(viewer && (viewer.role === "staff" || viewer.role === "admin"));
}

/**
 * Whether `viewer` may perform `operation` at all (record-independent). For "author" rules the
 * caller must additionally scope reads to `authorId = viewer.userId` unless `seesAll` is true.
 */
export function canPerform(policy: AccessPolicy, operation: AccessOperation, viewer: AccessViewer) {
  const actor = policy[operation];
  if (actor === "nobody") return false;
  if (actor === "anyone") return true;
  if (!viewer) return false;
  if (actor === "staff") return isStaff(viewer);
  return true; // member / author (author is narrowed per record)
}

/** Staff bypass the author scope; everyone else is limited to their own records under "author" rules. */
export function seesAll(policy: AccessPolicy, operation: AccessOperation, viewer: AccessViewer) {
  if (policy[operation] !== "author") return true;
  return isStaff(viewer);
}

/** Record-level check for update/remove/get. */
export function canTouchRecord(policy: AccessPolicy, operation: AccessOperation, viewer: AccessViewer, authorId: number | null) {
  if (!canPerform(policy, operation, viewer)) return false;
  if (policy[operation] !== "author") return true;
  if (isStaff(viewer)) return true;
  return Boolean(viewer && authorId !== null && authorId === viewer.userId);
}

/** Field ids hidden from anonymous reads of legacy "public" entities (contact details). */
export function hiddenFieldsForRead(access: EntityAccess | undefined, fields: Array<{ id: string; type: string }>, viewer: AccessViewer) {
  if ((access ?? "public") !== "public" || isStaff(viewer)) return new Set<string>();
  return new Set(fields.filter(field => field.type === "email" || field.type === "phone").map(field => field.id));
}

/**
 * The access preset that actually governs an entity. Explicit `access` wins. Legacy specs (pre-Phase
 * 69) keep public reads for leaderboard-style data, but contact-form entities — the ones referenced
 * by a contact section, or the stock "inquiry" entity — become submit-only so messages are private.
 */
export function effectiveAccess(
  entity: { id: string; access?: EntityAccess },
  spec: { pages?: Array<{ sections?: Array<{ type: string; entityId?: string }> }> },
): EntityAccess {
  if (entity.access) return entity.access;
  if (entity.id === "inquiry") return "submit-only";
  const contact = (spec.pages ?? []).some(page => (page.sections ?? []).some(section => section.type === "contact" && section.entityId === entity.id));
  return contact ? "submit-only" : "public";
}

/** Phase 69: the only paths/methods the host page forwards from a sandboxed app frame to /api/app/:app. */
export const APP_API_METHODS = ["GET", "POST", "PATCH", "DELETE"] as const;
const APP_API_PATH = /^\/(auth\/(signup|signin|signout|me)|data\/[a-z][a-z0-9-]{1,48}(\/[1-9][0-9]{0,11})?)(\?[A-Za-z0-9._~%&=+\-:,*'!()@$;/]{0,1200})?$/;
export function isAppApiCall(method: unknown, path: unknown): method is (typeof APP_API_METHODS)[number] {
  return typeof method === "string" && (APP_API_METHODS as readonly string[]).includes(method) && typeof path === "string" && APP_API_PATH.test(path);
}
