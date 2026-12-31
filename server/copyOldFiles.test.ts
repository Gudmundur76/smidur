import type { PgTable } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projects, projectVersions, users } from "../drizzle/schema";
import { postgresTables, toSqlite } from "../drizzle/sqlite";
import { copyOldFiles } from "./_core/copyOldFiles";
import { allTables, inThisProcess, openSqlite } from "./_core/sqliteDb";
import { updateTables } from "./_core/updateTables";

describe("bringing the stored files over from the old address", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("asks once for every file that the data mentions, and again for the ones that did not come", async () => {
    const ask = await inThisProcess(":memory:");
    await updateTables(ask, allTables());
    const add = (table: PgTable, row: object) => openSqlite(ask).insert(toSqlite(postgresTables({ table })[0])).values(row);
    await add(users, { openId: "anna" });
    await add(projects, { ownerOpenId: "anna", idempotencyKey: "a", name: "Leikur", prompt: "Sjá /manus-storage/generated/mynd_0a1b2c3d.png." });
    const version = { projectId: 1, ownerOpenId: "anna", prompt: "", suggestion: "", appType: "generic", spec: {} };
    await add(projectVersions, { ...version, version: 1, bundle: `var a="/manus-storage/visual-kit/hetja_11111111.webp",b="/manus-storage/visual-kit/"+c;` });
    await add(projectVersions, { ...version, version: 2, files: [{ path: "a.ts", content: `"/manus-storage/visual-kit/hetja_11111111.webp" '/manus-storage/visual-kit/far-1_22222222.jpg'` }] });
    await add(projectVersions, { ...version, version: 3, css: "url(/manus-storage/visual-kit/horfin_33333333.png)" });
    await add(projectVersions, { ...version, version: 4, bundle: "engin skrá" });

    vi.stubEnv("AMPLIFY_FILES_URL", "http://files.internal");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const asked: Record<string, number> = {};
    vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
      expect(init.method).toBe("HEAD");
      const file = address.replace("http://files.internal/", "");
      asked[file] = (asked[file] ?? 0) + 1;
      // The old address does not always answer the first time.
      if (file.includes("far-1") && asked[file] === 1) throw new Error("no answer");
      return new Response(null, { status: file.includes("horfin") ? 404 : 200 });
    });
    const everything = { "generated/mynd_0a1b2c3d.png": 1, "visual-kit/hetja_11111111.webp": 1, "visual-kit/far-1_22222222.jpg": 2, "visual-kit/horfin_33333333.png": 3 };
    await copyOldFiles(ask);
    expect(asked).toEqual(everything);
    expect((await ask({ sql: "SELECT files, missing FROM file_copy", params: [] })).rows).toEqual([[4, '["visual-kit/horfin_33333333.png"]']]);

    await copyOldFiles(ask);
    expect(asked).toEqual(everything);
  });
});
