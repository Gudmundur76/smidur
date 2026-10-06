import type { User } from "../../drizzle/schema";
import type { AuthIdentity, ExternalAuthIdentity } from "../../shared/auth";

/** Adapt the current Manus-backed user record into the provider-neutral app identity. */
export function identityFromManusUser(user: User): AuthIdentity {
  return identityFromExternal(user.id, {
    subject: user.openId,
    provider: "manus",
    email: user.email,
    name: user.name,
  });
}

export function identityFromExternal(userId: number, external: ExternalAuthIdentity): AuthIdentity {
  return { userId, ...external };
}
