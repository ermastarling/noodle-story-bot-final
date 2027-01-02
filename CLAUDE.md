# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Noodle Story is a Discord bot game (run a noodle shop: take orders, cook, serve, upgrade). Plain JavaScript, ESM only, no build step. discord.js **v13**, better-sqlite3, node-cron. Node >= 20.13; production and `.nvmrc` use 24.7.0; CI runs 20, 22 and 24.

The engineering rules below merge two source files. If you change a rule, change it there too:
- `.github/instructions/noodle-repo-standards.instructions.md` (repo standards)
- `.github/agents/noodle-secure-efficient.agent.md` (implementation agent)

`.github/agents/noodle-pr-risk-auditor.agent.md` defines the separate, review-only pre-merge audit.

## Commands

```bash
npm run dev                   # run with --watch (needs DISCORD_TOKEN in .env)
npm run lint                  # eslint src test scripts
npm run check:syntax          # node --check on every file (CI runs this)
npm test                      # full suite, node:test, serial
node --test test/quests.test.js                                  # one file
node --test --test-name-pattern="vote" test/player-mutation.test.js  # one test
npm run review:guard          # pre-review safety checks, see below
npm run review:all            # lint + test + guard; also run by the pre-push hook
npm run register:dev          # register slash commands with Discord (network side effect)
npm run sim -- --days=30 --players=100 --orders-per-day=8 --seed=1337 --output=sim-output.json
```

- **`review:guard` checks every change since the merge-base with `origin/main`:** committed, staged, unstaged and untracked (not ignored). It reads the index as well as the working tree, so stage a fix before rerunning. Its rules only cover JavaScript files. `npm run review:guard -- --all` checks the full content of every JavaScript file instead; it is an audit that also reports legacy code, not a merge gate.
- The guard fails on: `NOODLE_` env vars missing from `README.md`, write streams without error/backpressure handling, `Math.min/max(...spread)` in scripts, overwriting `components` after spreading a `buildComponentsV2*` payload, numeric-only voice channel type checks, and new embed usage in `src/` (`MessageEmbed`, `EmbedBuilder`, `payload.embeds`, `createCard(`).
- `npm run setup:hooks` enables the pre-push hook. After a branch's first push, the hook blocks further pushes until a PR exists with a completed checklist (it skips this check if `gh` is missing or not logged in).

## Architecture

### Startup (`src/index.js`)

Order matters. The bot opens the DB, runs the merchant refund campaign (failure aborts startup), then runs release-restart campaigns if `NOODLE_RELEASE_RESTART_UPDATE_ID` is set. Only then does it dynamically import commands and jobs. Those campaigns need to run before anything else in the process can write a profile, so do not turn the later `await import()` calls into static imports.

`src/index.js` also holds the interaction dispatcher, the HTTP webhook server (Discord entitlements, Stripe, bot-list votes), bot-list stats sync, and scheduler startup.

### Interaction flow

1. `interactionCreate` drops interactions older than 2.8s and defers buttons/selects immediately. Components that open a modal must not be deferred: **a new modal-opening custom ID has to be added to the `willShowModal` list**.
2. Rate limiting, then routing by custom-ID prefix (`noodle:`, `noodle-dev:`, `noodle-social:`, `noodle-staff:`, `noodle-upgrades:`) or by slash command through `commandMap`.
3. `src/commands/noodle.js` (about 19k lines; search it, don't read it whole) does most of the work. `handleComponent` parses the custom ID and usually calls `runNoodle(interaction, { sub, group, overrides })`, the same function slash commands use. `overrides` stands in for slash options. `/noodle-dev` also runs through `runNoodle` with `group: "dev"`.
4. Responses go through `commit` / `componentCommit`, which normalize payloads and handle fallbacks. Shared response helpers are in `src/infra/slashInteractionResponse.js` and `src/infra/interactionErrorResponse.js`.

`noodleSocial.js`, `noodleStaff.js`, `noodleUpgrades.js` and `noodleQuests.js` have their own handlers and their own payload normalization, so a payload change in `noodle.js` may need matching changes there.

### Components V2 UI

- `src/ui/componentsV2.js` builds payloads. Callers pass `mainComponents` (raw component JSON) and `notices`. Because discord.js v13 has no native V2 support, some paths send raw REST requests.
- V2 menus use `noodle:v2:<scene>:<action>:<ownerId>:<token>[:args]`. Scenes and allowed actions are listed in `V2_SCENE_REGISTRY` (`sceneRoutingV2.js`); the token points to in-memory state with a TTL (`sceneStateV2.js`). State is lost on restart, so stale-token recovery paths must keep working.
- Older code still builds embeds that are converted to V2 on the way out. Don't add new embeds.

### State and persistence

- SQLite at `data/noodlestory.sqlite`. Players and servers are JSON blobs (`data_json`) with `state_rev`; `src/db/index.js` is the access layer.
- **Profiles are global by default**: every player row is stored under server ID `__global__`. `NOODLE_GLOBAL_PLAYER_DATA=0` selects per-guild storage. Always go through `getPlayer`/`upsertPlayer`, or `getPlayerStorageServerId` for raw SQL.
- `getPlayer` and `getServer` are cached. Inside a lock, read with `{ fresh: true }`.
- Schema: new tables go in `schema.sql` (`CREATE TABLE IF NOT EXISTS`, executed at every start). New columns on existing tables also need an entry in `src/db/migrations.js`. New fields in the player JSON must tolerate old profiles, usually through an `ensure*State` helper.

### Mutating a player

Any change to an existing profile must hold the lock `lock:user:<userId>` (no server ID in the key). Startup campaigns are the exception because they run before other writers. Locks are DB rows with a lease (normally 8s), and a busy lock throws `ERR_LOCK_BUSY`.

- Outside the big command handlers, use `mutatePlayerWithLock` (`src/infra/playerMutation.js`). It locks, verifies the lease, re-reads the profile, and saves in one transaction. The callback must be synchronous and return `{ result, save }`.
- Game actions in `runNoodle` follow the same pattern by hand and also record the action in a ledger table in the same transaction (`quest_producer_actions`; `tip_actions` and `blessing_actions` for social). A replay returns the stored result.
- The `idempotency` table (`src/infra/idempotency.js`) caches slash results and webhook events. `runNoodle` skips it for buttons and selects, so component actions that grant something rely on the ledger.
- Webhook grants live in `src/game/storeWebhookPurchase.js` and `src/game/subscriptionWebhook.js`; the duplicate check, the grant and the idempotency record share one transaction.

### Game logic, content and jobs

- `src/game/` holds domain rules, mostly functions that mutate a passed-in player. Persistence normally stays with the caller; campaign and claim modules (`staffRefund`, `releaseRestart`, `updateGift*`, `seasonalCompensationCampaign`) are exceptions.
- Upgrade and staff bonuses come from `calculateCombinedEffects`; pass the staff content and `calculateStaffEffects`, or staff bonuses are left out. Don't read upgrade levels directly.
- Before most actions, progression state is caught up lazily: takeout shifts, quest rotation, spoilage and rescue/recovery mode. Takeout catch-up is interleaved with quest rotation so that credit lands in the right period (`processTakeoutCatchupAroundQuestRotation`).
- `src/game/tutorialRouting.js` decides which screen or action a tutorial player is sent to.
- `content/*.json` is loaded through `src/content/index.js`. Event recipes are merged into the bundle with `withEventRecipes`. `content/game-updates.md` is parsed at runtime, so keep its header format.
- `src/jobs/` holds cron and interval schedulers wrapped in `runWithTelemetry`. Scheduled posts persist a claim before sending and mark uncertain sends as unknown for manual reconciliation, so a retry does not double-post.
- Work pings, counting, giveaways and game updates are off by default and gated by separate enabled, copy-approved, private-canary and production flags. See `docs/FEATURE_ROLLOUT_ENVIRONMENT.md`.

### Tests

- Importing a command module opens the database. Set `NOODLE_SKIP_DB=1` before a dynamic import if the test needs no DB.
- **`openDb()` always resolves to this repo's `data/noodlestory.sqlite`.** For integration tests, copy `src/` and `content/` to a temp directory and import from there (example: `test/cook-quest-progress.test.js`), or use an in-memory DB with `schema.sql` (example: `test/player-mutation.test.js`). No test may open the real local file.
- Some tests assert on source text (for example of `src/index.js` and `src/commands/noodle.js`), so a harmless refactor can fail them.

## Engineering rules

**Reuse and scope**
- Search `src/game`, `src/commands`, `src/infra` and `src/util` before adding logic or modules. Reuse shared formatters, effect calculators and content loaders.
- Keep patches focused, with no unrelated refactors. Keep code paths short, without hidden side effects.
- Avoid repeated expensive work in hot command paths; cache or precompute where practical.
- Keep each business rule in one place so tests can assert shared behavior.

**Security**
- Validate webhook auth before any state write. Never log secrets, tokens or sensitive payload fields.
- Keep `/noodle-dev` behind both the admin check and the official-guild check. Every `/noodle-dev` subcommand and group description must be exactly `Dev only.`

**Data integrity**
- Retries and replays must not apply side effects twice. Idempotency keys must still distinguish legitimate renewals and lifecycle updates; don't dedupe on broad event types.
- Use the same lock key for a profile on every path.
- Handle cross-server state on purpose: the current guild is not necessarily the authoritative profile context.
- If a flow builds a shift or order snapshot, don't mutate it mid-cycle in ways that desync UI, routing or serve eligibility.
- Treat optional recipe ingredients the same way in cost, coverage and serveability calculations.

**Discord payloads**
- Never spread a `buildComponentsV2*` payload and then overwrite `components`. Put action rows into `mainComponents` before building.
- Conversion helpers must return early when the payload is already V2, and must preserve `mainComponents` and `notices`.
- When splitting long content and appending a footer, keep every body chunk.
- Keep custom IDs short and parseable; use a token when they would get long.
- Preserve v13-safe fallbacks. Channel type checks must accept both numeric and string forms.

**Shared helpers**
- Review a shared helper's contract and all its call sites before editing it. After changing a return shape, sweep every call site for overwrites and mismatches.

**Tests and docs**
- Add or update tests for every behavior change, especially routing, webhooks, cooldowns, reward dedupe, progression gating and payload contracts. Add a focused regression test for each bug fixed.
- A new `NOODLE_` env var or changed runtime default needs `docs/ENVIRONMENT.md` and `README.md` updates in the same PR.

### Cross-system checklist

Apply to every game change and rollout:
1. **Commands/components:** route ownership, stale selections, custom-ID compatibility, fallback parity.
2. **Economy/rewards:** bounds, caps/floors, rounding, non-negative outcomes, optional-vs-required consistency.
3. **Progression/tutorial/unlocks:** defaults and gates match across code, tests and docs; snapshot invalidation.
4. **Webhooks/entitlements/providers:** replay-safe idempotency, safe payload classification.
5. **Jobs/schedulers/catch-up:** monotonic windows, bounded loops, no double-processing.
6. **Persistence/migrations/concurrency:** consistent lock keys, backward-compatible state.
7. **Content/config/live-ops:** schema compatibility; flags, docs and checklists in sync.
8. **Observability:** keep severity signal and coherent telemetry.

## Workflow

1. **Plan file (required for every planned change):** copy `docs/CHANGE_PLAN_TEMPLATE.md` to `docs/plans/YYYY-MM-DD-short-title.md`. After each code change, update its checklist, Change Log and verification results. Don't start a phase until the previous one's exit criteria are met.
2. **Before coding,** confirm that these still hold: auth gates, idempotency keys and retry semantics, routing and snapshot invariants, fallback severity and scope, docs/runtime parity.
3. **Validate** with `npm run lint`, `npm test` and `npm run review:guard`; use `npm run review:all` for broad or release-facing changes. If something was skipped, say exactly what, why, and what risk remains.
4. **Self-audit** before handoff, giving findings or "No issues found" for each: security and auth; data integrity and idempotency; behavior regressions; reliability and runtime safety; test coverage gaps; docs/runtime parity.
5. **Hand off** with: brief plan, exact files changed, behavior changes and risks, validation commands and outcomes, and follow-up checks only if needed.

Git: conventional commits (`fix(scope): subject`), one logical change per commit and one concern per PR. PRs target `develop` for integration, or `main` for releases and hotfixes only. GitHub Actions must be pinned to commit SHAs.

Player-facing wording for rollout features needs the user's approval before it is enabled. Don't reword copy marked as approved.

## Production (PebbleHost)

- Never run Node.js commands on PebbleHost or ask the maintainer to. Rollouts must be self-service through a normal deploy and restart, without planned downtime.
- The production database is `data/noodlestory.sqlite`. The maintainer reports that backups are being written; that does not mean a restore has been tested.
- Don't prescribe maintenance windows, dry runs or restore drills by default. If one is truly needed for safety, explain the specific risk.
- For automatic payouts, consider the pattern in `docs/plans/2026-12-20-market-economy-hotfix.md` (durable startup snapshot plus replay-protected ledger), and verify concurrency and recovery for the new case.
