/**
 * Brings over every stored file that the builder's data mentions, once, so that nothing is left at the old address.
 * Asking for a file is enough: the Worker copies it when it is not in the bucket yet (cloudflare/src/files.ts). The
 * builder can be used in the meantime.
 */
import type { Value } from "../../shared/databaseServer";
import { storageGetSignedUrl } from "../storage";
import { allTables, type Ask } from "./sqliteDb";

const PATH = "/manus-storage/";
/** The address of a file, without what follows it. Every key ends in the random suffix from server/storage.ts. */
const MENTION = /\/manus-storage\/([\w./~-]+_[0-9a-f]{8}(?:\.\w+)?)/g;
const AT_ONCE = 8;
const ATTEMPTS = 3;

async function mentionedFiles(ask: Ask): Promise<string[]> {
  const keys = new Set<string>();
  for (const { name, columns } of allTables()) {
    const texts = columns.filter(column => column.definition.startsWith(`"${column.name}" TEXT`)).map(column => `"${column.name}"`);
    if (!texts.length) continue;
    // One row at a time: some are over 1 MB.
    const next = `SELECT rowid, ${texts.join(", ")} FROM "${name}" WHERE rowid > ? AND (${texts.map(text => `instr(${text}, '${PATH}')`).join(" OR ")}) ORDER BY rowid LIMIT 1`;
    for (let row: Value[] | undefined = [0]; (row = (await ask({ sql: next, params: [row[0]] })).rows[0]); ) {
      for (const [, key] of row.join("\n").matchAll(MENTION)) keys.add(key);
    }
  }
  return [...keys];
}

/** The ones that could not be found, neither in the bucket nor at the old address. */
async function askFor(keys: string[]): Promise<string[]> {
  const missing: string[] = [];
  const waiting = [...keys];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let key: string | undefined; (key = waiting.shift()); ) {
      const answer = await fetch(await storageGetSignedUrl(key), { method: "HEAD", signal: AbortSignal.timeout(60_000) }).catch(() => null);
      if (!answer?.ok) missing.push(key);
    }
  }));
  return missing;
}

export async function copyOldFiles(ask: Ask): Promise<void> {
  await ask({ sql: `CREATE TABLE IF NOT EXISTS "file_copy" ("finishedAt" INTEGER NOT NULL, "files" INTEGER NOT NULL, "missing" TEXT NOT NULL) STRICT`, params: [] });
  if ((await ask({ sql: `SELECT 1 FROM "file_copy"`, params: [] })).rows.length) return;
  const keys = await mentionedFiles(ask);
  let missing = keys;
  for (let attempt = 0; attempt < ATTEMPTS && missing.length; attempt++) missing = await askFor(missing);
  await ask({ sql: `INSERT INTO "file_copy" ("finishedAt", "files", "missing") VALUES (?, ?, ?)`, params: [Date.now(), keys.length, JSON.stringify(missing.sort())] });
  console.log(`[Files] Brought over ${keys.length - missing.length} of ${keys.length} files from the old address${missing.length ? `. Not found: ${missing.join(", ")}` : ""}`);
}
