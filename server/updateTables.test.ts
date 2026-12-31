import { sql as raw } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sqliteTables } from "../drizzle/sqlite";
import type { Call, Value } from "../shared/databaseServer";
import { allTables, inThisProcess, overHttp, type Ask } from "./_core/sqliteDb";
import { updateTables } from "./_core/updateTables";

const sql = (text: string, ...params: Value[]) => ({ sql: text, params });

/** An app as it was first. */
function first() {
  const people = pgTable("people", { id: serial("id").primaryKey(), name: varchar("name", { length: 5 }).notNull(), code: text("code").notNull().unique("people_code"), role: pgEnum("role", ["guest", "member"])("role").notNull() }, table => ({
    byName: index("people_by_name").on(table.name),
  }));
  const pets = pgTable("pets", { id: serial("id").primaryKey(), owner: text("owner").notNull().references(() => people.code, { onDelete: "cascade" }), note: text("note").notNull(), weight: integer("weight").notNull() }, table => ({
    light: check("pets_light", raw`${table.weight} < 100`),
    byNote: uniqueIndex("pets_by_note").on(table.note),
  }));
  const visits = pgTable("visits", { pet: integer("pet").references(() => pets.id, { onDelete: "cascade" }), day: text("day") }, table => ({ pk: primaryKey({ columns: [table.pet, table.day] }) }));
  const other = pgTable("other", { id: serial("id").primaryKey() });
  return sqliteTables({ people, pets, visits, other });
}

/** The same app after all kinds of changes: a longer name, a new role, one column that may be empty, one gone, and more. */
function second() {
  const people = pgTable("people", { id: serial("id").primaryKey(), name: varchar("name", { length: 20 }).notNull(), code: text("code").notNull().unique("people_code"), role: pgEnum("role", ["guest", "member", "boss"])("role").notNull(), email: text("email") }, table => ({
    byName: index("people_by_name").on(table.name, table.role),
  }));
  const pets = pgTable("pets", { id: serial("id").primaryKey(), owner: text("owner").notNull().references(() => people.code, { onDelete: "cascade" }), note: text("note"), tame: boolean("tame").default(true).notNull() });
  const visits = pgTable("visits", { pet: integer("pet").references(() => pets.id, { onDelete: "cascade" }), day: text("day") }, table => ({ pk: primaryKey({ columns: [table.pet, table.day] }) }));
  const other = pgTable("other", { id: serial("id").primaryKey(), kind: varchar("kind", { length: 9 }).default("it's").notNull(), data: jsonb("data").default({}).notNull(), at: timestamp("at", { withTimezone: true }).defaultNow().notNull(), pet: integer("pet").references(() => pets.id) });
  const extra = pgTable("extra", { id: serial("id").primaryKey() });
  return sqliteTables({ people, pets, visits, other, extra });
}

/** In memory, or in a Durable Object (cloudflare/check) when there is one. */
const empty = async (): Promise<Ask> => (process.env.DATABASE_CHECK_URL ? overHttp(`${process.env.DATABASE_CHECK_URL}/${randomUUID()}`) : inThisProcess(":memory:"));
const rows = async (ask: Ask, text: string) => (await ask(sql(text))).rows;
const changes = async (ask: Ask, tables: ReturnType<typeof first>) => {
  const asked: Call[] = [];
  await updateTables(call => { asked.push(call); return ask(call); }, tables);
  return asked.flatMap(call => ("batch" in call ? call.batch.map(statement => statement.sql) : []));
};

async function filled(): Promise<Ask> {
  const ask = await empty();
  await updateTables(ask, first());
  await ask({ batch: [
    sql("INSERT INTO people (name, code, role) VALUES ('Anna', 'a', 'member'), ('Jón', 'j', 'guest'), ('Farin', 'f', 'guest')"),
    sql("DELETE FROM people WHERE name = 'Farin'"),
    sql("INSERT INTO pets (owner, note, weight) VALUES ('a', 'Snati', 30), ('a', 'Brandur', 4), ('j', 'Skjalda', 99)"),
    sql("INSERT INTO visits (pet, day) VALUES (1, 'mán'), (1, 'þri'), (3, 'mán')"),
    sql("INSERT INTO other DEFAULT VALUES"),
  ] });
  return ask;
}

describe("bringing the tables up to date", () => {
  it("creates the builder's tables, and has nothing to do after that", async () => {
    const ask = await empty();
    const created = await changes(ask, allTables());
    expect(created.filter(text => text.startsWith("CREATE TABLE")).length).toBe(allTables().length);
    expect(created.every(text => /^CREATE (TABLE|INDEX|UNIQUE INDEX) /.test(text))).toBe(true);
    expect(await changes(ask, allTables())).toEqual([]);
  });

  it("adds a column to a table without touching its rows", async () => {
    const ask = await filled();
    const tables = first();
    const added = second().find(table => table.name === "other")!;
    const done = await changes(ask, [...tables.filter(table => table.name !== "other"), added]);
    expect(done.map(text => text.replace(/ ADD COLUMN "(\w+)".*/, " + $1"))).toEqual(["kind", "data", "at", "pet"].map(name => `ALTER TABLE "other" + ${name}`));
    const [[id, kind, data, at, pet]] = await rows(ask, "SELECT id, kind, data, at, pet FROM other");
    expect([id, kind, data, Math.abs((at as number) - Date.now()) < 60_000, pet]).toEqual([1, "it's", "{}", true, null]);
    await expect(ask(sql("INSERT INTO other (kind, data, at) VALUES ('0123456789', '{}', 1)"))).rejects.toMatchObject({ code: "23514" });
    expect(await changes(ask, [...tables.filter(table => table.name !== "other"), added])).toEqual([]);
  });

  it("makes a table again when its rules have changed, and keeps every row in it and in those that refer to it", async () => {
    const ask = await filled();
    await updateTables(ask, second());
    expect(await rows(ask, "SELECT id, name, code, role, email FROM people")).toEqual([[1, "Anna", "a", "member", null], [2, "Jón", "j", "guest", null]]);
    expect(await rows(ask, "SELECT id, owner, note, tame, weight FROM pets")).toEqual([[1, "a", "Snati", 1, 30], [2, "a", "Brandur", 1, 4], [3, "j", "Skjalda", 1, 99]]);
    expect(await rows(ask, "SELECT pet, day FROM visits ORDER BY pet, day")).toEqual([[1, "mán"], [1, "þri"], [3, "mán"]]);
    expect(await rows(ask, "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'old%'")).toEqual([]);
    expect(await changes(ask, second())).toEqual([]);
    // The new rules hold, and the numbers go on from the row that was deleted.
    expect(await rows(ask, "INSERT INTO people (name, code, role) VALUES ('Aðalsteinn', 'n', 'boss') RETURNING id")).toEqual([[4]]);
    await ask(sql("INSERT INTO pets (owner, tame) VALUES ('n', 1), ('n', 0)"));
    await ask(sql("UPDATE pets SET note = 'Snati', weight = 500 WHERE owner = 'n'"));
    await expect(ask(sql("INSERT INTO people (name, code, role) VALUES ('Eva', 'a', 'boss')"))).rejects.toMatchObject({ code: "23505" });
    await expect(ask(sql("INSERT INTO people (name, code, role) VALUES ('Eva', 'e', 'king')"))).rejects.toMatchObject({ code: "23514" });
    await expect(ask(sql("INSERT INTO pets (owner, tame) VALUES ('x', 1)"))).rejects.toMatchObject({ code: "23503" });
    await ask(sql("DELETE FROM people WHERE id = 1"));
    expect([await rows(ask, "SELECT id FROM pets"), await rows(ask, "SELECT pet FROM visits")]).toEqual([[[3], [4], [5]], [[3]]]);
  });

  it("lets an older version be put back and the newer one again", async () => {
    const ask = await filled();
    await updateTables(ask, second());
    await ask(sql("UPDATE people SET email = 'anna@example.com' WHERE id = 1"));
    await ask(sql("UPDATE pets SET tame = 0 WHERE id = 1"));
    await updateTables(ask, first());
    await ask({ batch: [sql("INSERT INTO people (name, code, role) VALUES ('Eva', 'e', 'guest')"), sql("INSERT INTO pets (owner, note, weight) VALUES ('e', 'Kátur', 7)")] });
    expect(await changes(ask, first())).toEqual([]);
    await updateTables(ask, second());
    expect(await rows(ask, "SELECT id, email FROM people")).toEqual([[1, "anna@example.com"], [2, null], [4, null]]);
    expect(await rows(ask, "SELECT id, tame, weight FROM pets")).toEqual([[1, 0, 30], [2, 1, 4], [3, 1, 99], [4, 1, 7]]);
  });

  it("keeps the rows of tables that are no longer there, and they work again when the older version is put back", async () => {
    const ask = await filled();
    const people = second().find(table => table.name === "people")!;
    await updateTables(ask, [people]);
    const kept = async () => [await rows(ask, "SELECT id, owner, note, weight FROM pets"), await rows(ask, "SELECT pet, day FROM visits ORDER BY pet, day")];
    const before = [[[1, "a", "Snati", 30], [2, "a", "Brandur", 4], [3, "j", "Skjalda", 99]], [[1, "mán"], [1, "þri"], [3, "mán"]]];
    expect(await kept()).toEqual(before);
    expect(await changes(ask, [people])).toEqual([]);
    await updateTables(ask, first());
    expect(await kept()).toEqual(before);
    expect(await rows(ask, "INSERT INTO pets (owner, note, weight) VALUES ('j', 'Kátur', 7) RETURNING id")).toEqual([[4]]);
    await ask(sql("DELETE FROM people WHERE code = 'j'"));
    expect(await kept()).toEqual([before[0].slice(0, 2), before[1].slice(0, 2)]);
  });

  it("changes nothing when the rows do not fit", async () => {
    const ask = await filled();
    await updateTables(ask, second());
    await ask({ batch: [sql("INSERT INTO people (name, code, role) VALUES ('Aðalsteinn', 'n', 'guest')")] });
    const before = await rows(ask, "SELECT name, sql FROM sqlite_schema ORDER BY name");
    await expect(updateTables(ask, first())).rejects.toMatchObject({ code: "23514" });
    expect(await rows(ask, "SELECT name, sql FROM sqlite_schema ORDER BY name")).toEqual(before);
    expect(await rows(ask, "SELECT count(*) FROM people")).toEqual([[3]]);
  });
});
