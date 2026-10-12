/**
 * Phase 69 — `@amplify/sdk` backend: app-user auth + record CRUD for generated apps.
 *
 * Inside the sandboxed frame every call is a postMessage to the Amplify host, which attaches the
 * user's session token (the frame never sees it) and calls /api/app/:app/... . In exported sites the
 * SDK calls the same API directly on the Amplify origin and keeps the token in that site's storage.
 */
import * as React from "react";

const PROTOCOL = "amplify:v1";
const TIMEOUT_MS = 20_000;

export type AppUser = { id: number; email: string; name: string | null; role: "member" | "staff" | "admin" };
export type AppRecord<T = Record<string, unknown>> = { id: number; data: T; createdAt: string; updatedAt: string; mine: boolean };
export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
export type ListQuery = {
  /** Exact-match filters on declared fields, e.g. `{ status: "open" }`. */
  where?: Record<string, string | number | boolean | null>;
  /** Field id (ascending) or `-field` (descending); also `createdAt` / `-createdAt`. */
  sort?: string;
  limit?: number;
  offset?: number;
  /** Free-text search across the record. */
  search?: string;
  /** Only the signed-in user's own records. */
  mine?: boolean;
};

// --- transport -----------------------------------------------------------------------------------

type ApiReply = { status: number; body: Record<string, unknown> };
const pending = new Map<string, (reply: ApiReply) => void>();

function exportApiBase(): string | null {
  const submitUrl = (globalThis as { __AMPLIFY_EXPORT_SUBMIT_URL__?: unknown }).__AMPLIFY_EXPORT_SUBMIT_URL__;
  const slug = (globalThis as { __AMPLIFY_EXPORT_SLUG__?: unknown }).__AMPLIFY_EXPORT_SLUG__;
  if (typeof submitUrl !== "string" || typeof slug !== "string" || !/^[a-z0-9-]{3,80}$/.test(slug)) return null;
  try {
    const url = new URL(submitUrl);
    return url.protocol === "https:" ? `${url.origin}/api/app/${slug}` : null;
  } catch {
    return null;
  }
}
const EXPORT_BASE = exportApiBase();
const exportTokenKey = () => `amplify:app-token:${EXPORT_BASE ?? ""}`;
function exportToken() {
  try {
    return window.localStorage.getItem(exportTokenKey());
  } catch {
    return null;
  }
}
function setExportToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(exportTokenKey(), token);
    else window.localStorage.removeItem(exportTokenKey());
  } catch {
    // storage blocked: session lasts for this page view
  }
}

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<ApiReply> {
  if (EXPORT_BASE) {
    const headers: Record<string, string> = {};
    const token = exportToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      const response = await fetch(`${EXPORT_BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const json = (await response.json().catch(() => ({ ok: false, error: "Unexpected server response." }))) as Record<string, unknown>;
      if (typeof json.token === "string") setExportToken(json.token);
      if (json.signedOut === true) setExportToken(null);
      const { token: _secret, ...safe } = json;
      return { status: response.status, body: safe };
    } catch {
      return { status: 0, body: { ok: false, error: "Network error. Please try again." } };
    }
  }
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return new Promise(resolve => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      resolve({ status: 0, body: { ok: false, error: "Connection timed out. Please try again." } });
    }, TIMEOUT_MS);
    pending.set(id, reply => {
      window.clearTimeout(timer);
      resolve(reply);
    });
    window.parent.postMessage({ protocol: PROTOCOL, type: "amplify:api", id, method, path, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) }, "*");
  });
}

function toResult<T>(reply: ApiReply, pick: (body: Record<string, unknown>) => T): Result<T> {
  if (reply.body.ok === true && reply.status >= 200 && reply.status < 300) return { ok: true, ...pick(reply.body) };
  return { ok: false, status: reply.status, error: typeof reply.body.error === "string" ? reply.body.error : "Request failed." };
}

// --- auth ----------------------------------------------------------------------------------------

type UserState = { user: AppUser | null; loading: boolean; available: boolean };
let userState: UserState = { user: null, loading: true, available: true };
const userListeners = new Set<() => void>();
function setUserState(next: Partial<UserState>) {
  userState = { ...userState, ...next };
  userListeners.forEach(listener => listener());
}
function asUser(value: unknown): AppUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  if (typeof user.id !== "number" || typeof user.email !== "string") return null;
  const role = user.role === "staff" || user.role === "admin" ? user.role : "member";
  return { id: user.id, email: user.email, name: typeof user.name === "string" ? user.name : null, role };
}

if (EXPORT_BASE) {
  if (exportToken()) {
    void call("GET", "/auth/me").then(reply => {
      if (reply.status === 401) setExportToken(null);
      setUserState({ user: asUser(reply.body.user), loading: false });
    });
  } else setUserState({ loading: false });
} else if (window.parent === window) {
  setUserState({ loading: false, available: false });
} else {
  // Older hosts never announce the user; do not leave useUser/useList loading forever.
  window.setTimeout(() => {
    if (userState.loading) setUserState({ loading: false });
  }, 4000);
}

async function authCall(path: string, body?: unknown) {
  const reply = await call("POST", path, body);
  const result = toResult(reply, b => ({ user: asUser(b.user) }));
  if (result.ok) setUserState({ user: result.user, loading: false });
  return result;
}

export const auth = {
  /** Create an account and sign in. */
  signUp(input: { email: string; password: string; name?: string }) {
    return authCall("/auth/signup", input);
  },
  signIn(input: { email: string; password: string }) {
    return authCall("/auth/signin", input);
  },
  async signOut() {
    const result = await authCall("/auth/signout");
    setUserState({ user: null, loading: false });
    return result;
  },
  /** The signed-in user right now (or null). Prefer `useUser()` in components. */
  user(): AppUser | null {
    return userState.user;
  },
};

export function useUser(): UserState {
  return React.useSyncExternalStore(
    listener => {
      userListeners.add(listener);
      return () => userListeners.delete(listener);
    },
    () => userState,
  );
}

/** Renders children only for a signed-in user (optionally with a staff/admin role). */
export function RequireUser({ children, fallback = null, role }: { children: React.ReactNode; fallback?: React.ReactNode; role?: "staff" | "admin" }) {
  const { user, loading } = useUser();
  if (loading) return null;
  if (!user) return React.createElement(React.Fragment, null, fallback);
  if (role === "admin" && user.role !== "admin") return React.createElement(React.Fragment, null, fallback);
  if (role === "staff" && user.role === "member") return React.createElement(React.Fragment, null, fallback);
  return React.createElement(React.Fragment, null, children);
}

// --- data ----------------------------------------------------------------------------------------

const changeListeners = new Map<string, Set<() => void>>();
function emitChange(entityId: string) {
  changeListeners.get(entityId)?.forEach(listener => listener());
}
function queryString(query: ListQuery = {}) {
  const params: string[] = [];
  if (query.where && Object.keys(query.where).length) params.push(`where=${encodeURIComponent(JSON.stringify(query.where))}`);
  if (query.sort) params.push(`sort=${encodeURIComponent(query.sort)}`);
  if (query.limit !== undefined) params.push(`limit=${Math.floor(query.limit)}`);
  if (query.offset !== undefined) params.push(`offset=${Math.floor(query.offset)}`);
  if (query.search) params.push(`search=${encodeURIComponent(query.search)}`);
  if (query.mine) params.push("mine=1");
  return params.length ? `?${params.join("&")}` : "";
}
const entityPath = (entityId: string) => `/data/${String(entityId)}`;

export const data = {
  async list<T = Record<string, unknown>>(entityId: string, query?: ListQuery) {
    const reply = await call("GET", `${entityPath(entityId)}${queryString(query)}`);
    return toResult(reply, body => ({ items: (Array.isArray(body.items) ? body.items : []) as AppRecord<T>[], total: Number(body.total ?? 0) }));
  },
  async get<T = Record<string, unknown>>(entityId: string, id: number) {
    const reply = await call("GET", `${entityPath(entityId)}/${Math.floor(id)}`);
    return toResult(reply, body => ({ item: body.item as AppRecord<T> }));
  },
  async create<T = Record<string, unknown>>(entityId: string, values: Record<string, unknown>) {
    const reply = await call("POST", entityPath(entityId), { data: values });
    const result = toResult(reply, body => ({ item: body.item as AppRecord<T> }));
    if (result.ok) emitChange(entityId);
    return result;
  },
  async update<T = Record<string, unknown>>(entityId: string, id: number, patch: Record<string, unknown>) {
    const reply = await call("PATCH", `${entityPath(entityId)}/${Math.floor(id)}`, { data: patch });
    const result = toResult(reply, body => ({ item: body.item as AppRecord<T> }));
    if (result.ok) emitChange(entityId);
    return result;
  },
  async remove(entityId: string, id: number) {
    const reply = await call("DELETE", `${entityPath(entityId)}/${Math.floor(id)}`);
    const result = toResult(reply, () => ({}));
    if (result.ok) emitChange(entityId);
    return result;
  },
};

/** Live list: refetches when the query, the signed-in user, or the entity's data changes. */
export function useList<T = Record<string, unknown>>(entityId: string, query?: ListQuery) {
  const key = JSON.stringify(query ?? {});
  const { user, loading: userLoading } = useUser();
  const [state, setState] = React.useState<{ items: AppRecord<T>[]; total: number; loading: boolean; error: string | null }>({ items: [], total: 0, loading: true, error: null });
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    const set = changeListeners.get(entityId) ?? new Set();
    const listener = () => setTick(value => value + 1);
    set.add(listener);
    changeListeners.set(entityId, set);
    return () => {
      set.delete(listener);
    };
  }, [entityId]);
  React.useEffect(() => {
    if (userLoading) return;
    let cancelled = false;
    setState(previous => ({ ...previous, loading: true }));
    void data.list<T>(entityId, JSON.parse(key) as ListQuery).then(result => {
      if (cancelled) return;
      setState(result.ok ? { items: result.items, total: result.total, loading: false, error: null } : { items: [], total: 0, loading: false, error: result.error });
    });
    return () => {
      cancelled = true;
    };
  }, [entityId, key, tick, user?.id, userLoading]);
  return { ...state, reload: () => setTick(value => value + 1) };
}

// --- host messages -------------------------------------------------------------------------------

/** Called by the runtime's single message listener (vendor.tsx) for backend replies. Returns true if handled. */
export function handleBackendMessage(message: { type?: string; id?: unknown; status?: unknown; body?: unknown; user?: unknown; available?: unknown }) {
  if (message.type === "amplify:api-result" && typeof message.id === "string") {
    const body = message.body && typeof message.body === "object" ? (message.body as Record<string, unknown>) : { ok: false, error: "Empty response." };
    pending.get(message.id)?.({ status: typeof message.status === "number" ? message.status : 0, body });
    pending.delete(message.id);
    return true;
  }
  if (message.type === "amplify:user") {
    setUserState({ user: asUser(message.user), loading: false, available: message.available !== false });
    return true;
  }
  return false;
}
