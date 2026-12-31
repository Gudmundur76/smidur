/**
 * Moves the builder's data from PostgreSQL into its own database on Cloudflare, once, before the server starts to answer.
 * Every row is read as the builder reads it, written as the builder writes it, and then read back and compared.
 */
import { asc, getTableColumns, getTableName, sql, type Column } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../drizzle/schema";
import { postgresTables, sqliteTables, toSqlite } from "../../drizzle/sqlite";
import type { Statement, Value } from "../../shared/databaseServer";
import { openSqlite, serverHeaders, type Ask } from "./sqliteDb";

/** Rows are written together until they reach this size. A large row goes alone. */
const CHUNK_BYTES = 500_000;
const CHUNK_ROWS = 100;
/** How much is read at a time, more or less: some rows are over 1 MB and others are tiny. */
const PAGE_BYTES = 2_000_000;
const PAGE_ROWS = 500;

type Row = Record<string, unknown>;
/** Where the rows are read from. They come as the builder reads them from PostgreSQL. */
type Source = {
  page(table: PgTable, key: string[], limit: number, offset: number): Promise<Row[]>;
  /** The last number that was given in each table that numbers its rows. */
  counters(): Promise<Array<{ name: string; last: number | string }>>;
};
const statement = (text: string, ...params: Value[]): Statement => ({ sql: text, params });
const columnOf = (table: PgTable, name: string) => Object.values(getTableColumns(table) as Record<string, Column>).find(column => column.name === name)!;

/** The address out of what was pasted. Neon also gives it inside a psql command, and with a setting that only psql knows. */
function addressIn(pasted: string): string {
  const address = new URL(/postgres(?:ql)?:\/\/[^\s'"]+/.exec(pasted)?.[0] ?? pasted);
  address.searchParams.delete("channel_binding");
  return address.href;
}

/** Straight from PostgreSQL: one moment in time for all tables, even if somebody is still using the old database. */
async function fromPostgres<T>(address: string, work: (source: Source) => Promise<T>): Promise<T> {
  const client = postgres(address, { max: 1, prepare: false, ssl: "require" });
  try {
    return await drizzle(client).transaction(tx => work({
      page(table, key, limit, offset) {
        // Byte order, as in SQLite, also when this database sorts text by the rules of some language.
        const inOrder = key.map(name => (/^(text|varchar)/.test(columnOf(table, name).getSQLType()) ? sql`${columnOf(table, name)} collate "C"` : asc(columnOf(table, name))));
        return tx.select().from(table).orderBy(...inOrder).limit(limit).offset(offset) as unknown as Promise<Row[]>;
      },
      async counters() {
        return (await tx.execute(sql`select replace(sequencename, '_id_seq', '') as name, last_value as last from pg_sequences where schemaname = 'public' and last_value is not null`)) as unknown as Array<{ name: string; last: string }>;
      },
    }), { isolationLevel: "repeatable read", accessMode: "read only" });
  } finally {
    await client.end({ timeout: 5 });
  }
}

/** From a copy that nobody is using, through Neon's Data API. The Worker answers this address (cloudflare/src/oldDatabase.ts). */
function fromDataApi(address: string): Source {
  const get = async (path: string, query: Record<string, string | number>): Promise<Row[]> => {
    const response = await fetch(`${address}/${path}?${new URLSearchParams(Object.entries(query).map(([name, value]) => [name, String(value)]))}`, { headers: serverHeaders(), signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`The old database answered ${response.status} for ${path}: ${(await response.text()).slice(0, 200)}`);
    return (await response.json()) as Row[];
  };
  return {
    async page(table, key, limit, offset) {
      const columns = Object.entries(getTableColumns(table) as Record<string, Column>);
      const rows = await get(getTableName(table), { select: columns.map(([, column]) => column.name).join(), order: key.map(name => `${name}.asc`).join(), limit, offset });
      return rows.map(row => Object.fromEntries(columns.map(([name, column]) => [name, row[column.name] === null ? null : column.mapFromDriverValue(row[column.name])])));
    },
    counters: () => get("id_counters", { select: "name,last" }) as Promise<Array<{ name: string; last: number }>>,
  };
}

/** Copies one table and gives the number of rows. */
async function copyTable(from: Source, to: ReturnType<typeof openSqlite>, table: PgTable, key: string[]): Promise<number> {
  const twin = toSqlite(table);
  const inOrder = key.map(name => asc(columnOf(twin, name)));
  let copied = 0;
  let chunk: Row[] = [];
  let chunkBytes = 0;
  const flush = async () => {
    if (!chunk.length) return;
    await to.insert(twin).values(chunk as never);
    const stored = (await to.select().from(twin).orderBy(...inOrder).limit(chunk.length).offset(copied)) as Row[];
    for (const [index, row] of chunk.entries()) {
      if (JSON.stringify(stored[index]) !== JSON.stringify(row)) throw new Error(`Row ${copied + index + 1} in ${getTableName(table)} is not the same after the copy`);
    }
    copied += chunk.length;
    chunk = [];
    chunkBytes = 0;
  };
  for (let offset = 0, limit = 5; ; ) {
    const page = await from.page(table, key, limit, offset).catch(error => {
      if (limit === 1) throw error;
      return null;
    });
    // Neon refuses to send more than 10 MB at a time, so less is asked for.
    if (!page) { limit = Math.ceil(limit / 4); continue; }
    let pageBytes = 1;
    for (const row of page) {
      const bytes = JSON.stringify(row).length;
      if (chunkBytes + bytes > CHUNK_BYTES || chunk.length === CHUNK_ROWS) await flush();
      chunk.push(row);
      chunkBytes += bytes;
      pageBytes += bytes;
    }
    if (page.length < limit) break;
    offset += page.length;
    limit = Math.min(PAGE_ROWS, limit * 4, Math.max(1, Math.round((limit * PAGE_BYTES) / pageBytes)));
  }
  await flush();
  return copied;
}

async function copyAll(ask: Ask, from: Source): Promise<number> {
  const tables = new Map(postgresTables(schema).map(table => [getTableName(table), table]));
  let rows = 0;
  for (const { name, key } of sqliteTables(schema)) rows += await copyTable(from, openSqlite(ask), tables.get(name)!, key);
  // New rows go on from the same number, also when the last rows had been deleted.
  const counters = (await from.counters()).filter(({ name }) => tables.has(name));
  await ask({ batch: counters.flatMap(({ name, last }) => [
    statement("DELETE FROM sqlite_sequence WHERE name = ?", name),
    statement("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", name, Number(last)),
  ]) });
  return rows;
}

/**
 * Copies the data unless that has been done, or somebody has started to use an empty database. `address` is that of
 * PostgreSQL itself or of its Data API.
 */
export async function copyFromPostgres(ask: Ask, address: string): Promise<void> {
  // The Worker reads this table too (cloudflare/src/index.ts).
  await ask(statement(`CREATE TABLE IF NOT EXISTS "database_copy" ("startedAt" INTEGER NOT NULL, "finishedAt" INTEGER, "rows" INTEGER, "problem" TEXT) STRICT`));
  const [copy] = (await ask(statement(`SELECT "finishedAt" FROM "database_copy"`))).rows;
  if (copy?.[0]) return;
  const used = (await ask(statement(`SELECT 1 FROM "users" LIMIT 1`))).rows.length > 0;
  if (used && !copy) return console.warn("[Database] There are accounts here already, so nothing is copied from the old database");
  // Whatever an interrupted copy left behind goes first.
  await ask({ batch: [
    ...sqliteTables(schema).toReversed().map(({ name }) => statement(`DELETE FROM "${name}"`)),
    statement(`DELETE FROM "database_copy"`),
    statement(`INSERT INTO "database_copy" ("startedAt") VALUES (?)`, Date.now()),
  ] });
  try {
    const rows = /^https?:/.test(address) ? await copyAll(ask, fromDataApi(address)) : await fromPostgres(addressIn(address), from => copyAll(ask, from));
    await ask(statement(`UPDATE "database_copy" SET "finishedAt" = ?, "rows" = ?`, Date.now(), rows));
    console.log(`[Database] Copied everything: ${rows} rows`);
  } catch (error) {
    const reason = (error as { cause?: unknown }).cause ?? error;
    await ask(statement(`UPDATE "database_copy" SET "problem" = ?`, reason instanceof Error ? reason.message : String(reason)));
    throw error;
  }
}
