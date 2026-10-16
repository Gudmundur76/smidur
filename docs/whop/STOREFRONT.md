# Amplify on Whop: storefront copy (final draft, EN)

App `app_xqBDCn7lFZZ2ix` · Company `biz_B43HTucvPjePZC` · Games + AI Studio only, 2D only.
Items still needing a decision are marked **[DECIDE]** and listed at the bottom.

---

## Product listing

**Product name:** Amplify Games: AI Game Studio

**Tagline (78 chars):** Play AI-built 2D games, or describe your own and play it in minutes.

**Description:**
Amplify is a small AI game studio from Iceland. Play our growing library of 2D games, including Rune Cascade, a Norse match-3 rune puzzle, and FÚÞARK 2D, a Norse myth survival action game, or build your own. Describe the game you want, pick a genre (Platformer, Racer, Shooter, Match-3, Top-down or Puzzle) and Amplify builds a playable 2D game in minutes. One build costs 6 build credits. If a build fails, the credits for it come back. Choose a pack that fits: Creator (3 games) or Studio (10 games). Play in your browser here, or on Telegram via @Amplifygamebot. Amplify is in closed beta, so expect new games, new genres and frequent improvements.

---

## Hero

# Your game idea, playable in minutes.
Play 2D games built with AI by a small studio in Iceland, or describe your own and play it in minutes.

**[Get build credits]** · **[Play the games]**

---

## What you can do

### Play
A growing library of 2D games, from Norse puzzles to survival action and arcade shooters. Play in your browser or on Telegram.

### Build
Describe the game you want, pick a genre, and Amplify builds it for you. No coding needed.
Genres: **Platformer · Racer · Shooter · Match-3 · Top-down · Puzzle**

---

## The games

| Game | One-liner |
|---|---|
| **Rune Cascade** | A Norse match-3 puzzle. Swap carved rune stones on an 8x8 board, chain cascades, and beat the target score across 10 levels. |
| **FÚÞARK 2D** | A Norse myth survival action game. Play as The Seeker, survive nine nights on Yggdrasil in a 2D arena, wield nine Elder Futhark runes and face three bosses. Solo or 2-player local co-op. |
| **Ember Hollow** | A 2D action platformer. Carry a lantern through a burning cave with double jump, dash and sword combos, and take down a lava golem. |
| **Moss Warden** | A top-down twin-stick shooter. Survive waves of forest spirits around ancient ruins, chain score combos and face a boss every fifth wave. |
| **Aurora Strike** | A vertical shoot-'em-up over a frozen sea. Dodge spread, ring and spiral bullet patterns across three stages with a mid-boss and a final boss. |
| **Fjord Rally** | A retro kart racer. Three laps around a coastal fjord against five AI drivers, with drift boosts, item boxes and a lap timer. |

Links: `https://amplify.is/tg/<slug>` with slugs `rune-cascade`, `futhark-2d`, `ember-hollow`, `moss-warden`, `aurora-strike`, `fjord-rally`.

---

## How it works

1. **Get credits.** Choose a pack. One game build uses 6 build credits.
2. **Describe your game.** Tell us your idea and pick a genre.
3. **Play it.** Your game is ready in minutes. If a build fails, its credits come back.

---

## Packs (proposed USD pricing)

| Pack | Build credits | Games | Price |
|---|---|---|---|
| Single | 6 | 1 | $4.99 |
| **Creator** | 18 | 3 | $9.99 |
| **Studio** | 60 | 10 | $29.99 |

Reference: Telegram Stars prices today are Single 250 / Creator 600 / Studio 1750 Stars for the same 6 / 18 / 60 credits.

Build credits have no cash value, cannot be transferred and can only be used for builds on Amplify.

---

## FAQ

**What is a build credit?**
What you spend to create a game on Amplify. One game build costs 6 credits. Credits have no cash value and can only be used on Amplify.

**Do credits expire?**
No. There is no expiry in the product today. **[DECIDE: keep "no expiry" or introduce one before launch.]**

**What happens if a build fails?**
The credits for that build are refunded to your account so you can try again.

**Can I get a refund on a pack?**
**[DECIDE]** Proposed wording: "Unused credits in a pack can be refunded within 14 days of purchase. Contact us through Whop support."

**Who owns the games I build?**
**[DECIDE]** There is no written licence in the product today. Proposed wording: "You own the idea and content you provide. Games you build are yours to play and share. Amplify keeps the right to run and host them."

**How long does a build take?**
Minutes. You can play as soon as it is ready.

**What kinds of games can I build?**
2D games in six genres: Platformer, Racer, Shooter, Match-3, Top-down and Puzzle.

**Are my credits shared between Whop and Telegram?**
Not today. Accounts and credit balances are separate: Whop buyers have a Whop account, Telegram players a Telegram account. **[DECIDE]** whether to build account linking before launch. Until then say: "Credits bought on Whop are used on Whop; credits bought on Telegram are used on Telegram."

**Is Amplify finished?**
No. Amplify is in closed beta. Expect new games, improvements and the occasional rough edge. Your feedback shapes it.

---

## About

Amplify is a small AI game studio from Iceland. We build 2D games with AI and give everyone the tools to make their own. Inspired by Norse myth, fjords and the northern lights, and open to players worldwide in closed beta.

Telegram: [@Amplifygamebot](https://t.me/Amplifygamebot)

---

## Changes from the supplied copy

- FÚÞARK is described as a 2D survival action game. The third-person 3D prompt text is not used.
- Fjord Rally is described as a "retro kart racer"; its code uses a pseudo-3D mode-7 look, so no "3D" claim is made.
- "AI games" were reworded to "2D games built with AI" throughout.

## Still undecided (owner)

1. Credit expiry: none exists in code. Keep "no expiry" or add one.
2. Refund policy for purchased packs (none exists).
3. Ownership and commercial-use licence for user-built games (no terms page exists).
4. Shared credits between Telegram and Whop (not shared today; account linking would be new work).
5. Final USD prices and whether to sell the Single pack. Whop takes a fee, so check margin against the build cost cap before locking prices.
6. Confirm failed-build refunds on Studio game builds specifically. The refund is documented in code for `codeBuild`; I have not tested the Studio path.
7. Whop payments are not wired yet (Phase 2: needs a Whop API key and webhook secret).
