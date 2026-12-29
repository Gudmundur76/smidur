/**
 * Lets the server read the old database through Neon's Data API, so that nobody has to handle its password. This Worker
 * makes a key pair and signs a pass with the private half. Neon is told to trust the public half, which it reads at
 * KEYS_PATH, so nobody else can make a pass. The key is thrown away when the data has been moved.
 */
export const KEYS_PATH = "/.well-known/old-database-keys.json";
export const AUDIENCE = "smidur";
/** Long enough to move everything. */
const PASS_SECONDS = 60 * 60;

export type Key = JsonWebKey & { kid: string };
const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };
const encoded = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

export async function createKey(): Promise<Key> {
  const { privateKey } = (await crypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"])) as CryptoKeyPair;
  return { ...((await crypto.subtle.exportKey("jwk", privateKey)) as JsonWebKey), kid: crypto.randomUUID() };
}

export const publicHalf = ({ kty, crv, x, y, kid }: Key) => ({ kty, crv, x, y, kid, alg: "ES256", use: "sig" });

/** `authenticated` is the role in the old database that was given read access. */
export async function createPass(key: Key, issuer: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const text = (part: object) => encoded(new TextEncoder().encode(JSON.stringify(part)));
  const content = `${text({ alg: "ES256", typ: "JWT", kid: key.kid })}.${text({ iss: issuer, aud: AUDIENCE, sub: "smidur", role: "authenticated", iat: now, exp: now + PASS_SECONDS })}`;
  const signer = await crypto.subtle.importKey("jwk", key, ALGORITHM, false, ["sign"]);
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer, new TextEncoder().encode(content));
  return `${content}.${encoded(new Uint8Array(signature))}`;
}
