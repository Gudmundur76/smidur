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

// --- device (Phase 92) ---------------------------------------------------------------------------
// A stable, anonymous id per app and browser (save data / "my scores" without sign-in). The sandboxed
// frame has no storage, so inside Amplify the host keeps it (scoped to this app); exports use localStorage.
const DEVICE_ID = /^[a-f0-9]{24}$/;
let devicePromise: Promise<string> | null = null;
const devicePending = new Map<string, (value: unknown) => void>();
function randomDeviceId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
function localDeviceId() {
  const key = `amplify:device:${EXPORT_BASE ?? window.location.pathname}`;
  try {
    const stored = window.localStorage.getItem(key);
    if (stored && DEVICE_ID.test(stored)) return stored;
    const next = randomDeviceId();
    window.localStorage.setItem(key, next);
    return next;
  } catch {
    return randomDeviceId();
  }
}
export const device = {
  /** Anonymous per-app player id that survives reloads (not an account; never send it as a secret). */
  id(): Promise<string> {
    if (devicePromise) return devicePromise;
    devicePromise = new Promise(resolve => {
      if (EXPORT_BASE || window.parent === window) {
        resolve(localDeviceId());
        return;
      }
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const timer = window.setTimeout(() => {
        devicePending.delete(id);
        resolve(randomDeviceId());
      }, 3000);
      devicePending.set(id, value => {
        window.clearTimeout(timer);
        resolve(typeof value === "string" && DEVICE_ID.test(value) ? value : randomDeviceId());
      });
      window.parent.postMessage({ protocol: PROTOCOL, type: "amplify:device", id }, "*");
    });
    return devicePromise;
  },
};

// --- host messages -------------------------------------------------------------------------------

/** Called by the runtime's single message listener (vendor.tsx) for backend replies. Returns true if handled. */
export function handleBackendMessage(message: { type?: string; id?: unknown; status?: unknown; body?: unknown; user?: unknown; available?: unknown; deviceId?: unknown }) {
  if (message.type === "amplify:device-result" && typeof message.id === "string") {
    devicePending.get(message.id)?.(message.deviceId);
    devicePending.delete(message.id);
    return true;
  }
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

// --- payments (Phase 88) -------------------------------------------------------------------------
export type Product = { id: string; name: string; description: string; amount: number; currency: string; price: string };
export type Order = {
  id: number;
  product: string;
  productName: string;
  quantity: number;
  amount: number;
  currency: string;
  total: string;
  status: "pending" | "paid" | "expired" | "refunded";
  createdAt: string;
  paidAt: string | null;
};
export type PaymentReturn = { sessionId: string | null; cancelled: boolean };
let paymentReturn: PaymentReturn | null = null;
const paymentListeners = new Set<() => void>();
function setPaymentReturn(next: PaymentReturn | null) {
  paymentReturn = next;
  paymentListeners.forEach(listener => listener());
}
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;
if (EXPORT_BASE && typeof window !== "undefined") {
  // Exported sites: Stripe sends the buyer back to this page with the session id in the query.
  try {
    const url = new URL(window.location.href);
    const paid = url.searchParams.get("amplify_paid");
    const cancelled = url.searchParams.get("amplify_cancelled");
    if ((paid && SESSION_ID.test(paid)) || cancelled) {
      paymentReturn = { sessionId: paid && SESSION_ID.test(paid) ? paid : null, cancelled: Boolean(cancelled) && !paid };
      url.searchParams.delete("amplify_paid");
      url.searchParams.delete("amplify_cancelled");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  } catch {
    // ignore malformed URLs
  }
}
function isCheckoutUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "checkout.stripe.com";
  } catch {
    return false;
  }
}
export const payments = {
  /** Active products the app owner sells (managed in the Amplify dashboard). `enabled` is false until the owner connects Stripe. */
  async products() {
    return toResult(await call("GET", "/payments/products"), body => ({
      enabled: body.enabled === true,
      items: (Array.isArray(body.items) ? body.items : []) as Product[],
    }));
  },
  /** Opens Stripe Checkout for one product. The page navigates away on success; handle `ok: false` by showing `error`. */
  async checkout(product: string, quantity = 1) {
    const result = toResult(await call("POST", "/payments/checkout", { product, quantity }), body => ({ url: String(body.url ?? "") }));
    // Exported sites navigate themselves; inside Amplify the host page performs the navigation.
    if (result.ok && EXPORT_BASE && isCheckoutUrl(result.url)) window.location.assign(result.url);
    return result;
  },
  /** Status of one Checkout session (used after the buyer returns). */
  async order(sessionId: string) {
    return toResult(await call("GET", `/payments/order/${encodeURIComponent(sessionId)}`), body => ({ order: body.order as Order }));
  },
  /** The signed-in user's purchases in this app. */
  async myOrders() {
    return toResult(await call("GET", "/payments/orders"), body => ({ items: (Array.isArray(body.items) ? body.items : []) as Order[] }));
  },
  /** Set when the buyer just came back from Stripe Checkout (paid or cancelled). */
  returned(): PaymentReturn | null {
    return paymentReturn;
  },
  clearReturn() {
    setPaymentReturn(null);
  },
};
type PaymentReturnState = { state: "none" | "checking" | "paid" | "pending" | "cancelled" | "error"; order: Order | null; clear: () => void };
/** React hook: confirms a returning Checkout session once and reports `paid`, `pending`, `cancelled` or `error`. */
export function usePaymentReturn(): PaymentReturnState {
  const [current, setCurrent] = React.useState<PaymentReturn | null>(paymentReturn);
  const [state, setState] = React.useState<PaymentReturnState["state"]>("none");
  const [order, setOrder] = React.useState<Order | null>(null);
  React.useEffect(() => {
    const listener = () => setCurrent(paymentReturn);
    paymentListeners.add(listener);
    return () => {
      paymentListeners.delete(listener);
    };
  }, []);
  React.useEffect(() => {
    if (!current) {
      setState("none");
      setOrder(null);
      return;
    }
    if (current.cancelled || !current.sessionId) {
      setState("cancelled");
      return;
    }
    let alive = true;
    let tries = 0;
    setState("checking");
    const check = async () => {
      const result = await payments.order(current.sessionId as string);
      if (!alive) return;
      if (!result.ok) return setState("error");
      setOrder(result.order);
      if (result.order.status === "paid") return setState("paid");
      if (result.order.status === "pending" && tries++ < 5) {
        window.setTimeout(check, 2000);
        return;
      }
      setState(result.order.status === "pending" ? "pending" : "error");
    };
    void check();
    return () => {
      alive = false;
    };
  }, [current]);
  return { state, order, clear: () => setPaymentReturn(null) };
}
/** Host → frame: the buyer returned from Stripe (inside Amplify previews and share pages). */
export function handlePaymentMessage(message: { type?: string; sessionId?: unknown; cancelled?: unknown }) {
  if (message.type !== "amplify:payment-return") return false;
  const sessionId = typeof message.sessionId === "string" && SESSION_ID.test(message.sessionId) ? message.sessionId : null;
  setPaymentReturn({ sessionId, cancelled: message.cancelled === true && !sessionId });
  return true;
}
