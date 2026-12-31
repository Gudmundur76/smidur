/** The few things that PostgreSQL and SQLite write differently. All other SQL in the builder is the same text for both. */
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { onSqlite } from "../../drizzle/table";

/**
 * Holds back other transactions that take the same lock until this one ends. SQLite only lets one transaction in at a
 * time (shared/databaseServer.ts), so there is nobody to hold back.
 */
export async function lockUntilCommit(tx: { execute(query: SQL): PromiseLike<unknown> }, key: string): Promise<void> {
  if (!onSqlite) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

/** Locks the selected rows until the transaction ends, for the same reason. */
export function forUpdate<Query extends { for(strength: "update"): unknown }>(query: Query): Query {
  return onSqlite ? query : (query.for("update") as Query);
}

export function startsWith(text: SQLWrapper, prefix: string): SQL<boolean> {
  return sql`substr(${text}, 1, ${sql.raw(String([...prefix].length))}) = ${prefix}`;
}

/** SQLite's lower() leaves everything but A–Z alone. */
const CAPITALS = "ÁÐÉÍÓÚÝÞÆÖÄÅØÜ";
const lowerCase = (text: SQLWrapper) =>
  [...CAPITALS].reduce<SQL>((lower, capital) => sql`replace(${lower}, ${sql.raw(`'${capital}', '${capital.toLowerCase()}'`)})`, sql`lower(${text})`);

/** True when a JSON column contains this text anywhere, in upper or lower case. */
export function containsText(json: SQLWrapper, text: string): SQL<boolean> {
  if (onSqlite) return sql`instr(${lowerCase(json)}, ${text.toLowerCase()}) > 0`;
  return sql`${json}::text ILIKE ${`%${text.replace(/[%_\\]/g, "\\$&")}%`}`;
}

/** One value of a JSON object as text; null when it is missing or null. */
export function jsonText(json: SQLWrapper, key: string): SQL<string | null> {
  if (!onSqlite) return sql`${json}->>${key}`;
  const path = `$.${JSON.stringify(key)}`;
  return sql`(case json_type(${json}, ${path}) when 'text' then json_extract(${json}, ${path}) when 'null' then null else ${json} -> ${path} end)`;
}

/** The number that a text stands for; null when it is anything else. */
export function textAsNumber(text: SQL): SQL {
  if (!onSqlite) return sql`(case when ${text} ~ '^-?[0-9]+(\\.[0-9]+)?$' then (${text})::numeric end)`;
  const digits = sql`ltrim(${text}, '-')`;
  return sql`(case when ${digits} glob '[0-9]*' and ${digits} glob '*[0-9]' and ${digits} not glob '*[^0-9.]*' and ${digits} not glob '*.*.*' and ${text} not glob '--*' then cast(${text} as real) end)`;
}

/** True when the list at this place in a JSON column has an element with this id. */
export function jsonListHasId(json: SQLWrapper, [outer, inner]: [string, string], id: string): SQL<boolean> {
  if (onSqlite) return sql`exists (select 1 from json_each(${json}, ${`$.${outer}.${inner}`}) where value ->> 'id' = ${id})`;
  return sql`${json} -> ${sql.raw(`'${outer}' -> '${inner}'`)} @> ${JSON.stringify([{ id }])}::jsonb`;
}

/** The UTC calendar day of a time, e.g. "2026-12-29". */
export function utcDay(time: SQLWrapper): SQL<string> {
  if (onSqlite) return sql<string>`strftime('%Y-%m-%d', ${time} / 1000, 'unixepoch')`;
  return sql<string>`to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
}
