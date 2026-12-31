/**
 * The builder's database on Cloudflare: SQLite inside a Durable Object, asked by the builder's own container.
 *
 * The builder opens a transaction, reads, decides and writes, over several requests. A Durable Object can only hold a
 * transaction open within one request, so this keeps the list of writes instead: every new statement runs on top of the
 * earlier writes and is then undone, and the commit carries all of them out at once. Other writers wait in line until
 * then, so each run finds the same data. Readers do not wait and see what has been committed, as in PostgreSQL.
 */
export type Value = string | number | null;
export type Statement = { sql: string; params: Value[] };
export type Result = { columns: string[]; rows: Value[][] };

/** One request. A transaction starts with step 0 under a new id and ends with a commit or a rollback. */
export type Call =
  | (Statement & { transaction?: string; step?: number })
  /** Statements that are carried out together or not at all. */
  | { batch: Statement[] }
  | { commit: string; steps: number }
  | { rollback: string }
  /** A new container has started: whatever the one before it left open is over. */
  | { takeOver: true };

/** The part of a Durable Object's SQLite that is used here. */
export interface Sqlite {
  run(sql: string, params: Value[]): Result;
  /** Carries out everything in `work`, or nothing when it throws. */
  atomically<T>(work: () => T): T;
}

/** Durable Objects accept this many parameters in one statement. */
export const MAX_PARAMS = 100;

const NOTHING: Result = { columns: [], rows: [] };

type Open = { id: string; writes: Statement[]; steps: number; usedAt: number; ended: Promise<void>; end: () => void };

export const isRead = (sql: string) => /^\s*(select|explain|pragma)\b/i.test(sql);

/** A statement with too many parameters gets all of them as one JSON list and looks each one up in it. */
export function withinLimits({ sql, params }: Statement): Statement {
  if (params.length <= MAX_PARAMS) return { sql, params };
  let next = 0;
  const packed = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\?/g, part => (part === "?" ? `(?1->>${next++})` : part));
  return { sql: packed, params: [JSON.stringify(params)] };
}

export class DatabaseServer {
  private open: Open | null = null;
  /** The latest transactions that were committed, newest first. */
  private committed: string[] = [];

  /**
   * A transaction that has been silent for `silentMs` when somebody else wants to write has lost its container and is
   * dropped. Nobody waits longer than `waitMs` for the others.
   */
  constructor(private sqlite: Sqlite, private limits = { silentMs: 15_000, waitMs: 30_000 }) {}

  async answer(call: Call): Promise<Result> {
    if ("takeOver" in call) return this.close();
    if ("rollback" in call) return this.open?.id === call.rollback ? this.close() : NOTHING;
    if ("commit" in call) return this.commit(call.commit, call.steps);
    if ("batch" in call) return this.whenFree(() => this.carryOut(call.batch));
    if (call.transaction !== undefined) return this.step(call.transaction, call.step ?? 0, call);
    return isRead(call.sql) ? this.run(call) : this.whenFree(() => this.run(call));
  }

  private async step(id: string, step: number, statement: Statement): Promise<Result> {
    if (step > 0) return this.perform(this.current(id, step), statement);
    // The same first step again: the answer to it was lost on the way.
    if (this.open?.id === id) this.close();
    return this.whenFree(() => this.perform((this.open = this.start(id)), statement));
  }

  private perform(transaction: Open, { sql, params }: Statement): Result {
    const statement = { sql, params };
    transaction.steps += 1;
    transaction.usedAt = Date.now();
    if (isRead(sql)) return transaction.writes.length ? this.onTopOf(transaction.writes, statement) : this.run(statement);
    const result = this.onTopOf(transaction.writes, statement);
    transaction.writes.push(statement);
    return result;
  }

  /** What the statement gives after these writes. Nothing of it stays. */
  private onTopOf(writes: Statement[], statement: Statement): Result {
    let result: Result | undefined;
    try {
      this.sqlite.atomically(() => {
        for (const write of writes) this.run(write);
        result = this.run(statement);
        throw new Error("Undo");
      });
    } catch (error) {
      if (!result) throw error;
    }
    return result!;
  }

  private commit(id: string, steps: number): Result {
    // The same commit again: the answer to it was lost on the way.
    if (this.committed.includes(id)) return NOTHING;
    const { writes } = this.current(id, steps);
    try {
      this.carryOut(writes);
      this.committed = [id, ...this.committed.slice(0, 99)];
    } finally {
      this.close();
    }
    return NOTHING;
  }

  private carryOut(statements: Statement[]): Result {
    if (statements.length) this.sqlite.atomically(() => { for (const statement of statements) this.run(statement); });
    return NOTHING;
  }

  private run(statement: Statement): Result {
    const { sql, params } = withinLimits(statement);
    return this.sqlite.run(sql, params);
  }

  private start(id: string): Open {
    let end = () => {};
    const ended = new Promise<void>(resolve => { end = resolve; });
    return { id, writes: [], steps: 0, usedAt: Date.now(), ended, end };
  }

  private current(id: string, steps: number): Open {
    if (this.open?.id !== id || this.open.steps !== steps) throw new Error("The transaction is no longer open");
    return this.open;
  }

  private close(): Result {
    this.open?.end();
    this.open = null;
    return NOTHING;
  }

  /** Does the work as soon as no transaction is open. Nothing can come between the last check and the work. */
  private async whenFree<T>(work: () => T): Promise<T> {
    const deadline = Date.now() + this.limits.waitMs;
    while (this.open) {
      const now = Date.now();
      const silentAt = this.open.usedAt + this.limits.silentMs;
      if (now >= silentAt) this.close();
      else if (now >= deadline) throw new Error("The database is busy");
      else await this.endOr(this.open, Math.min(silentAt, deadline) - now);
    }
    return work();
  }

  private async endOr(transaction: Open, ms: number): Promise<void> {
    let timer!: ReturnType<typeof setTimeout>;
    await Promise.race([transaction.ended, new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })]);
    clearTimeout(timer);
  }
}

/** The same over HTTP: a call as JSON, answered with its result or with the reason why it failed. */
export async function answerRequest(server: DatabaseServer, request: Request): Promise<Response> {
  try {
    return Response.json(await server.answer((await request.json()) as Call));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
