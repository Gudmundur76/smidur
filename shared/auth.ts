export type AuthProvider = "manus" | "neon";

/**
 * Canonical identity used by application authorization.
 * Provider-specific sessions are adapted into this shape at the server boundary.
 */
export type AuthIdentity = {
  userId: number;
  subject: string;
  provider: AuthProvider;
  email: string | null;
  name: string | null;
};
