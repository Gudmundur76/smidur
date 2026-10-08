import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { ENV } from "../_core/env";

/**
 * Phase 35 — Postiz access tokens never expire, so they are stored sealed:
 * AES-256-GCM with a key derived (HKDF-SHA256) from the server secret, and the owner's
 * openId as associated data so a ciphertext copied to another user's row does not open.
 */
const VERSION = "v1";
const INFO = "amplify-social-postiz-token-v1";

export class TokenSealError extends Error {}

function keyFrom(secret: string) {
  if (!secret || secret.length < 16) throw new TokenSealError("Server secret is not configured");
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from("amplify-social", "utf8"), Buffer.from(INFO, "utf8"), 32));
}

export function sealToken(token: string, ownerOpenId: string, secret = ENV.cookieSecret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  cipher.setAAD(Buffer.from(ownerOpenId, "utf8"));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

export function openToken(sealed: string, ownerOpenId: string, secret = ENV.cookieSecret) {
  const [version, payload] = sealed.split(".");
  if (version !== VERSION || !payload) throw new TokenSealError("Unknown token format");
  const raw = Buffer.from(payload, "base64url");
  if (raw.length < 12 + 16 + 1) throw new TokenSealError("Token too short");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(ownerOpenId, "utf8"));
  decipher.setAuthTag(raw.subarray(12, 28));
  try {
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new TokenSealError("Token could not be opened");
  }
}

/** OAuth state values are random 32-byte strings; only their SHA-256 is stored. */
export function newOauthState() {
  return randomBytes(32).toString("base64url");
}

export function hashState(state: string) {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

export function sameSecret(a: string, b: string) {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}
