import type { User } from "../../drizzle/schema";
import type { AuthIdentity } from "../../shared/auth";

/** Adapt the current Manus-backed user record into the provider-neutral app identity. */
export function identityFromManusUser(user: User): AuthIdentity {
  return {
    userId: user.id,
    subject: user.openId,
    provider: "manus",
    email: user.email,
    name: user.name,
  };
}
