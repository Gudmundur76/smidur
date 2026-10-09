import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { ENV } from "./env";

const VERSION = "v1";
const INFO = "amplify-user-access-token-v1";
const LEGACY_INFO = "amplify-social-postiz-token-v1";

export class TokenSealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenSealError";
  }
}

function keyFrom(secret: string, info = INFO, salt = "amplify-access") {
  if (!secret || secret.length < 16) throw new TokenSealError("Server secret is not configured");
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from(salt, "utf8"), Buffer.from(info, "utf8"), 32));
}

/** Encrypts a provider token. The owner id is authenticated data, not encrypted metadata. */
export function sealToken(token: string, ownerOpenId: string, secret = ENV.cookieSecret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  cipher.setAAD(Buffer.from(ownerOpenId, "utf8"));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

/** Decrypts a provider token only inside server-side provider calls. */
export function openToken(sealed: string, ownerOpenId: string, secret = ENV.cookieSecret) {
  const [version, payload] = sealed.split(".");
  if (version !== VERSION || !payload) throw new TokenSealError("Unknown token format");
  const raw = Buffer.from(payload, "base64url");
  if (raw.length < 12 + 16 + 1) throw new TokenSealError("Token too short");
  for (const [info, salt] of [[INFO, "amplify-access"], [LEGACY_INFO, "amplify-social"]] as const) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret, info, salt), raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(ownerOpenId, "utf8"));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
      // Try the legacy Phase 35 derivation before reporting a bad token.
    }
  }
  throw new TokenSealError("Token could not be opened");
}

export function sameSecret(a: string, b: string) {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function hashTokenState(state: string) {
  return createHash("sha256").update(state, "utf8").digest("hex");
}
