# Contributing to Amplify

Amplify (amplify.is) is an Icelandic AI builder for websites, apps and browser games.
This guide gets you from clone to a running local copy in about ten minutes, using **only your own keys**.

## What you need

| Item | Where it comes from |
|---|---|
| Node 20–22 and pnpm 10 | `corepack enable` then `corepack prepare pnpm@10.18.0 --activate` |
| `DATABASE_URL` | Your personal Neon branch in the **Amplify Dev** project — sent to you privately by the maintainer. No Neon account needed. |
| `OPENROUTER_API_KEY` | Your own key from [openrouter.ai/keys](https://openrouter.ai/keys). All text, code and image generation runs on it. |
| `TRIPO_API_KEY` (optional) | [platform.tripo3d.ai](https://platform.tripo3d.ai) — only for animated 3D characters. |
| `STRIPE_SECRET_KEY` (optional) | A Stripe **test** key — only if you work on payments. |

You never receive production credentials, and you don't need a Manus account.

## Setup

```bash
git clone https://github.com/Gudmundur76/amplify.git
cd amplify
pnpm install
cp .env.example .env
```

Edit `.env` and set at least:

```bash
AMPLIFY_DEV_MODE=1
AMPLIFY_DEV_USER=Your Name
AMPLIFY_PROD_DB_HOSTS=ep-polished-thunder-b1q6awra
DATABASE_URL=postgresql://...your-branch...
MANUS_JWT_SECRET=<any long random string>
MANUS_PROJECT_ID=local-dev
OPENROUTER_API_KEY=sk-or-...
```

Then:

```bash
pnpm dev            # http://localhost:3000
```

Click **Sign in**. In developer mode there is no OAuth — you are signed in as `dev:<your-name>` with 500 test credits and beta access.
Uploaded and generated files are written to `.local-storage/` (git-ignored) and served from `/manus-storage/*`.

## How developer mode stays safe

- It is **off** unless `AMPLIFY_DEV_MODE=1`, and **always off** when `NODE_ENV=production`.
- The server refuses to boot in developer mode if `DATABASE_URL` matches `AMPLIFY_PROD_DB_HOSTS`.
- `/api/dev/login` and the local file store are never registered in production.

## Everyday commands

| Command | Use |
|---|---|
| `pnpm check` | TypeScript typecheck — must be clean |
| `pnpm test` | Vitest suite — must pass |
| `pnpm build` | Production build (client, server, game runtime) |
| `pnpm build:runtime` | Rebuild only the game runtime libs (`@amplify/game/*`) |
| `pnpm db:generate` | Create a migration after editing `drizzle/schema.ts` |
| `DATABASE_URL=<your branch> pnpm db:migrate` | Apply migrations to **your branch** only |

## Where things live

| Area | Path |
|---|---|
| Game runtime (2D) | `client/src/runtime/twod.ts` → `@amplify/game/2d` |
| Game runtime (3D render kit, assets) | `client/src/runtime/render.ts`, `client/src/runtime/assets*.ts` |
| Game rules given to the code model | `shared/games.ts`, `shared/gameGenres.ts`, `server/codegen/prompt.ts` |
| Art planning and sprite generation | `shared/gameArt.ts`, `server/gameArtPlanner.ts`, `server/sprites2d.ts`, `server/visualKit.ts` |
| Build pipeline | `server/codegen/worker.ts`, `generate.ts`, `staged.ts`, `compile.ts` |
| Blender sprite baking | `scripts/blender/`, `server/blenderRuntime.ts`, `server/spriteBake.ts` |
| White-label partners | `shared/whiteLabel.ts`, `server/whiteLabel/`, `client/src/whiteLabel/` |
| MCP server | `server/mcp/` |
| Phase history and decisions | `plan.md`, `TODO.md` |

## Rules of the house

- **Game UI and in-game content are always English.** Product/site copy is Icelandic.
- Keep the dark Nordic, code-first look. Routes and IDs are ASCII-safe.
- Never commit secrets or `.env`. Never paste keys into issues or PRs.
- One focused change per pull request; include a test in `server/phaseNN.test.ts` style when behaviour changes.

## Workflow

1. You have **read** access to the private repo. Fork it to your own GitHub account (GitHub keeps the fork private).
2. Branch in your fork: `git checkout -b feat/short-name`.
3. Run `pnpm check && pnpm test` before pushing to your fork.
4. Open a pull request from your fork to `Gudmundur76/amplify:main`. Only the maintainer can merge.
5. Merged changes are deployed to amplify.is by the maintainer. Pushing to GitHub does **not** deploy anything by itself.
6. If access is revoked, GitHub removes private forks automatically.
