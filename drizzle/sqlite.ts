/**
 * The same tables for SQLite, made from the PostgreSQL definitions in schema.ts so that there is only one list of them.
 *
 * SQLite has fewer column types, and by default it accepts any value in any column. The tables are therefore STRICT and
 * check what PostgreSQL would have checked itself: lengths, enum values, flags, dates and JSON.
 */
import { getTableColumns, getTableName, is, sql, SQL, type Column } from "drizzle-orm";
import { getTableConfig, PgTable, type PgColumn } from "drizzle-orm/pg-core";
import { integer, real, SQLiteSyncDialect, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** `definition` is the whole column as SQL. `fallback` is what rows that already exist get when it is added later. */
export type SqliteColumn = { name: string; notNull: boolean; definition: string; fallback: () => string | number | null };
export type SqliteIndex = { name: string; columns: string[]; unique: boolean; statement: string };
/** `after` lists the tables it refers to, and `key` the columns that identify a row. */
export type SqliteTable = { name: string; after: string[]; key: string[]; columns: SqliteColumn[]; constraints: string[]; indexes: SqliteIndex[] };

const dialect = new SQLiteSyncDialect();
const quoted = (name: string) => `"${name}"`;
const list = (columns: Array<{ name: string }>) => columns.map(column => quoted(column.name)).join(", ");
const originals = new WeakMap<object, PgTable>();

/** An expression from schema.ts as SQL text, without the table name in front of the columns. */
function expression(value: SQL, table: string): string {
  const { sql: text, params } = dialect.sqlToQuery(value);
  if (params.length) throw new Error(`An expression in ${table} has parameters`);
  return text.replaceAll(`${quoted(table)}.`, "").replace(/\bchar_length\(/g, "length(");
}

let latest = 0;
/** Now, but always later than the last time it gave, so that sorting by time keeps the order. PostgreSQL's clock is finer. */
const now = () => new Date((latest = Math.max(Date.now(), latest + 1)));

/** The value a column gets when none is given. The builder fills it in itself, so the database needs no defaults. */
function defaultOf(column: PgColumn): (() => unknown) | undefined {
  if (column.defaultFn) return column.defaultFn;
  if (column.default === undefined || column.default === null) return undefined;
  if (!is(column.default, SQL)) return () => column.default;
  const text = dialect.sqlToQuery(column.default).sql;
  if (text === "now()") return now;
  const json = /^'(.*)'::jsonb$/.exec(text);
  if (json) return () => JSON.parse(json[1]);
  throw new Error(`${getTableName(column.table)}.${column.name} has a default that SQLite does not know: ${text}`);
}

function sqliteColumn(column: PgColumn) {
  const { name, columnType } = column;
  switch (columnType) {
    case "PgSerial": return integer(name).primaryKey({ autoIncrement: true });
    case "PgInteger": return integer(name);
    case "PgBoolean": return integer(name, { mode: "boolean" });
    case "PgTimestamp": return integer(name, { mode: "timestamp_ms" });
    case "PgDoublePrecision": return real(name);
    case "PgJsonb": return text(name, { mode: "json" });
    case "PgVarchar": case "PgText": case "PgEnumColumn": case "PgDateString": return text(name);
    default: throw new Error(`${getTableName(column.table)}.${name} has a type that SQLite does not know: ${columnType}`);
  }
}

/** The SQLite version of a table, with the same keys, names, defaults and values in JavaScript. */
export function toSqlite<T extends PgTable>(table: T): T {
  const columns = Object.entries(getTableColumns(table) as Record<string, PgColumn>).map(([key, column]) => {
    let builder: any = sqliteColumn(column);
    if (column.primary && column.columnType !== "PgSerial") builder = builder.primaryKey();
    if (column.notNull) builder = builder.notNull();
    const fallback = defaultOf(column);
    if (fallback) builder = builder.$defaultFn(fallback);
    if (column.onUpdateFn) builder = builder.$onUpdateFn(column.onUpdateFn);
    return [key, builder];
  });
  const twin = sqliteTable(getTableName(table), Object.fromEntries(columns));
  originals.set(twin, table);
  return twin as unknown as T;
}

/** The type, and what PostgreSQL would have checked because of it. */
function typeAndRule(column: PgColumn): string {
  const name = quoted(column.name);
  const length = (column as PgColumn & { length?: number }).length;
  const check = (rule: string) => ` CHECK (${rule})`;
  switch (column.columnType) {
    case "PgSerial": return "INTEGER PRIMARY KEY AUTOINCREMENT";
    case "PgInteger": case "PgTimestamp": return "INTEGER";
    case "PgBoolean": return `INTEGER${check(`${name} IN (0, 1)`)}`;
    case "PgDoublePrecision": return "REAL";
    case "PgJsonb": return `TEXT${check(`json_valid(${name})`)}`;
    case "PgDateString": return `TEXT${check(`date(${name}) = ${name}`)}`;
    case "PgEnumColumn": return `TEXT${check(`${name} IN (${column.enumValues!.map(value => `'${value}'`).join(", ")})`)}`;
    case "PgVarchar": return `TEXT${length ? check(`length(${name}) <= ${length}`) : ""}`;
    default: return "TEXT";
  }
}

/** The PostgreSQL definitions behind the tables that a module exports, whichever database they were made for. */
export function postgresTables(exported: Record<string, unknown>): PgTable[] {
  return Object.values(exported)
    .map(value => (typeof value === "object" && value ? originals.get(value) ?? value : value))
    .filter((value): value is PgTable => is(value, PgTable));
}

/** Everything that has to be created for these tables, in an order where a table comes after the ones it refers to. */
export function sqliteTables(exported: Record<string, unknown>): SqliteTable[] {
  const found = postgresTables(exported).map(table => {
    const { name, columns, indexes, foreignKeys, checks, primaryKeys, uniqueConstraints } = getTableConfig(table);
    const references = foreignKeys.map(key => {
      const { columns: from, foreignColumns: to } = key.reference();
      return { from: from as Column[], to: to as Column[], table: getTableName(to[0].table), onDelete: key.onDelete };
    });
    const referenceOf = (column: PgColumn) => {
      const reference = references.find(({ from }) => from.length === 1 && from[0].name === column.name);
      return reference ? ` REFERENCES ${quoted(reference.table)} (${list(reference.to)})${reference.onDelete ? ` ON DELETE ${reference.onDelete.toUpperCase()}` : ""}` : "";
    };
    return {
      name,
      after: references.map(reference => reference.table).filter(other => other !== name),
      key: (primaryKeys[0]?.columns ?? columns.filter(column => column.primary)).map(column => column.name),
      columns: columns.map(column => ({
        name: column.name,
        notNull: column.notNull,
        definition: `${quoted(column.name)} ${typeAndRule(column)}${column.primary && column.columnType !== "PgSerial" ? " PRIMARY KEY" : ""}${column.notNull ? " NOT NULL" : ""}${referenceOf(column)}`,
        fallback: () => {
          const value = defaultOf(column)?.() ?? null;
          return value === null ? null : (sqliteColumn(column) as any).build(sqliteTable(name, {})).mapToDriverValue(value);
        },
      })),
      constraints: [
        ...primaryKeys.map(key => `PRIMARY KEY (${list(key.columns)})`),
        ...checks.map(check => `CONSTRAINT ${quoted(check.name)} CHECK (${expression(check.value, name)})`),
      ],
      indexes: [
        ...columns.filter(column => column.isUnique).map(column => ({ name: column.uniqueName!, unique: true, on: [column], where: "" })),
        ...uniqueConstraints.map(constraint => ({ name: constraint.name!, unique: true, on: constraint.columns, where: "" })),
        ...indexes.map(({ config }) => ({
          name: config.name!,
          unique: config.unique,
          on: config.columns as Array<{ name: string }>,
          where: config.where ? ` WHERE ${expression(config.where, name)}` : "",
        })),
      ].map(({ name: index, unique, on, where }) => ({
        name: index,
        unique,
        columns: on.map(column => column.name),
        statement: `CREATE ${unique ? "UNIQUE " : ""}INDEX ${quoted(index)} ON ${quoted(name)} (${list(on)})${where}`,
      })),
    };
  });
  const sorted: typeof found = [];
  while (sorted.length < found.length) {
    const ready = found.filter(table => !sorted.includes(table) && table.after.every(name => sorted.some(done => done.name === name)));
    if (!ready.length) throw new Error("Tables refer to each other in a circle");
    sorted.push(...ready);
  }
  return sorted;
}

export const createTable = (name: string, parts: string[]) => `CREATE TABLE ${quoted(name)} (${parts.join(", ")}) STRICT`;
