/**
 * Makes the tables in the builder's own database what drizzle/schema.ts says, all of them at once or not at all.
 *
 * SQLite can add a column to a table, but a Durable Object cannot change the ones that are there. A table that has
 * changed in any other way is therefore made again and its rows are moved over. The tables that refer to it go along,
 * because dropping a table also deletes the rows that refer to it. What has been removed from schema.ts is not deleted:
 * the table stays, and the column stays and may be empty from then on, so that an older version can be put back.
 */
import { createTable, type SqliteColumn, type SqliteTable } from "../../drizzle/sqlite";
import type { Statement, Value } from "../../shared/databaseServer";
import type { Ask } from "./sqliteDb";

type Found = { sql: string; columns: Array<{ name: string; type: string; notNull: boolean }> };

const literal = (value: Value) => (typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value));
/** Whether a table that was made here has this column or constraint, written exactly like this. */
const has = (sql: string, part: string) => [", ", ") STRICT", " DEFAULT "].some(end => sql.includes(part + end));
const addedTo = (found: Found, { columns }: SqliteTable) => columns.filter(({ name }) => !found.columns.some(column => column.name === name));
const removedFrom = (found: Found, { columns }: SqliteTable) => found.columns.filter(({ name }) => !columns.some(column => column.name === name));

/** True unless new columns are the only difference. */
function hasChanged(found: Found, table: SqliteTable): boolean {
  const added = addedTo(found, table);
  const kept = [...table.columns.filter(column => !added.includes(column)).map(column => column.definition), ...table.constraints];
  const constraints = found.sql.match(/, (CONSTRAINT "|PRIMARY KEY \()/g)?.length ?? 0;
  return !kept.every(part => has(found.sql, part)) || constraints !== table.constraints.length || removedFrom(found, table).some(column => column.notNull);
}

/** `wanted` in the order that sqliteTables gives: each table after those it refers to. */
export async function updateTables(ask: Ask, wanted: SqliteTable[]): Promise<void> {
  const read = async (sql: string, ...params: Value[]) => (await ask({ sql, params })).rows as any[][];
  const existing = await read("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid");
  const found = new Map<string, Found>();
  const find = async (name: string): Promise<Found | undefined> => {
    const sql = existing.find(([type, other]) => type === "table" && other === name)?.[3];
    if (!sql) return undefined;
    const columns = await read(`SELECT name, type, "notnull" FROM pragma_table_info(?)`, name);
    const table = { sql, columns: columns.map(([column, type, notNull]) => ({ name: column, type, notNull: Boolean(notNull) })) };
    found.set(name, table);
    return table;
  };
  const again: SqliteTable[] = [];
  for (const table of wanted) {
    const now = await find(table.name);
    if (now && (hasChanged(now, table) || again.some(({ name }) => table.after.includes(name)))) again.push(table);
  }
  // Tables that are no longer in schema.ts keep their rows too, but not what they refer to.
  const removed = again.length ? existing.filter(([type, name, , sql]) => type === "table" && !found.has(name) && sql.includes(" REFERENCES ")) : [];
  for (const [, name] of removed) {
    await find(name);
    again.push({ name, after: [], key: [], columns: [], constraints: [], indexes: [] });
  }
  const tables = [...wanted, ...again.filter(table => !wanted.includes(table))];

  const batch: Statement[] = [];
  const add = (sql: string) => batch.push({ sql, params: [] });
  const indexes = existing.filter(([type]) => type === "index");
  const isRight = (table: SqliteTable, statement: string) => !again.includes(table) && indexes.some(([, , , sql]) => sql === statement);
  for (const [, name, on, sql] of indexes) {
    const table = tables.find(table => table.name === on);
    if (table && !(isRight(table, sql) && table.indexes.some(({ statement }) => statement === sql))) add(`DROP INDEX "${name}"`);
  }
  for (const { name } of again) add(`ALTER TABLE "${name}" RENAME TO "old_${name}"`);
  for (const table of tables) {
    const { name } = table;
    const now = found.get(name);
    const parts = [...table.columns.map(column => column.definition), ...table.constraints];
    if (!now) add(createTable(name, parts));
    else if (!again.includes(table)) {
      for (const { definition, fallback } of addedTo(now, table)) {
        const value = fallback();
        add(`ALTER TABLE "${name}" ADD COLUMN ${definition}${value === null ? "" : ` DEFAULT ${literal(value)}`}`);
      }
    } else {
      const added = addedTo(now, table);
      const kept = removedFrom(now, table);
      const valueOf = (column: SqliteColumn) => {
        if (added.includes(column)) return literal(column.fallback());
        const fallback = column.notNull ? column.fallback() : null;
        return fallback === null ? `"${column.name}"` : `coalesce("${column.name}", ${literal(fallback)})`;
      };
      const list = (names: string[]) => names.map(column => `"${column}"`).join(", ");
      add(createTable(name, [...table.columns.map(column => column.definition), ...kept.map(column => `"${column.name}" ${column.type}`), ...table.constraints]));
      add(`INSERT INTO "${name}" (${list([...table.columns, ...kept].map(column => column.name))}) SELECT ${[...table.columns.map(valueOf), ...kept.map(column => `"${column.name}"`)].join(", ")} FROM "old_${name}"`);
      // New rows go on from the same number, also when the last rows had been deleted.
      add(`DELETE FROM sqlite_sequence WHERE name = '${name}'`);
      add(`INSERT INTO sqlite_sequence (name, seq) SELECT '${name}', seq FROM sqlite_sequence WHERE name = 'old_${name}'`);
    }
    // Before the next table: its rows can only refer to columns that have a unique index.
    for (const { statement } of table.indexes) if (!isRight(table, statement)) add(statement);
  }
  for (const { name } of again.toReversed()) add(`DROP TABLE "old_${name}"`);
  if (batch.length) await ask({ batch });
}
