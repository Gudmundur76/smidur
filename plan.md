

## Phase 12 — Neon identity lifecycle

Unlink er sjálfstæð, protected aðgerð fyrir núverandi Manus user. Hún eyðir aðeins `provider=neon` mapping innan transaction, skrifar `user.identity_unlinked` audit event og endurles live identity status í Workspace. UI krefst browser confirmation áður en mutation er send. Unlink er ekki keyrt sjálfkrafa; notandi þarf að smella sjálfur.
