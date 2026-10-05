
## Phase 9 — Provider-agnostic authentication

- [x] Sameiginlegt `AuthIdentity` contract skilgreinir `userId`, `subject`, `provider`, `email` og `name`.
- [x] Núverandi Manus user er adapet-aður í canonical identity við server auth boundary með `provider: "manus"`.
- [x] tRPC protected/admin procedures krefjast bæði user session og canonical identity.
- [x] Engin breyting var gerð á núverandi Manus login, OAuth callback, permissions eða database ownership.
- [x] Unit test, typecheck, 14 tests, production build og diff hygiene standast.
- [ ] Næsti auth-áfangi: bæta Neon Auth adapter og identity-linking migration; ekki framkvæma fyrr en Neon Auth callback/cookie contract hefur verið valið.
