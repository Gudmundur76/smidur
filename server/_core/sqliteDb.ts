/**
 * The builder's own database on Cloudflare (shared/databaseServer.ts), used through the same Drizzle calls as PostgreSQL.
 * AMPLIFY_DATABASE_URL says where it is: an http address that only exists inside the container, or for tests and
 * experiments ":memory:" or the path of a file.
 */
import { randomUUID } from "node:crypto";
import type { SQLWrapper } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as schema from "../../drizzle/schema";
import { sqliteTables, type SqliteTable } from "../../drizzle/sqlite";
import { DatabaseServer, isRead, type Call, type Result, type Statement, type Value } from "../../shared/databaseServer";
import { updateTables } from "./updateTables";

export type Ask = (call: Call) => Promise<Result>;

/** Looks like an error from PostgreSQL, so that the callers can tell a duplicate from any other failure. */
export class DatabaseError extends Error {
  constructor(message: string, readonly code?: string, readonly constraint_name?: string) {
    super(message);
    this.name = "DatabaseError";
  }
}

let tables: SqliteTable[] | undefined;
/** The builder's tables, each one after those it refers to. */
export const allTables = () => (tables ??= sqliteTables(schema));

function toDatabaseError(message: string): DatabaseError {
  const duplicate = /UNIQUE constraint failed: (\w+)\.(\w+(?:, \w+\.\w+)*)/.exec(message);
  if (duplicate) {
    const [, table, rest] = duplicate;
    const columns = rest.split(", ").map(column => column.split(".").at(-1)).join();
    const index = allTables().find(({ name }) => name === table)?.indexes.find(({ unique, columns: on }) => unique && on.join() === columns);
    const name = index?.name ?? `${table}_pkey`;
    return new DatabaseError(`duplicate key value violates unique constraint "${name}"`, "23505", name);
  }
  if (message.includes("FOREIGN KEY constraint failed")) return new DatabaseError(message, "23503");
  if (message.includes("NOT NULL constraint failed")) return new DatabaseError(message, "23502");
  const check = /CHECK constraint failed: ([^:]+)/.exec(message);
  if (check) return new DatabaseError(message, "23514", check[1]);
  return new DatabaseError(message);
}

function toValue(param: unknown): Value {
  if (param === null || param === undefined) return null;
  if (typeof param === "string") return param;
  if (typeof param === "boolean") return param ? 1 : 0;
  const number = param instanceof Date ? param.getTime() : param;
  if (typeof number === "number" && Number.isFinite(number)) return number;
  throw new TypeError("A query was given a value that cannot be stored");
}

/** The database as the builder's code sees it. The types are PostgreSQL's; only calls that exist in both are used. */
function connect(run: (statement: Statement) => Promise<Result>): PostgresJsDatabase {
  const db = drizzle(async (sql, params, method) => {
    const { rows } = await run({ sql, params: params.map(toValue) });
    return { rows: method === "get" ? (rows[0] as any) : rows };
  }) as any;
  db.execute = async (query: SQLWrapper) => {
    const { sql, params } = db.dialect.sqlToQuery(query.getSQL());
    const { columns, rows } = await run({ sql, params: params.map(toValue) });
    return rows.map(row => Object.fromEntries(columns.map((column, index) => [column, row[index]])));
  };
  return db;
}

export function openSqlite(ask: Ask): PostgresJsDatabase {
  const db = connect(ask) as any;
  db.transaction = async (work: (tx: PostgresJsDatabase) => Promise<unknown>) => {
    const transaction = randomUUID();
    let steps = 0;
    let last: Promise<unknown> = Promise.resolve();
    // One statement at a time, in the order they were made, like on a PostgreSQL connection.
    const tx = connect(statement => {
      const answer = last.then(() => ask({ ...statement, transaction, step: steps++ }));
      last = answer.catch(() => undefined);
      return answer;
    }) as any;
    tx.transaction = () => Promise.reject(new Error("A transaction inside a transaction is not supported"));
    try {
      const result = await work(tx);
      await last;
      if (steps) await ask({ commit: transaction, steps });
      return result;
    } catch (error) {
      await last;
      if (steps) await ask({ rollback: transaction }).catch(() => undefined);
      throw error;
    }
  };
  return db;
}

/** Questions, the first step of a transaction and a commit give the same result when they are sent again. */
const canRepeat = (call: Call) => !("batch" in call) && (!("sql" in call) || (call.transaction === undefined ? isRead(call.sql) : call.step === 0));

/** Shows the Worker in cloudflare/src that the server is asking. The Worker makes the key and gives it to the server. */
export const serverHeaders = () => ({ Authorization: `Bearer ${process.env.AMPLIFY_DATABASE_KEY ?? ""}` });

/** Asks the Durable Object. The address is answered by the Worker in cloudflare/src and by nobody else. */
export function overHttp(address: string, pause = 200): Ask {
  const headers = { "Content-Type": "application/json", ...serverHeaders() };
  return async call => {
    const body = JSON.stringify(call);
    for (let attempt = 1; ; attempt++) {
      let failure: unknown;
      try {
        const response = await fetch(address, { method: "POST", headers, body, signal: AbortSignal.timeout(60_000) });
        if (response.ok) return (await response.json()) as Result;
        if (response.status === 400) throw toDatabaseError(((await response.json()) as { error: string }).error);
        failure = `status ${response.status}`;
        await response.body?.cancel();
      } catch (error) {
        if (error instanceof DatabaseError) throw error;
        failure = error;
      }
      if (attempt === 4 || !canRepeat(call)) throw new DatabaseError(`The database did not answer: ${failure instanceof Error ? failure.message : failure}`);
      await new Promise(resolve => setTimeout(resolve, pause * attempt));
    }
  };
}

/** SQLite in this process, with the same transactions and limits as on Cloudflare. */
export async function inThisProcess(path: string): Promise<Ask> {
  const { localSqlite } = await import("./localSqlite");
  const server = new DatabaseServer(localSqlite(path));
  // Sent as text, so that it can only do what also works over HTTP.
  return async call => {
    try {
      return JSON.parse(JSON.stringify(await server.answer(JSON.parse(JSON.stringify(call)))));
    } catch (error) {
      throw toDatabaseError(error instanceof Error ? error.message : String(error));
    }
  };
}

let connection: Promise<Ask> | undefined;

/** Opens the database once per process and brings its tables up to date. */
export function askDatabase(): Promise<Ask> {
  connection ??= (async () => {
    const address = process.env.AMPLIFY_DATABASE_URL!;
    const ask = /^https?:/.test(address) ? overHttp(address) : await inThisProcess(address);
    await ask({ takeOver: true });
    await updateTables(ask, allTables());
    return ask;
  })();
  // A failed start can be tried again.
  connection.catch(() => { connection = undefined; });
  return connection;
}
