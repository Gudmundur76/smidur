/**
 * Phase 69 — the backend of generated apps: app-user auth + record CRUD with per-entity access rules.
 *
 * One REST surface, `/api/app/:app/...`, serves both the sandboxed preview/published frame (via the
 * Amplify host page, which holds the bearer token so generated code never sees it) and exported
 * sites on custom domains (direct fetch, token in that site's localStorage).
 *
 *   POST   /auth/signup   { email, password, name? }  → { token, user }
 *   POST   /auth/signin   { email, password }         → { token, user }
 *   POST   /auth/signout                              → { ok }
 *   GET    /auth/me                                   → { user | null }
 *   GET    /data/:entity?where={json}&sort=-field&limit=&offset=&search=&mine=1 → { items, total }
 *   GET    /data/:entity/:id                          → { item }
 *   POST   /data/:entity        { data }              → { item }
 *   PATCH  /data/:entity/:id    { data }              → { item }   (partial; merged then validated)
 *   DELETE /data/:entity/:id                          → { ok }
 *
 * `:app` is a published slug, or `p<projectId>` for the builder preview (requires an Amplify session
 * with access to the project). The request handler is pure over an `AppStore` so it is fully testable.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { accessPolicy, canPerform, canTouchRecord, effectiveAccess, hiddenFieldsForRead, seesAll, type AccessViewer, type AppUserRole } from "../shared/appAccess";
import { validateEntityRecord, type AppSpec } from "../shared/appSpec";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const MAX_PAGE = 100;
const ENTITY = /^[a-z][a-z0-9-]{1,48}$/;
const EMAIL = /^[^\s@]{1,100}@[^\s@]{1,100}\.[^\s@]{2,40}$/;

export type AppUser = { id: number; projectId: number; email: string; name: string | null; passwordHash: string; role: AppUserRole; disabled: boolean };
export type AppRecord = { id: number; data: Record<string, unknown>; authorAppUserId: number | null; createdAt: Date; updatedAt: Date };
export type RecordPrimitive = string | number | boolean | null;
export type ListQuery = {
  projectId: number;
  entityId: string;
  authorId?: number;
  where: Record<string, RecordPrimitive>;
  search?: string;
  sort: { field: string; dir: "asc" | "desc"; numeric?: boolean } | null;
  limit: number;
  offset: number;
};
export interface AppStore {
  findUserByEmail(projectId: number, email: string): Promise<AppUser | undefined>;
  getUser(id: number): Promise<AppUser | undefined>;
  createUser(input: { projectId: number; email: string; name: string | null; passwordHash: string }): Promise<AppUser>;
  touchSignIn(userId: number): Promise<void>;
  createSession(input: { tokenHash: string; appUserId: number; projectId: number; expiresAt: Date }): Promise<void>;
  findSession(tokenHash: string): Promise<{ appUserId: number; projectId: number; expiresAt: Date } | undefined>;
  deleteSession(tokenHash: string): Promise<void>;
  listRecords(query: ListQuery): Promise<{ rows: AppRecord[]; total: number }>;
  getRecord(projectId: number, entityId: string, id: number): Promise<AppRecord | undefined>;
  insertRecord(input: { projectId: number; ownerOpenId: string; entityId: string; data: Record<string, unknown>; authorAppUserId: number | null }): Promise<AppRecord>;
  updateRecord(projectId: number, id: number, data: Record<string, unknown>): Promise<AppRecord | undefined>;
  deleteRecord(projectId: number, id: number): Promise<boolean>;
}
export type AppContext = { projectId: number; ownerOpenId: string; spec: AppSpec };
export type AppApiRequest = { method: string; path: string; query: Record<string, unknown>; body: unknown; token: string | null };
export type AppApiResponse = { status: number; body: Record<string, unknown> };

// --- credentials ---------------------------------------------------------------------------------

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
function newToken() {
  return randomBytes(32).toString("base64url");
}
/** A fixed hash so unknown emails cost the same scrypt time as wrong passwords (no user enumeration by timing). */
let dummyHash: Promise<string> | null = null;

// --- helpers -------------------------------------------------------------------------------------

const ok = (body: Record<string, unknown>, status = 200): AppApiResponse => ({ status, body: { ok: true, ...body } });
const fail = (status: number, error: string): AppApiResponse => ({ status, body: { ok: false, error } });
function publicUser(user: AppUser) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}
function str(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function bodyObject(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
function presentRecord(record: AppRecord, hidden: Set<string>, declared: Set<string>, viewer: AccessViewer) {
  const data = Object.fromEntries(Object.entries(record.data ?? {}).filter(([key]) => declared.has(key) && !hidden.has(key)));
  return {
    id: record.id,
    data,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    mine: Boolean(viewer && record.authorAppUserId === viewer.userId),
  };
}

/** Parses list query params against the entity's declared fields (unknown fields are rejected). */
export function parseListQuery(query: Record<string, unknown>, fieldIds: Set<string>): { ok: true; value: Omit<ListQuery, "projectId" | "entityId" | "authorId"> & { mine: boolean } } | { ok: false; error: string } {
  const where: Record<string, RecordPrimitive> = {};
  const rawWhere = typeof query.where === "string" ? query.where : "";
  if (rawWhere) {
    if (rawWhere.length > 800) return { ok: false, error: "Sían er of löng." };
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawWhere);
    } catch {
      return { ok: false, error: "Sían er ekki gilt JSON." };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "Sían verður að vera hlutur." };
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>).slice(0, 10)) {
      if (!fieldIds.has(key)) return { ok: false, error: `Óþekktur reitur í síu: ${key}` };
      if (value !== null && !["string", "number", "boolean"].includes(typeof value)) return { ok: false, error: `Ógilt gildi í síu: ${key}` };
      where[key] = typeof value === "string" ? value.slice(0, 200) : (value as RecordPrimitive);
    }
  }
  let sort: ListQuery["sort"] = null;
  const rawSort = typeof query.sort === "string" ? query.sort.trim() : "";
  if (rawSort) {
    const dir = rawSort.startsWith("-") ? "desc" : "asc";
    const field = rawSort.replace(/^[-+]/, "");
    if (field !== "createdAt" && field !== "updatedAt" && !fieldIds.has(field)) return { ok: false, error: `Óþekktur reitur í röðun: ${field}` };
    sort = { field, dir };
  }
  const limitNumber = Number(query.limit ?? 50);
  const offsetNumber = Number(query.offset ?? 0);
  const limit = Number.isFinite(limitNumber) ? Math.min(MAX_PAGE, Math.max(1, Math.floor(limitNumber))) : 50;
  const offset = Number.isFinite(offsetNumber) ? Math.min(10_000, Math.max(0, Math.floor(offsetNumber))) : 0;
  const search = typeof query.search === "string" && query.search.trim() ? query.search.trim().slice(0, 120) : undefined;
  const mine = query.mine === "1" || query.mine === "true" || query.mine === true;
  return { ok: true, value: { where, sort, limit, offset, search, mine } };
}

export async function resolveViewer(app: AppContext, token: string | null, store: AppStore, now: number): Promise<{ viewer: AccessViewer; user: AppUser | null }> {
  if (!token || token.length > 200) return { viewer: null, user: null };
  const session = await store.findSession(hashToken(token));
  if (!session || session.projectId !== app.projectId || session.expiresAt.getTime() <= now) return { viewer: null, user: null };
  const user = await store.getUser(session.appUserId);
  if (!user || user.disabled || user.projectId !== app.projectId) return { viewer: null, user: null };
  return { viewer: { userId: user.id, role: user.role }, user };
}

async function startSession(app: AppContext, user: AppUser, store: AppStore, now: number) {
  const token = newToken();
  await store.createSession({ tokenHash: hashToken(token), appUserId: user.id, projectId: app.projectId, expiresAt: new Date(now + SESSION_TTL_MS) });
  await store.touchSignIn(user.id);
  return token;
}

// --- the handler ---------------------------------------------------------------------------------

export async function handleAppApi(request: AppApiRequest, app: AppContext, store: AppStore, now = Date.now()): Promise<AppApiResponse> {
  const method = request.method.toUpperCase();
  const segments = request.path.split("?")[0].split("/").filter(Boolean);
  const body = bodyObject(request.body);
  const { viewer, user } = await resolveViewer(app, request.token, store, now);

  if (segments[0] === "auth") {
    const action = segments[1];
    if (action === "me" && method === "GET") return ok({ user: user ? publicUser(user) : null });
    if (action === "signout" && method === "POST") {
      if (request.token) await store.deleteSession(hashToken(request.token));
      return ok({ user: null, signedOut: true });
    }
    if (action === "signup" && method === "POST") {
      const email = str(body.email, 200).toLowerCase();
      const password = typeof body.password === "string" ? body.password : "";
      const name = str(body.name, 120) || null;
      if (!EMAIL.test(email)) return fail(400, "Netfangið er ekki gilt.");
      if (password.length < 8) return fail(400, "Lykilorðið þarf að vera að minnsta kosti 8 stafir.");
      if (password.length > 200) return fail(400, "Lykilorðið er of langt.");
      if (await store.findUserByEmail(app.projectId, email)) return fail(409, "Notandi með þetta netfang er þegar til. Skráðu þig inn.");
      const created = await store.createUser({ projectId: app.projectId, email, name, passwordHash: await hashPassword(password) });
      return ok({ token: await startSession(app, created, store, now), user: publicUser(created) }, 201);
    }
    if (action === "signin" && method === "POST") {
      const email = str(body.email, 200).toLowerCase();
      const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
      const found = EMAIL.test(email) ? await store.findUserByEmail(app.projectId, email) : undefined;
      dummyHash ??= hashPassword("amplify-dummy-password");
      const valid = await verifyPassword(password, found?.passwordHash ?? (await dummyHash));
      if (!found || !valid) return fail(401, "Rangt netfang eða lykilorð.");
      if (found.disabled) return fail(403, "Þessi aðgangur hefur verið gerður óvirkur.");
      return ok({ token: await startSession(app, found, store, now), user: publicUser(found) });
    }
    return fail(404, "Óþekkt aðgerð.");
  }

  if (segments[0] !== "data" || !segments[1] || segments.length > 3) return fail(404, "Óþekkt slóð.");
  const entityId = segments[1];
  if (!ENTITY.test(entityId)) return fail(400, "Ógilt entity-auðkenni.");
  const entity = app.spec.entities.find(item => item.id === entityId);
  if (!entity) return fail(404, `Entity „${entityId}“ er ekki til í þessu appi.`);
  const access = effectiveAccess(entity, app.spec);
  const policy = accessPolicy(access);
  const declared = new Set(entity.fields.map(field => field.id));
  const hidden = hiddenFieldsForRead(access, entity.fields, viewer);
  const denied = (operation: string) => fail(viewer ? 403 : 401, viewer ? "Þú hefur ekki heimild til þessarar aðgerðar." : `Skráðu þig inn til að ${operation}.`);
  const recordId = segments[2] !== undefined ? Number(segments[2]) : null;
  if (recordId !== null && (!Number.isInteger(recordId) || recordId <= 0)) return fail(400, "Ógilt færsluauðkenni.");

  if (method === "GET" && recordId === null) {
    if (!canPerform(policy, "read", viewer)) return denied("skoða þessi gögn");
    const parsed = parseListQuery(request.query, declared);
    if (!parsed.ok) return fail(400, parsed.error);
    for (const field of hidden) if (field in parsed.value.where) return fail(400, `Ekki er hægt að sía eftir ${field}.`);
    // The order alone would reveal how the hidden values compare.
    if (parsed.value.sort && hidden.has(parsed.value.sort.field)) return fail(400, `Ekki er hægt að raða eftir ${parsed.value.sort.field}.`);
    const scopeToAuthor = !seesAll(policy, "read", viewer) || (parsed.value.mine && viewer);
    if (parsed.value.mine && !viewer) return denied("sjá þínar færslur");
    const result = await store.listRecords({
      projectId: app.projectId,
      entityId,
      authorId: scopeToAuthor && viewer ? viewer.userId : undefined,
      where: parsed.value.where,
      search: hidden.size ? undefined : parsed.value.search,
      sort: parsed.value.sort
        ? { ...parsed.value.sort, numeric: entity.fields.some(field => field.id === parsed.value.sort!.field && (field.type === "number" || field.type === "currency")) }
        : null,
      limit: parsed.value.limit,
      offset: parsed.value.offset,
    });
    return ok({ items: result.rows.map(row => presentRecord(row, hidden, declared, viewer)), total: result.total });
  }

  if (method === "POST" && recordId === null) {
    if (!canPerform(policy, "create", viewer)) return denied("búa til færslu");
    let data: Record<string, unknown>;
    try {
      data = validateEntityRecord(app.spec, entityId, body.data ?? {});
    } catch (error) {
      return fail(400, error instanceof Error ? error.message : "Gögnin eru ekki gild.");
    }
    const created = await store.insertRecord({ projectId: app.projectId, ownerOpenId: app.ownerOpenId, entityId, data, authorAppUserId: viewer?.userId ?? null });
    // Anonymous submitters of staff-read entities get only an acknowledgement, never the stored record.
    return ok({ item: canPerform(policy, "read", viewer) ? presentRecord(created, hidden, declared, viewer) : { id: created.id } }, 201);
  }

  if (recordId === null) return fail(405, "Aðgerð ekki leyfð.");
  const existing = await store.getRecord(app.projectId, entityId, recordId);
  const operation = method === "GET" ? "read" : method === "PATCH" ? "update" : method === "DELETE" ? "remove" : null;
  if (!operation) return fail(405, "Aðgerð ekki leyfð.");
  // Missing and forbidden records look the same to non-staff (no probing of other users' ids).
  if (!existing || !canTouchRecord(policy, operation, viewer, existing.authorAppUserId)) {
    return existing && !canPerform(policy, operation, viewer) ? denied("gera þetta") : fail(404, "Færslan fannst ekki.");
  }
  if (operation === "read") return ok({ item: presentRecord(existing, hidden, declared, viewer) });
  if (operation === "remove") {
    await store.deleteRecord(app.projectId, recordId);
    return ok({ deleted: recordId });
  }
  const patch = bodyObject(body.data);
  let merged: Record<string, unknown>;
  try {
    merged = validateEntityRecord(app.spec, entityId, { ...Object.fromEntries(Object.entries(existing.data).filter(([key]) => declared.has(key))), ...patch });
  } catch (error) {
    return fail(400, error instanceof Error ? error.message : "Gögnin eru ekki gild.");
  }
  const updated = await store.updateRecord(app.projectId, recordId, merged);
  if (!updated) return fail(404, "Færslan fannst ekki.");
  return ok({ item: presentRecord(updated, hidden, declared, viewer) });
}

// --- rate limits ---------------------------------------------------------------------------------

const WINDOW_MS = 10 * 60_000;
const LIMITS = { auth: 12, write: 80, read: 400 } as const;
const buckets = new Map<string, { start: number; count: number }>();
export function appRateLimit(kind: keyof typeof LIMITS, visitor: string, app: string, now = Date.now()) {
  if (buckets.size > 50_000) for (const [key, entry] of buckets) if (now - entry.start >= WINDOW_MS) buckets.delete(key);
  const key = `${kind}:${visitor}:${app}`;
  const entry = buckets.get(key);
  if (!entry || now - entry.start >= WINDOW_MS) {
    buckets.set(key, { start: now, count: 1 });
    return true;
  }
  if (entry.count >= LIMITS[kind]) return false;
  entry.count += 1;
  return true;
}
export function rateKind(method: string, path: string): keyof typeof LIMITS {
  if (/^\/?auth\/(signin|signup)/.test(path)) return "auth";
  return method.toUpperCase() === "GET" ? "read" : "write";
}
