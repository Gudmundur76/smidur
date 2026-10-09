import { createHash, randomBytes } from "node:crypto";
export { openToken, sealToken, sameSecret, TokenSealError } from "../_core/tokenSeal";

/** OAuth state values are random 32-byte strings; only their SHA-256 is stored. */
export function newOauthState() {
  return randomBytes(32).toString("base64url");
}

export function hashState(state: string) {
  return createHash("sha256").update(state, "utf8").digest("hex");
}
