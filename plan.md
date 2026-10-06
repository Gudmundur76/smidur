

## Phase 11 — Explicit account linking

Account linking notar tvær óháðar sannanir í sömu request: virka Manus session cookie fyrir local account og verified Neon Bearer JWT fyrir external identity. Serverinn dregur `sub` og email úr undirrituðum claims; browserinn má aldrei senda subject sem truth. `auth.linkNeon` er protected mutation sem kallar atomic `linkNeonIdentity`, stoppar identity sem er þegar tengd öðrum user og stoppar annan Neon provider fyrir sama local user. Aðgerðin skrifar audit event og er idempotent fyrir sama pair.

Workspace sýnir sign-in/sign-up toggle með explicit `Skrá inn og tengja` action. Browser client sendir Neon token á dedicated tRPC client en heldur Manus cookie með `credentials: include`. Neon Auth credentials eru ekki vistuð af Amplify. Raunverulegt test account og production cookie/domain settings eru meðvitað eftir áður en Neon verður primary auth provider.
