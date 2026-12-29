import { sql as raw } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseServer, withinLimits, type Call, type Statement } from "../shared/databaseServer";
import { localSqlite } from "./_core/localSqlite";
import { allTables, DatabaseError, inThisProcess, openSqlite, overHttp } from "./_core/sqliteDb";
import { updateTables } from "./_core/updateTables";

const sql = (text: string, ...params: Statement["params"]): Statement => ({ sql: text, params });

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** A database with one account that has 100 credits. */
async function bank(limits?: { silentMs: number; waitMs: number }) {
  const server = new DatabaseServer(localSqlite(":memory:"), limits);
  await server.answer({ batch: [sql("CREATE TABLE account (name TEXT PRIMARY KEY, credits INTEGER NOT NULL CHECK (credits >= 0)) STRICT"), sql("INSERT INTO account VALUES ('anna', 100)")] });
  const credits = async (more: Partial<Extract<Call, Statement>> = {}) => (await server.answer({ ...sql("SELECT credits FROM account WHERE name = 'anna'"), ...more })).rows[0]?.[0];
  const spend = (amount: number, more: Partial<Extract<Call, Statement>> = {}) => server.answer({ ...sql("UPDATE account SET credits = credits - ? WHERE name = 'anna' RETURNING credits", amount), ...more });
  return { server, credits, spend };
}
/** "waiting" while the work has not finished, although everything else has had a chance to. */
const state = (work: Promise<unknown>) => Promise.race([work.then(() => "done", () => "failed"), sleep(5).then(() => "waiting")]);

describe("the database that the builder has on Cloudflare", () => {
  it("shows a transaction its own changes and nobody else until it is committed", async () => {
    const { server, credits, spend } = await bank();
    expect(await credits({ transaction: "a", step: 0 })).toBe(100);
    expect((await spend(30, { transaction: "a", step: 1 })).rows).toEqual([[70]]);
    expect((await spend(30, { transaction: "a", step: 2 })).rows).toEqual([[40]]);
    expect([await credits({ transaction: "a", step: 3 }), await credits()]).toEqual([40, 100]);
    await server.answer({ commit: "a", steps: 4 });
    expect(await credits()).toBe(40);
  });

  it("lets nobody else write in the meantime, and serves them in turn", async () => {
    const { server, credits, spend } = await bank();
    await spend(10, { transaction: "a", step: 0 });
    const [plain, other] = [spend(1), credits({ transaction: "b", step: 0 })];
    expect([await state(plain), await state(other)]).toEqual(["waiting", "waiting"]);
    await server.answer({ commit: "a", steps: 1 });
    expect((await plain).rows).toEqual([[89]]);
    expect(await other).toBe(89);
    const last = spend(1);
    expect(await state(last)).toBe("waiting");
    await server.answer({ rollback: "b" });
    expect((await last).rows).toEqual([[88]]);
  });

  it("goes on after a statement that fails, without what it did", async () => {
    const { server, credits, spend } = await bank();
    await spend(60, { transaction: "a", step: 0 });
    await expect(spend(60, { transaction: "a", step: 1 })).rejects.toThrow("CHECK constraint failed");
    expect(await credits({ transaction: "a", step: 2 })).toBe(40);
    await server.answer({ commit: "a", steps: 3 });
    expect(await credits()).toBe(40);
  });

  it("gives up on a transaction that has gone silent, but only when somebody is waiting", async () => {
    const { server, credits, spend } = await bank({ silentMs: 40, waitMs: 5000 });
    await spend(10, { transaction: "a", step: 0 });
    await sleep(80);
    expect((await spend(10, { transaction: "a", step: 1 })).rows).toEqual([[80]]);
    expect((await spend(1)).rows).toEqual([[99]]);
    await expect(spend(10, { transaction: "a", step: 2 })).rejects.toThrow("no longer open");
    await expect(server.answer({ commit: "a", steps: 2 })).rejects.toThrow("no longer open");
    expect(await credits()).toBe(99);
  });

  it("does not make anybody wait forever for a transaction that keeps going", async () => {
    const { server, credits, spend } = await bank({ silentMs: 5000, waitMs: 60 });
    await spend(10, { transaction: "a", step: 0 });
    await expect(spend(1)).rejects.toThrow("busy");
    await server.answer({ commit: "a", steps: 1 });
    expect(await credits()).toBe(90);
  });

  it("carries nothing out twice when an answer is lost on the way", async () => {
    const { server, credits, spend } = await bank();
    await spend(10, { transaction: "a", step: 0 });
    expect((await spend(10, { transaction: "a", step: 0 })).rows).toEqual([[90]]);
    await server.answer({ commit: "a", steps: 1 });
    await server.answer({ commit: "a", steps: 1 });
    expect(await credits()).toBe(90);
    // A step that is out of turn means that one was lost.
    await spend(10, { transaction: "b", step: 0 });
    await expect(spend(10, { transaction: "b", step: 2 })).rejects.toThrow("no longer open");
    await expect(server.answer({ commit: "b", steps: 5 })).rejects.toThrow("no longer open");
  });

  it("frees what an earlier container left open when a new one starts", async () => {
    const { server, credits, spend } = await bank();
    await spend(10, { transaction: "a", step: 0 });
    await server.answer({ takeOver: true });
    await spend(1);
    expect(await credits()).toBe(99);
  });

  it("fits any number of parameters into one statement", async () => {
    const few = sql("SELECT ?", 1);
    expect(withinLimits(few)).toEqual(few);
    const values = Array.from({ length: 101 }, (_, index) => index);
    const { sql: text, params } = withinLimits({ sql: `SELECT '?''?', "a?" FROM t WHERE x IN (${values.map(() => "?").join()})`, params: values });
    expect(text).toMatch(/^SELECT '\?''\?', "a\?" FROM t WHERE x IN \(\(\?1->>0\),\(\?1->>1\),.*\(\?1->>100\)\)$/);
    expect(params).toEqual([JSON.stringify(values)]);
    const { server } = await bank();
    const mixed = [null, 1.5, -7, "þ\"'\\\n", "", "12", ...Array<number>(100).fill(3)];
    const { rows: [row] } = await server.answer(sql(`SELECT ${mixed.slice(0, 6).map(() => "?, typeof(?)").join()}, ${mixed.slice(6).map(() => "?").join("+")}`, ...mixed.slice(0, 6).flatMap(value => [value, value]), ...mixed.slice(6)));
    expect(row).toEqual([null, "null", 1.5, "real", -7, "integer", "þ\"'\\\n", "text", "", "text", "12", "text", 300]);
  });
});

describe("the connection to it", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("shows the key that the Worker gave the server", async () => {
    const fetch = vi.fn(async (_address: string, _init: RequestInit) => Response.json({ columns: [], rows: [] }));
    vi.stubGlobal("fetch", fetch);
    vi.stubEnv("AMPLIFY_DATABASE_KEY", "lykill");
    await overHttp("http://database.internal")(sql("select 1"));
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer lykill" } });
  });

  it("asks again when there is no answer, but never repeats a write", async () => {
    let failures = 0;
    const asked: Call[] = [];
    vi.stubGlobal("fetch", async (_address: string, init: RequestInit) => {
      asked.push(JSON.parse(init.body as string));
      if (failures-- > 0) throw new Error("connection reset");
      return failures === -1 && "commit" in asked.at(-1)! ? new Response("oops", { status: 502 }) : Response.json({ columns: [], rows: [] });
    });
    const ask = overHttp("http://database.internal", 0);
    const tries = async (call: Call, times: number) => {
      failures = times; asked.length = 0;
      const result = await ask(call).then(() => "answered", error => error.constructor);
      return [result, asked.length];
    };
    expect(await tries(sql("select 1"), 2)).toEqual(["answered", 3]);
    expect(await tries(sql("select 1"), 9)).toEqual([DatabaseError, 4]);
    expect(await tries(sql("update t set x = 1"), 1)).toEqual([DatabaseError, 1]);
    expect(await tries({ batch: [] }, 1)).toEqual([DatabaseError, 1]);
    expect(await tries({ ...sql("update t set x = 1"), transaction: "a", step: 0 }, 1)).toEqual(["answered", 2]);
    expect(await tries({ ...sql("select 1"), transaction: "a", step: 1 }, 1)).toEqual([DatabaseError, 1]);
    expect(await tries({ commit: "a", steps: 2 }, 0)).toEqual(["answered", 2]);
  });

  it("passes on what the database refused, without trying again", async () => {
    const fetch = vi.fn(async () => Response.json({ error: "UNIQUE constraint failed: credits_ledger.ownerOpenId, credits_ledger.idempotencyKey: SQLITE_CONSTRAINT" }, { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(overHttp("http://database.internal", 0)(sql("select 1"))).rejects.toMatchObject({ code: "23505", constraint_name: "credits_owner_idempotency_unique" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("refuses values that would be stored as something else", async () => {
    const db = openSqlite(async () => ({ columns: [], rows: [] }));
    for (const value of [new Date(NaN), { a: 1 }]) await expect(Promise.resolve(db.execute(raw`select ${value}`))).rejects.toThrow("cannot be stored");
  });
});

describe("the tables in it", () => {
  it("only take what PostgreSQL would have taken", async () => {
    const ask = await inThisProcess(":memory:");
    await updateTables(ask, allTables());
    await ask(sql(`INSERT INTO "users" ("openId", "role", "createdAt", "updatedAt", "lastSignedIn") VALUES ('a', 'user', 1, 1, 1)`));
    const change = (column: string, value: string | number) => ask(sql(`UPDATE "users" SET "${column}" = ?`, value));
    await expect(change("email", "x".repeat(321))).rejects.toMatchObject({ code: "23514" });
    await expect(change("role", "king")).rejects.toMatchObject({ code: "23514" });
    await expect(change("tenantId", "ekki tala")).rejects.toThrow();
    await expect(change("tenantId", 1.5)).rejects.toThrow();
    await change("email", "þ".repeat(320));
    await change("tenantId", 7);
    const project = (listing: string) => ask(sql(`INSERT INTO "projects" ("ownerOpenId", "idempotencyKey", "name", "prompt", "locale", "market", "currentVersion", "listing", "status", "createdAt", "updatedAt") VALUES ('a', 'k', 'n', 'p', 'is', 'is', 1, ?, 'draft', 1, 1)`, listing));
    await expect(project("ekki json")).rejects.toMatchObject({ code: "23514" });
    await project("{}");
    await expect(ask(sql(`INSERT INTO "credits_ledger" ("ownerOpenId", "amount", "reason", "createdAt") VALUES ('b', 1, 'x', 1)`))).rejects.toMatchObject({ code: "23503" });
  });
});
