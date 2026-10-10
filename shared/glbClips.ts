/**
 * Phase 48 — read animation clip names from a GLB binary (JSON chunk) so rigged models
 * registered in a Visual Kit get createAnimator guidance in the game prompt.
 * Pure parsing: returns [] for anything that is not a valid GLB with named animations.
 */
export function parseGlbClips(buf: Buffer): string[] {
  try {
    if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return []; // "glTF" magic
    const jsonLength = buf.readUInt32LE(12);
    if (buf.readUInt32LE(16) !== 0x4e4f534a) return []; // first chunk must be JSON
    if (jsonLength <= 0 || 20 + jsonLength > buf.length) return [];
    const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString("utf8")) as { animations?: Array<{ name?: string }> };
    return (json.animations ?? [])
      .map(animation => animation.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0)
      .slice(0, 16);
  } catch {
    return [];
  }
}
