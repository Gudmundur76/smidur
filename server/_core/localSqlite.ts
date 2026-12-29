import { DatabaseSync } from "node:sqlite";
import { MAX_PARAMS, type Sqlite, type Value } from "../../shared/databaseServer";

/** SQLite in this process, for tests and experiments. On Cloudflare a Durable Object does this (cloudflare/src/index.ts). */
export function localSqlite(path: string): Sqlite {
  const db = new DatabaseSync(path);
  return {
    run(sql, params) {
      if (params.length > MAX_PARAMS) throw new Error("too many SQL variables");
      const statement = db.prepare(sql);
      statement.setReturnArrays(true);
      const columns = statement.columns().map(column => column.name);
      return { columns, rows: statement.all(...params) as unknown as Value[][] };
    },
    atomically(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
