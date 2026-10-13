import { availableParallelism, totalmem, freemem } from "node:os";
import { readFile } from "node:fs/promises";

export type HostCapacity = {
  cpus: number;
  /** Effective memory limit in MiB (cgroup limit when present, else host RAM). */
  memoryMb: number;
  freeMb: number;
  cgroupLimited: boolean;
};

async function cgroupMemoryLimit(): Promise<number | null> {
  for (const file of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const raw = (await readFile(file, "utf8")).trim();
      if (!raw || raw === "max") continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0 && n < 2 ** 52) return n;
    } catch {
      /* not present */
    }
  }
  return null;
}

async function cgroupCpuLimit(): Promise<number | null> {
  try {
    const [quota, period] = (await readFile("/sys/fs/cgroup/cpu.max", "utf8")).trim().split(/\s+/);
    if (quota && quota !== "max") {
      const q = Number(quota);
      const p = Number(period) || 100000;
      if (q > 0) return q / p;
    }
  } catch {
    /* not present */
  }
  return null;
}

let cached: { at: number; value: HostCapacity } | null = null;

export async function hostCapacity(): Promise<HostCapacity> {
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  const limit = await cgroupMemoryLimit();
  const host = totalmem();
  const mem = limit && limit < host ? limit : host;
  const cpuLimit = await cgroupCpuLimit();
  const cpus = Math.max(0.25, Math.min(availableParallelism(), cpuLimit ?? Infinity));
  const value: HostCapacity = {
    cpus: Math.round(cpus * 100) / 100,
    memoryMb: Math.round(mem / 1048576),
    freeMb: Math.round(Math.min(freemem(), mem) / 1048576),
    cgroupLimited: Boolean(limit && limit < host),
  };
  cached = { at: Date.now(), value };
  return value;
}
