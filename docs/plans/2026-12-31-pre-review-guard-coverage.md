# Pre-Review Guard: Check Every Pending Change

Use this template for every planned change in this repository.

Goal: track implementation live while preserving behavior, security gates, idempotency, and rollout safety.

Operating rules:
- Do not invent behavior.
- Keep patches focused; no unrelated refactors.
- Reuse existing helpers/constants before adding new logic.
- Preserve scope, auth, and compatibility gates.
- Update this file live as work progresses.
- Use this template exactly, do not drift from this template execution style.

PebbleHost rollout baseline:
- The active production database is `data/noodlestory.sqlite`; the maintainer reports that backups exist and are being written successfully. Existing backups do not by themselves establish that a restore has been tested.
- Do not run or instruct the maintainer to run Node.js commands on PebbleHost. Use existing panel controls and self-service mechanisms instead; local development and CI commands are unaffected.
- Design maintenance and feature rollouts to avoid downtime. Do not prescribe stopping the bot, a maintenance window, a dry run, or a new backup/restore drill by default; explain the specific risk and seek a safe self-service alternative if one is genuinely necessary.
- For applicable automatic payouts, consider the market-economy hotfix's durable startup snapshot and replay-protected ledger pattern. Verify cutoff, ownership, atomic credit, retries, concurrent writers, and failure handling for the new use case; do not assume a restart itself is zero-downtime.

Progress legend:
- [ ] not started
- [~] in progress
- [x] complete
- [!] blocked

Execution protocol (run after every code change):
1. Update this plan immediately:
- Mark touched checklist items.
- Add one entry in Change Log.
- Add verification results for that step.
2. Run targeted checks for touched area before moving to next area.
3. If any regression appears, stop, revert only the faulty local change, and record blocker details.
4. Do not start the next phase until current phase exit criteria are marked [x].

## Plan Metadata

- Title: Make `review:guard` check unstaged, untracked and committed changes
- Branch: `chore/review-guard-coverage`, then `fix/guard-snapshots` for the review comments
- PR: #282 (merged 2027-01-02); the review comments are fixed in a follow-up
- Owner: ermastarling
- Start date: 2026-12-31
- Target merge date: not set
- Scope summary: `scripts/pre-review-guard.js` only read staged lines but reported every changed file as scanned. Make it check committed, staged, unstaged and untracked content, define `--all`, and add regression tests.
- Non-goals summary: no new or changed guard rules, no changes under `src/`, and no fixes for existing violations the corrected guard reveals (report only).
- Design decisions:
  - Always compare against the merge-base with `origin/main`, not only when the tree is clean. Otherwise one stray untracked file would stop the pre-push hook from checking the commits being pushed.
  - Check both the index and the working tree, so a staged violation that is only fixed in the working tree is still reported. Each is checked on its own, against its own full files and its own `README.md`.
  - `--all` checks the full current content of every tracked and untracked (not ignored) JavaScript file. It is an audit that also reports legacy code, not a merge gate.
  - A git failure stops the guard with an error instead of being treated as "no changes".

## Pre-Implementation Checklist

- [x] security/auth gates preserved (no runtime code touched)
- [x] idempotency key and retry semantics still valid (no runtime code touched)
- [x] routing/state invariants preserved (including snapshot-driven flows) (no runtime code touched)
- [x] fallback paths preserve severity/signal and valid scope
- [x] docs/runtime parity maintained for changed defaults/contracts
- [x] rollout uses the PebbleHost baseline above; any necessary exception is justified (developer tooling only, nothing to roll out)

## Phase 0 - Baseline Safety and Inventory

Exit criteria: all items [x]

- [x] Capture baseline test/quality snapshot:
  - lint status
  - targeted tests for touched systems
- [x] Generate current risk inventory for touched paths.
- [x] Freeze banned patterns for this change (if applicable).
- [x] Confirm migration/fix order and highest-risk areas first.

## Phase 1 - Core Implementation

Exit criteria: all items [x], targeted tests pass

- [x] Implement first high-risk slice with behavior parity.
- [x] Preserve metadata/contract fields through normalization and commit paths.
- [x] Remove dead local code introduced by the slice.

Verification for this phase:
- [x] Lint touched files.
- [x] Run targeted tests for touched flows.
- [x] Run at least one regression suite tied to the changed contract.

## Phase 2 - Secondary Modules / Callsite Sweep

Exit criteria: all items [x], targeted tests pass

- [x] Migrate/fix remaining callsites. Callers (`package.json`, `scripts/review-one-command.js`, `.githooks/pre-push`) only use the exit code; no change needed.
- [x] Remove compatibility-only branches no longer used. N/A: none.
- [x] Verify no payload/contract overwrite anti-patterns remain. N/A: no payload code touched.

Verification for this phase:
- [x] Lint touched files.
- [x] Run targeted tests for each touched module.
- [x] Run routing/fallback smoke checks. N/A: no routing touched.

## Phase 3 - Shared Utility Cleanup

Exit criteria: all items [x], targeted tests pass

- [x] Remove dead helper paths no longer needed. N/A: no shared utility touched.
- [x] Narrow exports to active runtime APIs. N/A: no exports.
- [x] Sweep callsites for compatibility. Done in Phase 2.

Verification for this phase:
- [x] Lint utility files. N/A: none touched.
- [x] Re-run contract and integration tests. Covered by the full suite.

## Phase 4 - Guardrails and Regression Net

Exit criteria: all items [x]

- [x] Add/adjust guard checks for banned patterns or risky anti-patterns. Rules unchanged; their input is now complete.
- [x] Add tests for metadata retention and commit routing invariants. N/A: no payload code touched. Guard coverage tests added in `test/pre-review-guard.test.js` instead.
- [x] Add tests ensuring prebuilt payloads/contracts are preserved. N/A: no payload code touched.

Verification for this phase:
- [x] Run lint + guard scripts.
- [x] Run targeted tests added in this phase.

## Phase 5 - Final Validation and Release Readiness

Exit criteria: all items [x]

- [x] Full test suite passes.
- [x] Lint passes at project baseline or better.
- [x] Residual scan for banned patterns is clean (if applicable). Clean for this branch; `--all` reports legacy findings, listed below.
- [x] Manual canary checks pass for user-critical flows (if applicable). N/A: developer tooling only.
- [x] PR notes include behavior-parity and validation evidence.

## File Scope Checklist

- [x] `scripts/pre-review-guard.js`
- [x] `test/pre-review-guard.test.js` (new)
- [x] `CLAUDE.md` (`review:guard` note)
- [x] `README.md` (`review:guard` command description)
- [x] `docs/plans/2026-12-31-pre-review-guard-coverage.md` (new)

## Change Log (update after every code change)

- [x] Baseline
  - Timestamp: 2026-12-31
  - File(s): none
  - Checklist item(s) updated: Phase 0
  - Behavior impact statement: No gameplay behavior change
  - Verification run: `npm run lint`, `npm test`, `npm run review:guard`
  - Result: lint clean; 807/807 tests passed; guard passed without reading the unstaged and untracked changes (the bug).
  - Next step: guard fix
- [x] Guard fix and regression tests
  - Timestamp: 2026-12-31
  - File(s): `scripts/pre-review-guard.js`, `test/pre-review-guard.test.js`
  - Checklist item(s) updated: Phases 1, 2 and 4
  - Behavior impact statement: No gameplay behavior change. The guard can now fail on changes it used to skip, and git errors stop it.
  - Verification run: `node --test test/pre-review-guard.test.js` against the new and the previous guard
  - Result: new guard 14/14; previous guard fails 11 of the 14, including the unstaged, untracked and committed cases.
  - Next step: docs and full validation
- [x] Docs and full validation
  - Timestamp: 2026-12-31
  - File(s): `CLAUDE.md`, `README.md`, this plan
  - Checklist item(s) updated: Phases 3 and 5
  - Behavior impact statement: No gameplay behavior change
  - Verification run: see Validation Commands and Outcomes
  - Result: passed
  - Next step: maintainer review
- [x] Moved to its own branch
  - Timestamp: 2027-01-02
  - File(s): `CLAUDE.md`, this plan
  - Checklist item(s) updated: none
  - Behavior impact statement: No gameplay behavior change
  - Verification run: lint, syntax check, pinned-actions check, guard and the full suite on a clean clone
  - Result: all passed; 1002 tests passed and 0 failed
  - Next step: pull request. `CLAUDE.md` no longer says that `noodle-staff:` components are not deferred; they are since #274.
- [x] Check the staged files and the working tree separately (#282 review)
  - Timestamp: 2027-01-02
  - File(s): `scripts/pre-review-guard.js`, `test/pre-review-guard.test.js`, this plan
  - Checklist item(s) updated: the PR notes item of Phase 5
  - Behavior impact statement: No gameplay behavior change. An unstaged repair no longer hides a staged problem in the stream, channel type, conversion helper and env var rules. Staged and unstaged lines are no longer mixed, which could report a problem that was in neither. The rules are unchanged.
  - Verification run: four new tests on the new and the previous guard, then all checks on a clean clone
  - Result: the previous guard fails all four; 1006 tests passed and 0 failed
  - Next step: pull request
- [x] Always check the staged files (#283 review)
  - Timestamp: 2027-01-02
  - File(s): `scripts/pre-review-guard.js`, `test/pre-review-guard.test.js`, this plan
  - Checklist item(s) updated: none
  - Behavior impact statement: No gameplay behavior change. The staged files were skipped when Git listed no unstaged change, which is also the case for a `README.md` that was removed from the index but is still on disk.
  - Verification run: the extended env var test on both versions, then all checks on a clean clone
  - Result: fails before, passes now; 1006 tests passed and 0 failed
  - Next step: merge

## Existing Violations (reported, not fixed)

- Current branch (`npm run review:guard`): none in 89 JavaScript files.
- Whole repository (`npm run review:guard -- --all`), all older than this branch:
  - 92 `NOODLE_` env vars are missing from `README.md`. 75 of them are in `docs/ENVIRONMENT.md`. These 17 are in neither file: `NOODLE_CLEANUP_GLOBAL_OVERLAP`, `NOODLE_CLEANUP_LEGACY_GLOBAL`, `NOODLE_GUILD_OVERRIDE_COMMANDS`, `NOODLE_GUILD_REGISTRATION_MODE`, `NOODLE_OFFICIAL_AUTOREACT_BOTS_ONLY`, `NOODLE_OFFICIAL_AUTOREACT_ENABLED`, `NOODLE_OFFICIAL_AUTOREACT_MATCH_KEYWORDS`, `NOODLE_OFFICIAL_LEVEL_CHANNEL_IDS`, `NOODLE_OFFICIAL_LEVEL_KEYWORDS`, `NOODLE_OFFICIAL_LEVEL_REACT_EMOJI`, `NOODLE_OFFICIAL_STATS_MIN_INTERVAL_MS`, `NOODLE_OFFICIAL_WELCOME_CHANNEL_IDS`, `NOODLE_OFFICIAL_WELCOME_KEYWORDS`, `NOODLE_OFFICIAL_WELCOME_REACT_EMOJI`, `NOODLE_SHARD_ALERT_RATIO`, `NOODLE_SHARD_GUILD_THRESHOLD`, `NOODLE_SUPPORT_SERVER_URL`.
  - `src/commands/noodleSocial.js` uses `payload.embeds` in its legacy conversion helper.

## Risk Controls

- [x] N/A, not touched: If routing/edit/defer paths are touched, require one extra manual interaction check.
- [x] N/A, none changed: If shared helper signatures change, require a callsite sweep before commit.
- [x] If tests are updated, validate behavior parity rather than introducing new behavior.
- [x] Block merge if frozen banned patterns remain in scope.

## Non-Goals

- [x] No gameplay rebalance unless explicitly in scope.
- [x] No content changes unless explicitly in scope.
- [x] No unrelated refactors.

## Final Self-Audit

- Security and auth: No issues found. Git is called without a shell.
- Data integrity and idempotency: No issues found. The guard is read-only, and its tests strip inherited `GIT_*` variables so they cannot touch this repository from the pre-push hook.
- Behavior regressions: No issues found. Rules are unchanged. With no commits beyond `origin/main` and a clean tree, the guard now reports no changes instead of re-reading the last merged commit.
- Reliability and runtime safety: Known limit: if a violation is committed and its fix is only staged, the guard passes, so pushing before committing the fix is not caught. This is deliberate, so a fix can be validated before it is committed. Branches cut from `develop` are also compared with `origin/main`, so they include unreleased `develop` changes.
- Test coverage gaps: The pre-push hook itself is not run end to end; its committed-changes case is tested through the guard.
- Docs-runtime parity checks: No issues found. `CLAUDE.md` and `README.md` match the new behavior.

## Validation Commands and Outcomes

- npm run lint: passed, no warnings.
- npm test: 821/821 passed (807 existing, 14 new), run as two parallel shards (`--test-shard=1/2` here, `2/2` in an isolated copy with its own database).
- npm run review:guard: passed; 89 JavaScript files checked.
- npm run review:all (required for broad/release-facing updates): not run as one command; its three parts passed separately.
- Any intentionally skipped checks + reason: none.
