import { pgTable as postgresTable } from "drizzle-orm/pg-core";
import { toSqlite } from "./sqlite";

/** True when the builder keeps its data in its own database on Cloudflare instead of in PostgreSQL. */
export const onSqlite = Boolean(process.env.AMPLIFY_DATABASE_URL);

/** Defines a table for the database in use. The types are always PostgreSQL's, and the values are the same in both. */
export const pgTable = (onSqlite ? (...definition: Parameters<typeof postgresTable>) => toSqlite(postgresTable(...definition)) : postgresTable) as typeof postgresTable;
