
## Phase 7 — Invite lifecycle

Pending invites styðja atomic revoke og resend. Resend revoke-ar gamla pending invite, býr til nýtt random token með nýjum 7 daga expiry og skilar raw tokeni aðeins í þessu response; aðeins SHA-256 hash er vistað. Báðar aðgerðir skrifa audit events og eru owner-only.

Manual-token delivery er samþykkt fyrir MVP: owner afritar token úr Workspace og sendir það utan kerfis. Enginn email provider eða connector er tengdur. Ef email kemur síðar verður delivery keyrt server-side með provider adapter, retry/backoff og idempotency; raw token fer aldrei í logs eða gagnagrunn.
