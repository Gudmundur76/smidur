import { DurableObject } from "cloudflare:workers";
import { answerRequest, DatabaseServer, type Value } from "../../shared/databaseServer";

/** The builder's database. Its tables are defined in drizzle/schema.ts and created by the server in the container. */
export class Database extends DurableObject {
  private server = new DatabaseServer({
    run: (sql, params) => {
      const cursor = this.ctx.storage.sql.exec(sql, ...params);
      return { columns: cursor.columnNames, rows: [...cursor.raw<Value[]>()] };
    },
    atomically: work => this.ctx.storage.transactionSync(work),
  });

  fetch(request: Request): Promise<Response> {
    return answerRequest(this.server, request);
  }

  /** How it went to move the data from PostgreSQL (server/_core/copyFromPostgres.ts). */
  copied(): { done: boolean; problem: string | null } {
    const { sql } = this.ctx.storage;
    if (!sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'database_copy'").toArray().length) return { done: false, problem: null };
    const [copy] = sql.exec<{ finishedAt: number | null; problem: string | null }>("SELECT finishedAt, problem FROM database_copy").toArray();
    return { done: Boolean(copy?.finishedAt), problem: copy?.problem ?? null };
  }
}
