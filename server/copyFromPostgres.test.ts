import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assetProvenance, creditsLedger, projectDailyViews, projects, projectVersions, slugRedirects, users } from "../drizzle/schema";
import { postgresTables, toSqlite } from "../drizzle/sqlite";
import { onSqlite } from "../drizzle/table";
import { copyFromPostgres } from "./_core/copyFromPostgres";
import { allTables, inThisProcess, openSqlite, overHttp, type Ask } from "./_core/sqliteDb";
import { updateTables } from "./_core/updateTables";
import * as store from "./db";

const url = process.env.DATABASE_URL ?? "";

/** Needs PostgreSQL to copy from. The copy goes to a Durable Object (cloudflare/check) when there is one, otherwise to memory. */
describe.skipIf(!url || onSqlite)("moving the data out of PostgreSQL", { timeout: 120_000 }, () => {
  const openId = `zz-flutningur-${Date.now().toString(36)}`;
  const content = "const þ = \"æ'ö\\\\\"; // \u{1f680} ?\n".repeat(20_000);
  let projectId = 0;

  const empty = async () => {
    const objects = process.env.DATABASE_CHECK_URL;
    const ask = objects ? overHttp(`${objects}/${randomUUID()}`) : await inThisProcess(":memory:");
    await updateTables(ask, allTables());
    return ask;
  };
  const rows = <T extends PgTable>(ask: Ask, table: T) => openSqlite(ask).select().from(toSqlite(postgresTables({ table })[0]) as T as PgTable) as unknown as Promise<Array<T["$inferSelect"]>>;
  /** Neon's Data API is PostgREST, which has PostgreSQL write the answer as JSON in the same way. */
  const dataApi = "http://old-database.internal";
  const answerLikeDataApi = async (path: string, query: URLSearchParams) => {
    const db = (await store.getDb())!;
    const rows = path === "/id_counters"
      ? "select replace(sequencename, '_id_seq', '') as name, last_value as last from pg_sequences where schemaname = 'public' and last_value is not null"
      : `select ${query.get("select")!.replace(/\w+/g, '"$&"')} from "${path.slice(1)}" order by ${query.get("order")!.replace(/(\w+)\.asc/g, '"$1" asc')} limit ${query.get("limit")} offset ${query.get("offset")}`;
    const [{ body }] = (await db.execute(sql.raw(`select coalesce(json_agg(t), '[]')::text as body from (${rows}) t`))) as unknown as Array<{ body: string }>;
    if (body.length > 3_000_000) return Response.json({ code: "", message: "response is too large (max is 3000000 bytes)" }, { status: 400 });
    return new Response(body, { headers: { "Content-Type": "application/json" } });
  };
  const copyState = async (ask: Ask) => (await ask({ sql: "SELECT finishedAt IS NOT NULL, problem FROM database_copy", params: [] })).rows[0];

  beforeAll(async () => {
    const db = (await store.getDb())!;
    await store.upsertUser({ openId, name: "Þóra 'Ösp' \"Æ\"", email: null });
    const { project, buildId } = await store.createStartedProject({ ownerOpenId: openId, idempotencyKey: openId, prompt: "Leikur", name: "Leikur", credits: 10, progress: { steps: ["Þyrla", null, 1.5] } });
    projectId = project.id;
    for (let version = 2; version <= 5; version++) await db.insert(projectVersions).values({ projectId, ownerOpenId: openId, version, prompt: "?", suggestion: "", appType: "generic", spec: { version, "lykill-með": { tómt: [], ekkert: null } }, kind: "code", files: [{ path: "a.ts", content }], bundle: content, css: "" });
    await store.failProjectBuild(buildId!, "Villa");
    await db.insert(projectDailyViews).values([{ projectId, day: "2026-12-29", views: 3 }, { projectId, day: "2026-02-28", views: 1 }]);
    await db.insert(slugRedirects).values({ oldSlug: `gamalt-${projectId}`, projectId });
    await db.insert(assetProvenance).values({ projectId, kind: "image", prompt: "x", model: "m", costUsd: 0.1 + 0.2 });
    await db.execute(sql`update users set "lastSignedIn" = '2026-12-29 21:15:30.123456+00' where "openId" = ${openId}`);
    // The newest account is gone, but its number must not be used again.
    await store.upsertUser({ openId: `${openId}-farinn`, name: null });
    await db.delete(users).where(eq(users.openId, `${openId}-farinn`));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  afterAll(async () => {
    const db = (await store.getDb())!;
    await db.delete(users).where(eq(users.openId, openId));
    await db.delete(slugRedirects).where(eq(slugRedirects.projectId, projectId));
    await store.closeDb();
  });

  it.each([
    // As Neon gives it to somebody who wants to paste it.
    ["PostgreSQL", `psql '${url}${url.includes("?") ? "&" : "?"}sslmode=require&channel_binding=require'\n`],
    ["Neon's Data API", dataApi],
  ])("gives the same rows from %s, and new ones get the numbers that would have come next", async (_name, address) => {
    const db = (await store.getDb())!;
    const ask = await empty();
    vi.stubEnv("AMPLIFY_DATABASE_KEY", "lykill");
    const realFetch = fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const { origin, pathname, searchParams } = new URL(input);
      if (origin !== dataApi) return realFetch(input, init);
      return new Headers(init?.headers).get("Authorization") === "Bearer lykill" ? answerLikeDataApi(pathname, searchParams) : new Response("Forbidden", { status: 403 });
    });
    await copyFromPostgres(ask, address);
    expect(await copyState(ask)).toEqual([1, null]);
    const user = (await rows(ask, users)).find(row => row.openId === openId)!;
    expect(user).toEqual((await db.select().from(users).where(eq(users.openId, openId)))[0]);
    expect([user.lastSignedIn.toISOString(), user.name]).toEqual(["2026-12-29T21:15:30.123Z", "Þóra 'Ösp' \"Æ\""]);
    const versions = (await rows(ask, projectVersions)).filter(row => row.projectId === projectId);
    expect(versions).toEqual(await db.select().from(projectVersions).where(eq(projectVersions.projectId, projectId)).orderBy(projectVersions.id));
    expect(versions.map(row => row.files?.[0].content === content)).toEqual([false, true, true, true, true]);
    expect((await rows(ask, creditsLedger)).filter(row => row.ownerOpenId === openId).reduce((sum, row) => sum + row.amount, 0)).toBe(72);
    expect((await rows(ask, projectDailyViews)).filter(row => row.projectId === projectId).map(row => [row.day, row.views])).toEqual([["2026-02-28", 1], ["2026-12-29", 3]]);
    expect((await rows(ask, assetProvenance)).find(row => row.projectId === projectId)?.costUsd).toBe(0.1 + 0.2);
    const [redirect] = await db.select().from(slugRedirects).where(eq(slugRedirects.projectId, projectId));
    expect((await rows(ask, slugRedirects)).find(row => row.projectId === projectId)).toEqual(redirect);
    const [{ last }] = (await db.execute(sql`select last_value::int as last from users_id_seq`)) as unknown as Array<{ last: number }>;
    const { rows: [[id]] } = await ask({ sql: `INSERT INTO users ("openId", "role", "createdAt", "updatedAt", "lastSignedIn") VALUES ('ny', 'user', 1, 1, 1) RETURNING id`, params: [] });
    expect(id as number).toBeGreaterThan(user.id + 1);
    expect(id as number).toBeLessThanOrEqual(last + 1);
  });

  it("happens once, and starts over when it was interrupted", async () => {
    const ask = await empty();
    const wrong = new URL(url);
    wrong.pathname = "/engin-slik";
    await expect(copyFromPostgres(ask, "ekki slóð")).rejects.toThrow();
    expect(await copyState(ask)).toEqual([0, "Invalid URL"]);
    await expect(copyFromPostgres(ask, wrong.href)).rejects.toThrow();
    expect(await copyState(ask)).toEqual([0, expect.stringContaining("engin-slik")]);
    // Half of the data had arrived when it stopped.
    await ask({ sql: `INSERT INTO users ("openId", "role", "createdAt", "updatedAt", "lastSignedIn") VALUES ('leifar', 'user', 1, 1, 1)`, params: [] });
    await copyFromPostgres(ask, url);
    expect(await copyState(ask)).toEqual([1, null]);
    const copied = await rows(ask, users);
    expect([copied.some(row => row.openId === openId), copied.some(row => row.openId === "leifar")]).toEqual([true, false]);
    await ask({ sql: "DELETE FROM users WHERE openId = ?", params: [openId] });
    await copyFromPostgres(ask, url);
    expect((await rows(ask, users)).some(row => row.openId === openId)).toBe(false);
  });

  it("leaves a database alone that somebody has started to use", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ask = await empty();
    await ask({ sql: `INSERT INTO users ("openId", "role", "createdAt", "updatedAt", "lastSignedIn") VALUES ('fyrstur', 'user', 1, 1, 1)`, params: [] });
    await copyFromPostgres(ask, url);
    expect((await rows(ask, users)).map(row => row.openId)).toEqual(["fyrstur"]);
    expect((await rows(ask, projects)).length).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
