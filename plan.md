
## Phase 9 — Provider-agnostic authentication

Amplify heldur Manus OAuth óbreyttu í þessari lotu, en server auth boundary mappar núverandi user yfir í canonical `AuthIdentity` contract (`userId`, `subject`, `provider`, `email`, `name`). Protected og admin tRPC procedures krefjast bæði verified session og canonical identity. Þetta undirbýr Neon Auth án þess að breyta project ownership, memberships, invites, credits eða audit trail.

Næsta auth-lota þarf Neon Auth adapter og identity-linking migration. Hún skal ekki hefjast fyrr en callback URLs, cookie policy fyrir Manus Preview og production domain, ásamt account-linking reglum, hafa verið ákveðin.
