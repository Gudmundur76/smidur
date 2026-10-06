
## Phase 10 — Neon Auth readiness og identity linking

Amplify er nú með `auth_identities` mapping table sem tengir canonical local user við provider subject. `auth_provider` styður Manus og Neon; migration `0008_auth_identities.sql` er apply-uð í Neon og backfill-ar eldri users sem Manus identities. `upsertUser` viðheldur Manus mapping í sömu transaction og núverandi user/credits logic. Provider-neutral external mapper er tilbúinn fyrir Neon claims.

Neon login er ekki virkjað í þessari lotu. Við auto-linkum aldrei eingöngu á email; account linking þarf verified authenticated sessions frá báðum providers og explicit user action. Næsta lota þarf að staðfesta Neon Auth callback URLs, session/cookie contract í Manus Preview og production domain áður en Neon adapter er tengdur.
