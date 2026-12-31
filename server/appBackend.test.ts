import { beforeEach, describe, expect, it } from "vitest";
import { accessPolicy, canPerform, needsAppUsers, normalizeAccess } from "../shared/appAccess";
import { appSpecSchema, createGeneratedAppSpec, type AppSpec } from "../shared/appSpec";
import { appRateLimit, handleAppApi, hashPassword, parseListQuery, verifyPassword, type AppContext, type AppRecord, type AppStore, type AppUser } from "./appBackend";
import { visitorKey } from "./publicSubmit";

function memoryStore(): AppStore & { users: AppUser[]; records: (AppRecord & { projectId: number; entityId: string })[] } {
  const users: AppUser[] = [];
  const sessions = new Map<string, { appUserId: number; projectId: number; expiresAt: Date }>();
  const records: (AppRecord & { projectId: number; entityId: string })[] = [];
  let nextId = 1;
  return {
    users,
    records,
    async findUserByEmail(projectId, email) { return users.find(user => user.projectId === projectId && user.email === email); },
    async getUser(id) { return users.find(user => user.id === id); },
    async createUser(input) { const user: AppUser = { id: users.length + 1, role: "member", disabled: false, ...input }; users.push(user); return user; },
    async touchSignIn() {},
    async createSession(input) { sessions.set(input.tokenHash, input); },
    async findSession(hash) { return sessions.get(hash); },
    async deleteSession(hash) { sessions.delete(hash); },
    async listRecords(query) {
      let rows = records.filter(row => row.projectId === query.projectId && row.entityId === query.entityId);
      if (query.authorId !== undefined) rows = rows.filter(row => row.authorAppUserId === query.authorId);
      for (const [key, value] of Object.entries(query.where)) rows = rows.filter(row => String(row.data[key] ?? null) === String(value));
      if (query.sort) {
        const { field, dir, numeric } = query.sort;
        rows = [...rows].sort((a, b) => {
          const av = numeric ? Number(a.data[field]) : String(a.data[field] ?? "");
          const bv = numeric ? Number(b.data[field]) : String(b.data[field] ?? "");
          return (av < bv ? -1 : av > bv ? 1 : 0) * (dir === "asc" ? 1 : -1);
        });
      } else rows = [...rows].reverse();
      return { rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length };
    },
    async getRecord(projectId, entityId, id) { return records.find(row => row.id === id && row.projectId === projectId && row.entityId === entityId); },
    async insertRecord(input) {
      const row = { id: nextId++, projectId: input.projectId, entityId: input.entityId, data: input.data, authorAppUserId: input.authorAppUserId, createdAt: new Date(), updatedAt: new Date() };
      records.push(row);
      return row;
    },
    async updateRecord(projectId, id, data) {
      const row = records.find(item => item.id === id && item.projectId === projectId);
      if (!row) return undefined;
      row.data = data;
      return row;
    },
    async deleteRecord(projectId, id) {
      const index = records.findIndex(item => item.id === id && item.projectId === projectId);
      if (index < 0) return false;
      records.splice(index, 1);
      return true;
    },
  };
}

const entities = [
  { id: "booking", label: "Bókun", pluralLabel: "Bókanir", access: "member-owned", fields: [{ id: "title", label: "Heiti", type: "text", required: true }, { id: "guests", label: "Gestir", type: "number", required: false }] },
  { id: "order", label: "Pöntun", pluralLabel: "Pantanir", access: "submit-only", fields: [{ id: "name", label: "Nafn", type: "text", required: true }, { id: "email", label: "Netfang", type: "email", required: true }] },
  { id: "menu", label: "Réttur", pluralLabel: "Matseðill", access: "content", fields: [{ id: "dish", label: "Réttur", type: "text", required: true }, { id: "price", label: "Verð", type: "currency", required: false }] },
  { id: "post", label: "Póstur", pluralLabel: "Póstar", access: "members-shared", fields: [{ id: "text", label: "Texti", type: "textarea", required: true }] },
  { id: "score", label: "Stig", pluralLabel: "Stig", fields: [{ id: "player", label: "Leikmaður", type: "text", required: true }, { id: "email", label: "Netfang", type: "email", required: false }, { id: "points", label: "Stig", type: "number", required: false }] },
];
const spec: AppSpec = appSpecSchema.parse({ ...createGeneratedAppSpec("website", "Prófun"), entities: [...createGeneratedAppSpec("website", "Prófun").entities, ...entities] });
const app: AppContext = { projectId: 7, ownerOpenId: "owner-1", spec };

let store: ReturnType<typeof memoryStore>;
const call = (method: string, path: string, options: { body?: unknown; token?: string | null; query?: Record<string, unknown> } = {}) =>
  handleAppApi({ method, path, body: options.body ?? {}, token: options.token ?? null, query: options.query ?? {} }, app, store);
async function signUp(email: string) {
  const result = await call("POST", "/auth/signup", { body: { email, password: "lykilord-123", name: "Jón" } });
  expect(result.status).toBe(201);
  return result.body.token as string;
}

beforeEach(() => {
  store = memoryStore();
});

describe("Phase 69 — aðgangsreglur (hreint)", () => {
  it("presets have the documented semantics and legacy defaults to public", () => {
    expect(accessPolicy(undefined)).toEqual(accessPolicy("public"));
    expect(canPerform(accessPolicy("submit-only"), "create", null)).toBe(true);
    expect(canPerform(accessPolicy("submit-only"), "read", null)).toBe(false);
    expect(canPerform(accessPolicy("submit-only"), "read", { userId: 1, role: "member" })).toBe(false);
    expect(canPerform(accessPolicy("submit-only"), "read", { userId: 1, role: "staff" })).toBe(true);
    expect(canPerform(accessPolicy("content"), "create", { userId: 1, role: "member" })).toBe(false);
    expect(needsAppUsers([{ access: "content" }, { access: "submit-only" }])).toBe(false);
    expect(needsAppUsers([{ access: "member-owned" }])).toBe(true);
    expect(normalizeAccess("member-owned")).toBe("member-owned");
    expect(normalizeAccess("root")).toBeUndefined();
  });
  it("password hashing verifies and rejects", async () => {
    const hash = await hashPassword("leyndó-12345");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("leyndó-12345", hash)).toBe(true);
    expect(await verifyPassword("rangt", hash)).toBe(false);
  });
  it("list query parsing rejects unknown fields and clamps paging", () => {
    const fields = new Set(["title", "guests"]);
    expect(parseListQuery({ where: '{"hacker":1}' }, fields).ok).toBe(false);
    expect(parseListQuery({ sort: "-secret" }, fields).ok).toBe(false);
    const parsed = parseListQuery({ where: '{"title":"A"}', sort: "-guests", limit: "9999", offset: "-5" }, fields);
    expect(parsed.ok && parsed.value).toMatchObject({ where: { title: "A" }, sort: { field: "guests", dir: "desc" }, limit: 100, offset: 0 });
  });
});

describe("Phase 69 — innskráning notenda appsins", () => {
  it("signup → me → signout → me", async () => {
    const token = await signUp("Jon@Example.is");
    const me = await call("GET", "/auth/me", { token });
    expect(me.body.user).toMatchObject({ email: "jon@example.is", name: "Jón", role: "member" });
    expect(JSON.stringify(me.body)).not.toContain("passwordHash");
    await call("POST", "/auth/signout", { token });
    expect((await call("GET", "/auth/me", { token })).body.user).toBeNull();
  });
  it("rejects duplicates, weak passwords, wrong passwords and disabled accounts", async () => {
    await signUp("a@b.is");
    expect((await call("POST", "/auth/signup", { body: { email: "a@b.is", password: "lykilord-123" } })).status).toBe(409);
    expect((await call("POST", "/auth/signup", { body: { email: "c@b.is", password: "stutt" } })).status).toBe(400);
    expect((await call("POST", "/auth/signin", { body: { email: "a@b.is", password: "vitlaust-99" } })).status).toBe(401);
    expect((await call("POST", "/auth/signin", { body: { email: "enginn@b.is", password: "vitlaust-99" } })).status).toBe(401);
    expect((await call("POST", "/auth/signin", { body: { email: "a@b.is", password: "lykilord-123" } })).status).toBe(200);
    store.users[0].disabled = true;
    expect((await call("POST", "/auth/signin", { body: { email: "a@b.is", password: "lykilord-123" } })).status).toBe(403);
  });
  it("a made-up X-Forwarded-For does not reset the sign-in limit", () => {
    const attempt = (i: number) => appRateLimit("auth", visitorKey({ headers: { "x-forwarded-for": `198.51.100.${i}, 203.0.113.9` } }), "xff-app");
    expect(Array.from({ length: 50 }, (_, i) => attempt(i)).filter(Boolean)).toHaveLength(12);
  });
  it("a token from another project is ignored", async () => {
    const token = await signUp("x@y.is");
    const other = await handleAppApi({ method: "GET", path: "/auth/me", body: {}, query: {}, token }, { ...app, projectId: 8 }, store);
    expect(other.body.user).toBeNull();
  });
});

describe("Phase 69 — CRUD eftir aðgangsreglum", () => {
  it("member-owned: anonymous is refused, members see only their own, staff sees all", async () => {
    expect((await call("POST", "/data/booking", { body: { data: { title: "Gestur" } } })).status).toBe(401);
    const anna = await signUp("anna@a.is");
    const bjarni = await signUp("bjarni@a.is");
    const created = await call("POST", "/data/booking", { token: anna, body: { data: { title: "Afmæli", guests: 8 } } });
    expect(created.status).toBe(201);
    await call("POST", "/data/booking", { token: bjarni, body: { data: { title: "Fundur", guests: 3 } } });
    const annaList = await call("GET", "/data/booking", { token: anna });
    expect(annaList.body.total).toBe(1);
    expect((annaList.body.items as Array<{ data: { title: string }; mine: boolean }>)[0]).toMatchObject({ data: { title: "Afmæli" }, mine: true });
    const id = (created.body.item as { id: number }).id;
    expect((await call("GET", `/data/booking/${id}`, { token: bjarni })).status).toBe(404);
    expect((await call("PATCH", `/data/booking/${id}`, { token: bjarni, body: { data: { title: "Stolið" } } })).status).toBe(404);
    expect((await call("DELETE", `/data/booking/${id}`, { token: bjarni })).status).toBe(404);
    const patched = await call("PATCH", `/data/booking/${id}`, { token: anna, body: { data: { guests: 10 } } });
    expect(patched.body.item).toMatchObject({ data: { title: "Afmæli", guests: 10 } });
    store.users[1].role = "staff";
    expect((await call("GET", "/data/booking", { token: bjarni })).body.total).toBe(2);
    expect((await call("GET", "/data/booking", { token: bjarni, query: { mine: "1" } })).body.total).toBe(1);
    expect((await call("DELETE", `/data/booking/${id}`, { token: anna })).status).toBe(200);
  });
  it("submit-only: anyone submits, gets only an id back, nobody but staff reads", async () => {
    const sent = await call("POST", "/data/order", { body: { data: { name: "Sigga", email: "sigga@s.is" } } });
    expect(sent.status).toBe(201);
    expect(sent.body.item).toEqual({ id: expect.any(Number) });
    expect((await call("GET", "/data/order")).status).toBe(401);
    const member = await signUp("m@m.is");
    expect((await call("GET", "/data/order", { token: member })).status).toBe(403);
    store.users[0].role = "admin";
    expect((await call("GET", "/data/order", { token: member })).body.total).toBe(1);
  });
  it("content: public read, sorted numerically; only staff writes", async () => {
    const member = await signUp("m@m.is");
    expect((await call("POST", "/data/menu", { token: member, body: { data: { dish: "Fiskur" } } })).status).toBe(403);
    store.users[0].role = "staff";
    for (const [dish, price] of [["Súpa", 900], ["Lamb", 4500], ["Fiskur", 3200]] as const) {
      expect((await call("POST", "/data/menu", { token: member, body: { data: { dish, price } } })).status).toBe(201);
    }
    const list = await call("GET", "/data/menu", { query: { sort: "-price" } });
    expect((list.body.items as Array<{ data: { dish: string } }>).map(item => item.data.dish)).toEqual(["Lamb", "Fiskur", "Súpa"]);
  });
  it("members-shared: members read everyone's posts but edit only their own", async () => {
    const a = await signUp("a@a.is");
    const b = await signUp("b@b.is");
    const post = await call("POST", "/data/post", { token: a, body: { data: { text: "Halló" } } });
    expect((await call("GET", "/data/post")).status).toBe(401);
    expect((await call("GET", "/data/post", { token: b })).body.total).toBe(1);
    const id = (post.body.item as { id: number }).id;
    expect((await call("PATCH", `/data/post/${id}`, { token: b, body: { data: { text: "Hakk" } } })).status).toBe(404);
    expect((await call("PATCH", `/data/post/${id}`, { token: a, body: { data: { text: "Halló heimur" } } })).status).toBe(200);
  });
  it("legacy public entities hide email/phone from anonymous reads and refuse filtering on them", async () => {
    await call("POST", "/data/score", { body: { data: { player: "Óli", email: "oli@o.is", points: 42 } } });
    const list = await call("GET", "/data/score");
    const item = (list.body.items as Array<{ data: Record<string, unknown> }>)[0];
    expect(item.data).toEqual({ player: "Óli", points: 42 });
    expect((await call("GET", "/data/score", { query: { where: '{"email":"oli@o.is"}' } })).status).toBe(400);
  });
  it("refuses sorting by hidden email/phone, but staff may still sort by them", async () => {
    for (const [player, email] of [["Óli", "b@o.is"], ["Una", "a@o.is"]]) await call("POST", "/data/score", { body: { data: { player, email } } });
    const member = await signUp("m@m.is");
    for (const sort of ["email", "-email"]) {
      expect((await call("GET", "/data/score", { query: { sort } })).status).toBe(400);
      expect((await call("GET", "/data/score", { token: member, query: { sort } })).status).toBe(400);
    }
    expect((await call("GET", "/data/score", { query: { sort: "player" } })).status).toBe(200);
    store.users[0].role = "staff";
    const list = await call("GET", "/data/score", { token: member, query: { sort: "email" } });
    expect((list.body.items as Array<{ data: { player: string } }>).map(item => item.data.player)).toEqual(["Una", "Óli"]);
  });
  it("validates data against the spec and rejects unknown entities", async () => {
    const token = await signUp("v@v.is");
    expect((await call("POST", "/data/booking", { token, body: { data: { guests: 2 } } })).status).toBe(400);
    expect((await call("POST", "/data/booking", { token, body: { data: { title: "A", admin: true } } })).status).toBe(400);
    expect((await call("GET", "/data/users")).status).toBe(404);
    expect((await call("GET", "/data/booking/abc", { token })).status).toBe(400);
  });
});

describe("Phase 69 — brú, eldri spec og prompt", () => {
  it("host only forwards whitelisted auth/data paths", async () => {
    const { isAppApiCall } = await import("../shared/appAccess");
    expect(isAppApiCall("GET", "/auth/me")).toBe(true);
    expect(isAppApiCall("POST", "/data/booking")).toBe(true);
    expect(isAppApiCall("PATCH", "/data/booking/12")).toBe(true);
    expect(isAppApiCall("GET", `/data/booking?where=${encodeURIComponent('{"a":"b c"}')}&sort=-createdAt&mine=1`)).toBe(true);
    expect(isAppApiCall("GET", "/../trpc/admin")).toBe(false);
    expect(isAppApiCall("GET", "//evil.example/x")).toBe(false);
    expect(isAppApiCall("PUT", "/data/booking/1")).toBe(false);
    expect(isAppApiCall("GET", "/data/booking/0")).toBe(false);
    expect(isAppApiCall("GET", "/auth/me#x")).toBe(false);
  });
  it("legacy contact entities become submit-only; leaderboards stay public", async () => {
    const { effectiveAccess } = await import("../shared/appAccess");
    expect(effectiveAccess({ id: "inquiry" }, {})).toBe("submit-only");
    expect(effectiveAccess({ id: "lead" }, { pages: [{ sections: [{ type: "contact", entityId: "lead" }] }] })).toBe("submit-only");
    expect(effectiveAccess({ id: "score" }, { pages: [] })).toBe("public");
    expect(effectiveAccess({ id: "inquiry", access: "content" }, {})).toBe("content");
  });
  it("codegen prompt documents the SDK and demands sign-in UI only when needed", async () => {
    const { buildCreatePrompt, codegenSystemPrompt } = await import("./codegen/prompt");
    const { codegenContextFromSpec } = await import("./codegen/generate");
    const context = codegenContextFromSpec(spec);
    const base = { prompt: "Bókunarkerfi", suggestion: "Bókanir", name: "Prófun", theme: context.theme, assets: [] };
    const withUsers = buildCreatePrompt({ ...base, entities: context.entities });
    expect(withUsers).toContain('aðgangur "member-owned"');
    expect(withUsers).toContain("INNSKRÁNING ER NAUÐSYNLEG");
    const contactOnly = buildCreatePrompt({ ...base, entities: context.entities.filter(entity => entity.id === "inquiry") });
    expect(contactOnly).toContain('aðgangur "submit-only"');
    expect(contactOnly).not.toContain("INNSKRÁNING ER NAUÐSYNLEG");
    const system = codegenSystemPrompt(false);
    for (const token of ["useUser", "useList", "RequireUser", "auth.signIn", "data.create"]) expect(system).toContain(token);
  });
});
