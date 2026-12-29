/**
 * Moves the builder's data from PostgreSQL into its own database on Cloudflare, once, before the server starts to answer.
 * Every row is read as the builder reads it, written as the builder writes it, and then read back and compared.
 */
import { asc, getTableColumns, getTableName, sql, type Column } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../drizzle/schema";
import { postgresTables, sqliteTables, toSqlite } from "../../drizzle/sqlite";
import type { Statement, Value } from "../../shared/databaseServer";
import { openSqlite, type Ask } from "./sqliteDb";

/** Rows are sent together until they reach this size. A large row goes alone. */
const CHUNK_BYTES = 500_000;
const CHUNK_ROWS = 100;

type Row = Record<string, unknown>;
const statement = (text: string, ...params: Value[]): Statement => ({ sql: text, params });

/** The address out of what was pasted. Neon also gives it inside a psql command, and with a setting that only psql knows. */
function addressIn(pasted: string): string {
  const address = new URL(/postgres(?:ql)?:\/\/[^\s'"]+/.exec(pasted)?.[0] ?? pasted);
  address.searchParams.delete("channel_binding");
  return address.href;
}

/** Copies one table and gives the number of rows. */
async function copyTable(from: PostgresJsDatabase, to: PostgresJsDatabase, table: PgTable, key: string[]): Promise<number> {
  const twin = toSqlite(table);
  const column = (source: PgTable, name: string) => Object.values(getTableColumns(source) as Record<string, Column>).find(column => column.name === name)!;
  // The same order in both, also for text when PostgreSQL sorts it by the rules of some language.
  const inOrder = key.map(name => (/^(text|varchar)/.test(column(table, name).getSQLType()) ? sql`${column(table, name)} collate "C"` : asc(column(table, name))));
  const stillInOrder = key.map(name => asc(column(twin, name)));
  let copied = 0;
  let chunk: Row[] = [];
  const flush = async () => {
    if (!chunk.length) return;
    await to.insert(twin).values(chunk as never);
    const stored = (await to.select().from(twin).orderBy(...stillInOrder).limit(chunk.length).offset(copied)) as Row[];
    for (const [index, row] of chunk.entries()) {
      if (JSON.stringify(stored[index]) !== JSON.stringify(row)) throw new Error(`Row ${copied + index + 1} in ${getTableName(table)} is not the same after the copy`);
    }
    copied += chunk.length;
    chunk = [];
  };
  let size = 0;
  // In pages, so that only a small part of a large table is in memory at a time.
  for (let offset = 0; ; offset += CHUNK_ROWS) {
    const page = (await from.select().from(table).orderBy(...inOrder).limit(CHUNK_ROWS).offset(offset)) as Row[];
    for (const row of page) {
      const bytes = JSON.stringify(row).length;
      if (size + bytes > CHUNK_BYTES) { await flush(); size = 0; }
      chunk.push(row);
      size += bytes;
    }
    if (chunk.length >= CHUNK_ROWS || page.length < CHUNK_ROWS) { await flush(); size = 0; }
    if (page.length < CHUNK_ROWS) return copied;
  }
}

/** New rows continue where PostgreSQL would have, also when the last rows had been deleted. */
async function continueNumbering(client: postgres.Sql, ask: Ask): Promise<void> {
  const counters = await client<Array<{ name: string; last: string }>>`
    select sequencename as name, last_value::text as last from pg_sequences where schemaname = 'public' and last_value is not null`;
  const batch: Statement[] = [];
  for (const { name } of sqliteTables(schema)) {
    const counter = counters.find(row => row.name === `${name}_id_seq`);
    if (!counter) continue;
    batch.push(statement("DELETE FROM sqlite_sequence WHERE name = ?", name), statement("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", name, Number(counter.last)));
  }
  await ask({ batch });
}

/** Copies the data unless that has been done, or somebody has started to use an empty database. */
export async function copyFromPostgres(ask: Ask, url: string): Promise<void> {
  // The Worker reads this table too (cloudflare/src/index.ts).
  await ask(statement(`CREATE TABLE IF NOT EXISTS "database_copy" ("startedAt" INTEGER NOT NULL, "finishedAt" INTEGER, "rows" INTEGER, "problem" TEXT) STRICT`));
  const [copy] = (await ask(statement(`SELECT "finishedAt" FROM "database_copy"`))).rows;
  if (copy?.[0]) return;
  const used = (await ask(statement(`SELECT 1 FROM "users" LIMIT 1`))).rows.length > 0;
  if (used && !copy) return console.warn("[Database] There are accounts here already, so nothing is copied from DATABASE_URL");
  // Whatever an interrupted copy left behind goes first.
  await ask({ batch: [
    ...sqliteTables(schema).toReversed().map(({ name }) => statement(`DELETE FROM "${name}"`)),
    statement(`DELETE FROM "database_copy"`),
    statement(`INSERT INTO "database_copy" ("startedAt") VALUES (?)`, Date.now()),
  ] });
  try {
    const rows = await copyAll(ask, url);
    await ask(statement(`UPDATE "database_copy" SET "finishedAt" = ?, "rows" = ?`, Date.now(), rows));
    console.log(`[Database] Copied everything: ${rows} rows`);
  } catch (error) {
    const reason = (error as { cause?: unknown }).cause ?? error;
    await ask(statement(`UPDATE "database_copy" SET "problem" = ?`, reason instanceof Error ? reason.message : String(reason)));
    throw error;
  }
}

async function copyAll(ask: Ask, url: string): Promise<number> {
  const tables = new Map(postgresTables(schema).map(table => [getTableName(table), table]));
  const to = openSqlite(ask);
  const client = postgres(addressIn(url), { max: 1, prepare: false, ssl: "require" });
  try {
    let rows = 0;
    // One moment in time for all tables, even if somebody is still using the old database.
    await drizzle(client).transaction(async from => {
      for (const { name, key } of sqliteTables(schema)) rows += await copyTable(from as unknown as PostgresJsDatabase, to, tables.get(name)!, key);
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    await continueNumbering(client, ask);
    return rows;
  } finally {
    await client.end({ timeout: 5 });
  }
}
