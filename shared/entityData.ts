export type EntityValue = string | number | boolean | null;

/** Coerces form data posted by a generated app into the primitive shape the entity APIs accept. */
export function toEntityData(data: Record<string, unknown>): Record<string, EntityValue> {
  const result: Record<string, EntityValue> = {};
  for (const [rawKey, value] of Object.entries(data).slice(0, 30)) {
    const key = rawKey.slice(0, 64);
    if (!key) continue;
    if (value === null || typeof value === "boolean") result[key] = value;
    else if (typeof value === "number") result[key] = Number.isFinite(value) ? value : null;
    else if (typeof value === "string") result[key] = value.slice(0, 2000);
    else if (value !== undefined) result[key] = JSON.stringify(value).slice(0, 2000);
  }
  return result;
}
