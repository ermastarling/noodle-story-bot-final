# Change Log archive: Noodle Story Reliability, Settings, Live-Ops, and Security

Moved verbatim from §11 of [2026-12-16-noodle-story-reliability-live-ops-security.md](2026-12-16-noodle-story-reliability-live-ops-security.md) on 2026-12-31. Covers work through 2026-12-30, newest first. Do not add entries here; new entries go in the plan.

- [~] Revalidated Phase 1 after connecting the campaigns
  - Date: 2026-12-30
  - Verification: In a fresh isolated copy, `npm test` passed 807/807 and `npm run lint` passed. In the workspace, `npm run review:guard` passed with every untracked source, test and content file included through a temporary Git index, and `npm run check:actions-pinned` and `git diff --check` passed. This plan file is untracked and keeps the copy packet's own trailing spaces.
  - Result: Phase 1 remains open on the items in "Phase 1 review status". Earlier entries stating that the restart snapshot, News claim and seasonal capture are not implemented, or that seasons are 28-day rolling, are superseded by the entries below. Nothing is committed.

- [~] Coordinated profile name, tagline, specialization and badge writes
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/profile-edit-coordination.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: The shop-name and tagline modals, specialization confirmation and badge toggle now write through `mutatePlayerWithLock`. A busy profile gets the existing private busy reply and nothing is saved; rejected specialization choices keep their existing reasons.
  - Verification: Isolated `node --test --test-concurrency=1 test/profile-edit-coordination.test.js test/profile-badges.test.js test/profile-modal-recovery.test.js test/player-mutation.test.js` passed 8/8. The new test fails against the previous unlocked writes.
  - Result: The remaining partially coordinated writers are listed in "Phase 1 review status".

- [~] Kept rendered windows when a later private result is sent
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `src/ui/componentsV2.js`, `test/slash-interaction-response.test.js`.
  - Checklist item(s): 1E command windows.
  - Behavior impact: A successful raw edit of an interaction's original message marks it as resolved, so the public-placeholder cleanup can no longer delete a window that was rendered through a raw edit. A failed edit still leaves the placeholder eligible for cleanup.
  - Verification: Isolated `node --test --test-concurrency=1 test/slash-interaction-response.test.js test/components-v2.test.js test/index-interaction-defer-regression.test.js test/social-ephemeral-v2-reply.test.js` passed 70/70.
  - Result: The `deleteReply` matrix is recorded in "Phase 1 review status".

- [~] Hardened placeholder cleanup, social busy handling and blessing/tip writes
  - Date: 2026-12-30
  - File(s): `src/infra/interactionErrorResponse.js`, `src/infra/slashInteractionResponse.js`, `src/infra/playerMutation.js`, `src/commands/noodleSocial.js`, `test/profile-lock-coordination.test.js`, `test/social-lock-contention.test.js`, `test/social-blessing-window.test.js`, `test/social-tip-transaction.test.js`, `test/blessing-transaction.test.js`.
  - Checklist item(s): 1B blessings; 1E blessing interaction and command windows.
  - Behavior impact: Public deferred placeholders are removed only when nothing was rendered into them. A busy profile on a social component gets a private busy reply and the window is left untouched instead of an unhandled error. `mutatePlayerWithLock` accepts `retryBusy` for short contention.
  - Verification: Isolated `node --test --test-concurrency=1 test/social-blessing-window.test.js test/social-lock-contention.test.js test/social-party-window.test.js test/social-tip-transaction.test.js test/blessing-transaction.test.js test/shared-order-solo-leader.test.js test/profile-lock-coordination.test.js` passed 20/20. The lock-contention expectation in `test/profile-lock-coordination.test.js` was updated from a rejected promise to the private busy reply.
  - Result: Unhardened social response paths are listed in "Phase 1 review status".

- [~] Rescue and sell recovery copy, cook-step replay, compost coordination and ledger pruning
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `src/jobs/dbMaintenance.js`, `src/db/schema.sql`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`, `test/sell-quest-progress.test.js`, `test/cook-step-rejection-replay.test.js`, `test/compost-add-coordination.test.js`, `test/db-maintenance.test.js`, `test/db-migrations.test.js`, `test/cook-quest-progress.test.js`.
  - Checklist item(s): 1B quest replay safety; 1E rescue and sell recovery.
  - Behavior impact: Rescue uses the approved §3 active and deferred wording; a deadlocked player with no usable recovery gets the deferred notice once per board day. An empty sell picker shows the approved notice. A rejected cook step no longer records a ledger row that would block the retry. Compost crafting writes through the shared mutation helper. Quest, blessing and tip action ledgers older than seven days are pruned in bounded batches using new `created_at` indexes.
  - Verification: Isolated `node --test --test-concurrency=1 test/db-maintenance.test.js test/db-migrations.test.js test/cook-step-rejection-replay.test.js test/compost-add-coordination.test.js test/resilience.test.js test/rescue-board-integration.test.js test/sell-quest-progress.test.js test/cook-quest-progress.test.js` passed 61/61. The double-craft cook test, which failed about one run in twelve because the roll is capped at 90%, now cooks until a double lands.
  - Result: Rescue placement and missing prompt wording need maintainer decisions; see "Phase 1 review status".

- [~] Added the approved `v0-7-1` game update
  - Date: 2026-12-30
  - File(s): `content/game-updates.md`, `test/game-updates.test.js`.
  - Checklist item(s): 1D update compensation configuration.
  - Behavior impact: The §3 release announcement is available to the dev preview and scheduler as `v0-7-1`, so the configured gift has a matching update. Invisible trailing spaces after eight headings were removed; the visible copy is unchanged. Nothing is scheduled.
  - Verification: Included in the 31/31 run recorded in the next entry.
  - Result: Do not schedule the post until the later-phase features it announces have shipped.

- [~] Connected the update gift to News
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/update-gift-news-claim.test.js`.
  - Checklist item(s): 1D update compensation.
  - Behavior impact: `/noodle news` shows the approved "Update Gift Available" card and Claim Gift button only to a profile in the restart snapshot after confirmed production delivery. Claiming credits the frozen reward once and answers with the approved claimed, already-claimed or not-available wording; another player's button and a busy profile are refused without a claim.
  - Verification: Isolated `node --test --test-concurrency=1 test/release-restart.test.js test/update-gift-snapshot.test.js test/update-gift-claim.test.js test/update-gift-claim-per-guild.test.js test/update-gift-news-claim.test.js test/game-updates.test.js` passed 31/31.
  - Result: Claims stay closed in production until the designated restart and the delivered post both exist.

- [~] Added the designated release restart
  - Date: 2026-12-30
  - File(s): `src/game/releaseRestart.js`, `src/index.js`, `docs/ENVIRONMENT.md`, `docs/FEATURE_ROLLOUT_ENVIRONMENT.md`, `README.md`, `test/release-restart.test.js`.
  - Checklist item(s): 1B assignment-based compensation; 1D restart snapshot.
  - Behavior impact: With `NOODLE_RELEASE_RESTART_UPDATE_ID` unset, startup does nothing new. When it names a configured update, startup waits for live profile locks from an older process to clear, then, before counting-reward recovery and Discord login, freezes that update's gift eligibility and, for `v0-7-1`, runs the seasonal compensation. Profiles that would fail the gift snapshot block only the gift. Failures are logged and never stop startup; later restarts reuse the frozen snapshot.
  - Verification: Covered by the 31/31 run above, including undesignated, invalid, blocked-writer, invalid-profile, repeated-restart and end-to-end claim cases.
  - Result: Not run against production. The operating procedure is in "Phase 1 review status" and `docs/ENVIRONMENT.md`.

- [~] Implemented the seasonal compensation campaign
  - Date: 2026-12-30
  - File(s): `src/game/seasonalCompensationCampaign.js`, `src/db/schema.sql`, `test/seasonal-compensation-campaign.test.js`, `test/seasonal-compensation-campaign-per-guild.test.js`.
  - Checklist item(s): 1B assignment-based compensation (Contract 1).
  - Behavior impact: Capture runs once, freezing the season occurrence and each current-occurrence `seasonal_shared_table` assignment by profile, instance and `assigned_at`, with aggregate skip reasons and no player identities in the summary. Processing completes each captured assignment exactly once in bounded transactions, queues the approved §3 notice only for newly completed quests, defers profiles with a live lock, classifies replaced, claimed, missing and changed-reward assignments, and rolls a batch back on a failed write so the next start retries it.
  - Verification: Isolated `node --test --test-concurrency=1 test/seasonal-compensation-campaign.test.js test/seasonal-compensation-campaign-per-guild.test.js test/seasonal-compensation-process.test.js test/seasonal-compensation-claim.test.js` passed 9/9, covering legacy-only profiles, reruns, rotation before a single full claim, locked deferral, injected write failure, per-guild storage and the ambiguity gate.
  - Result: Production assignment counts are unknown until the designated restart logs its summary.

- [~] Corrected the season-occurrence premise
  - Date: 2026-12-30
  - File(s): `src/game/seasons.js`, `src/game/takeout.js`, `src/game/quests.js`, `test/seasons-takeout-evidence.test.js`, this plan (Contract 1, Phase 0 findings).
  - Checklist item(s): 1B Takeout seasonal credit and assignment-based compensation.
  - Behavior impact: The maintainer confirmed production never overrode the season settings, so it uses the catalog default fixed-date seasons, not 28-day rolling seasons. `getSeasonOccurrence` now identifies fixed-date occurrences (this release: `fixed:winter:2026-12-01`), which gives automated Takeout serves and the compensation capture real occurrence evidence instead of treating every assignment as ambiguous.
  - Verification: Isolated `node --test --test-concurrency=1 test/seasons-takeout-evidence.test.js test/takeout.test.js test/quests.test.js` passed 30/30.
  - Result: The earlier "Updated Phase 0 season and response findings" verification that relied on a 28-day period is superseded.

- [~] Refreshed the branch onto main
  - Date: 2026-12-30
  - File(s): working tree; conflicts in five files including `src/db/index.js` and `src/commands/noodle.js`.
  - Checklist item(s): 1A refreshed-base review.
  - Behavior impact: The branch was fast-forwarded from `8955c61` to `origin/main` `2b3bac8` and the uncommitted Phase 1 work was reapplied on top, keeping main's market-economy hotfix behavior in the conflicting profile-read and multi-buy paths.
  - Verification: The full-suite result above was produced on this refreshed base.
  - Result: Pre-refresh safety copies remain in `stash@{0}` and `/workspaces/.noodle-wip-backups/` until this state is committed.

- [~] Revalidated current Phase 1 work
  - Date: 2026-12-30
  - Verification: In a fresh isolated copy, `npm test` passed 749/749. `npm run lint`, `npm run review:guard`, `npm run check:actions-pinned`, and `git diff --check` passed. The review guard also passed with all untracked source and test files included via a temporary Git index.
  - Result: Phase 1 remains open: seasonal evidence and capture, complete writer coordination and restart designation, and the 1E response/recovery inventory remain unfinished. Gift and seasonal campaigns remain disabled.

- [~] Coordinated administrative profile deletion
  - Date: 2026-12-30
  - File(s): `src/db/index.js`, `src/commands/noodle.js`, `test/dev-profile-safety.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: Administrative profile deletion verifies a unique user lease inside an immediate transaction and clears request-local as well as shared caches after deletion.
  - Verification: In an isolated copy, `node --test test/dev-profile-safety.test.js test/noodle-dev-admin.test.js test/db-player-schema.test.js` passed 23/23, including lost-lease rejection, rollback, and cache invalidation. `npm run lint` and `git diff --check` passed.
  - Result: The production restart barrier remains open.

- [~] Coordinated administrative global-profile repair
  - Date: 2026-12-30
  - File(s): `src/db/index.js`, `src/commands/noodle.js`, `test/dev-profile-safety.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: Global-profile repair reads and writes in one immediate transaction, verifies the administrative route's uniquely owned user lease, and invalidates cached profiles after commit.
  - Verification: In an isolated copy, `node --test test/dev-profile-safety.test.js test/noodle-dev-admin.test.js test/db-player-schema.test.js` passed 22/22, including a lost lease, injected rollback and stale cache. `npm run lint` and `git diff --check` passed.
  - Result: The production restart barrier remains open.

- [~] Hardened counting milestone profile persistence
  - Date: 2026-12-30
  - File(s): `src/game/countingRewards.js`, `src/index.js`, `test/counting-rewards.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: Counting rewards use fresh profile reads, immediate transactions and post-commit cache invalidation; live grants also verify their uniquely owned user lease inside the transaction. Startup recovery still has no cross-process writer barrier.
  - Verification: In an isolated copy, `node --test test/counting-rewards.test.js test/counting.test.js test/profile-lock-coordination.test.js` passed 22/22, including a lost lease, stale cache, injected rollback and replay. `npm run lint` and `git diff --check` passed.

- [~] Coordinated giveaway prize profile writes
  - Date: 2026-12-30
  - File(s): `src/jobs/weeklyGiveaways.js`, `test/giveaways.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: In-game giveaway awards use a unique checked user lease, fresh profile, immediate transaction and post-commit cache invalidation. An unsuccessful award-status update rolls back the prize instead of leaving a retryable duplicate.
  - Verification: In an isolated copy, `node --test test/giveaways.test.js test/webhook-profile-coordination.test.js test/profile-lock-coordination.test.js` passed 15/15, including held locks, stale cache, failed status updates, concurrent attempts and replay. `npm run lint` and `git diff --check` passed.
  - Result: Other profile writers and the production restart barrier remain open.

- [~] Revalidated social coordination changes
  - Date: 2026-12-30
  - Verification: Fresh isolated `npm test` passed 745/745. `npm run lint`, tracked-change `npm run review:guard`, `npm run check:actions-pinned`, and `git diff --check` passed.
  - Result: Phase 1 remains open; a green suite does not establish a production writer barrier or reconstruct historical season evidence.

- [~] Coordinated social component profile preparation
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: Social stats, profile and shared-order views prepare viewer profiles with the shared checked lock and fresh reads rather than creating or mutating cached profiles outside coordination. Existing profiles are not written solely to render a view.
  - Verification: In an isolated copy, `node --test test/profile-lock-coordination.test.js test/shared-order-solo-leader.test.js test/social-party-window.test.js test/social-blessing-window.test.js` passed 17/17, including busy locks and stale-cache checks for stats and profile. `npm run lint` and `git diff --check` passed.
  - Result: Other profile writers and the production restart barrier remain open.

- [~] Coordinated shared-order creation and member notices
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/shared-order-solo-leader.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination and 1E response safety.
  - Behavior impact: Creation now acknowledges first, validates the selected serving count against the displayed choices, takes checked member locks in a stable order, rechecks party membership and fresh recipe ownership, and commits the order and member notices together. Stale cached profiles cannot overwrite committed member state; unexpected errors are logged without exposing details.
  - Verification: In an isolated copy, `node --test test/shared-order-solo-leader.test.js test/shared-order-quest-progress.test.js test/social-party-window.test.js` passed 15/15, including invalid serving selections, failed acknowledgment, held member locks, injected rollback, stale cache and concurrent creation. `npm run lint` and `git diff --check` passed.
  - Result: Other uncoordinated writers and production snapshot exclusion remain open.

- [~] Coordinated shared-order contribution writers
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/shared-order-solo-leader.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination and 1E response safety.
  - Behavior impact: Modal and quantity contributions now validate and persist under unique checked user leases and immediate transactions using fresh profiles, with cache invalidation after commit. Quantity buttons acknowledge before writing; unexpected contribution failures are logged and show the approved generic error.
  - Verification: In an isolated copy, `node --test test/shared-order-solo-leader.test.js test/shared-order-quest-progress.test.js test/social-party-window.test.js` passed 14/14, including stale caches, injected rollback, failed acknowledgment and existing contribution rules. `npm run lint` and `git diff --check` passed.
  - Result: Uncoordinated writers and production snapshot exclusion remain open.

- [~] Revalidated current Phase 1 work
  - Date: 2026-12-30
  - Verification: Fresh isolated `npm test` passed 739/739. `npm run lint`, `npm run check:actions-pinned`, and `git diff --check` passed. `npm run review:guard` passed for tracked changes and separately for untracked source and test JavaScript staged in an isolated temporary index.
  - Result: Phase 1 remains open: seasonal evidence and capture, complete writer coordination and restart designation, and the 1E response/recovery inventory remain unfinished. Gift and seasonal campaigns remain disabled.

- [~] Corrected Quests slash-response test fixture
  - Date: 2026-12-30
  - File(s): `test/quests.test.js`.
  - Checklist item(s): 1E response safety verification.
  - Behavior impact: The Quests interaction fixture now identifies itself as a slash command, matching the response helper's explicit source-ownership check. Runtime behavior is unchanged.
  - Verification: The first isolated `npm test` run found this fixture mismatch (738/739 passed). After correction, isolated `node --test test/quests.test.js test/slash-interaction-response.test.js` passed 15/15; `npm run lint` and `git diff --check` passed.

- [~] Made shared-order cancellation refunds atomic
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/shared-order-quest-progress.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination and 1E response safety.
  - Behavior impact: Cancellation now acknowledges before writing, locks contributors in order, rechecks the party, order and contributions, and commits fresh-profile refunds with the cancellation in one immediate transaction. Retries cannot refund a cancelled order again; this does not establish a barrier against uncoordinated writers.
  - Verification: In an isolated copy, `node --test test/shared-order-quest-progress.test.js test/social-party-window.test.js test/profile-lock-coordination.test.js` passed 4/4, covering failed acknowledgment, held locks, stale cache, injected rollback, simultaneous cancellation and replay. `npm run lint` and `git diff --check` passed.

- [~] Coordinated party profile preparation
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: Party profile preparation now uses the checked, fresh-read player mutation transaction; party operations retain their existing separate user lock with a unique owner. Other writers and the production barrier remain uncoordinated.
  - Verification: In an isolated copy, `node --test test/profile-lock-coordination.test.js test/social-party-window.test.js test/social-tip-transaction.test.js test/social-blessing-window.test.js` passed 5/5, including held-lock and stale-cache party cases. `npm run lint` and `git diff --check` passed. Injected failures were logged as expected.

- [~] Coordinated social leaderboard and stats profile writes
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1D shared-profile writer coordination.
  - Behavior impact: Social leaderboard, global leaderboard and stats profile preparation now use the shared player lock, a fresh read and a checked immediate transaction. Busy profiles receive an actionable private response; unexpected leaderboard errors no longer expose internal error details.
  - Verification: In an isolated copy, `node --test test/profile-lock-coordination.test.js test/social-party-window.test.js test/social-blessing-window.test.js` passed 4/4, covering each route with a held lock and a stale cached profile. `npm run lint` and `git diff --check` passed. Injected failures were logged as expected.
  - Result: Party and other profile writers and the production writer barrier remain open.

- [~] Deferred social slash writes until acknowledgment
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/social-party-window.test.js`.
  - Checklist item(s): 1E social command response and mutation audit.
  - Behavior impact: Party, tip, visit, leaderboard, global leaderboard and stats defer before recording recent activity, creating profiles or updating kitchen state. A failed defer stops these writes and receives the existing private error path; private party results remain private.
  - Verification: In an isolated copy, `node --test test/social-party-window.test.js test/social-tip-transaction.test.js test/social-blessing-window.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js` passed 5/5, including failed acknowledgment for each slash route and unchanged profiles, parties and recent-user rows. `npm run lint` and `git diff --check` passed. Injected failures were logged as expected.
  - Result: Social profile writer coordination and the wider response audit remain open.

- [~] Surfaced shared-order completion acknowledgment failures
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/shared-order-quest-progress.test.js`.
  - Checklist item(s): 1E shared-order response and mutation audit.
  - Behavior impact: The completion button's own defer failure no longer silently returns. It reports the approved private error when possible, surfaces expired interactions, and avoids recording recent-user activity or completing the order before acknowledgment.
  - Verification: In an isolated copy, `node --test test/shared-order-quest-progress.test.js test/index-interaction-defer-regression.test.js test/social-ephemeral-v2-reply.test.js test/slash-interaction-response.test.js` passed 33/33. `npm run lint` and `git diff --check` passed. The injected defer failure was logged as expected.
  - Result: The wider response callsite matrix and Phase 1E exit remain open.

- [~] Stopped component processing after failed deferrals
  - Date: 2026-12-30
  - File(s): `src/infra/interactionErrorResponse.js`, `src/index.js`, `test/index-interaction-defer-regression.test.js`.
  - Checklist item(s): 1E component acknowledgement and error handling.
  - Behavior impact: A component whose update defer fails no longer reaches its state-changing handler unless it is already acknowledged. Non-expired failures attempt the approved private error; expired interactions are logged and stopped without another response attempt.
  - Verification: In an isolated copy, `node --test test/index-interaction-defer-regression.test.js test/slash-interaction-response.test.js test/social-ephemeral-v2-reply.test.js test/profile-lock-coordination.test.js` passed 34/34. `npm run lint` and `git diff --check` passed. Injected database and mocked webhook errors were logged as expected.
  - Result: The wider response callsite matrix and Phase 1E exit remain open.

- [~] Acknowledged staff and upgrades components before raw V2 fallback
  - Date: 2026-12-30
  - File(s): `src/infra/slashInteractionResponse.js`, `src/commands/noodleUpgrades.js`, `src/index.js`, `test/slash-interaction-response.test.js`.
  - Checklist item(s): 1E response helper and component dispatch audit.
  - Behavior impact: Staff and upgrades use one response helper; if an unacknowledged component rejects a V2 update, the helper defers the update before the raw source-message edit. Private results still use private replies or follow-ups, and acknowledgment or edit failures propagate for normal error handling.
  - Verification: In an isolated copy, `node --test test/slash-interaction-response.test.js test/index-interaction-defer-regression.test.js test/noodle-dev-admin.test.js test/profile-lock-coordination.test.js` passed 31/31. `npm run lint` and `git diff --check` passed. Injected database and mocked webhook errors were logged as expected.
  - Result: The wider response callsite matrix and Phase 1E exit remain open.

- [~] Preserved component source windows in shared private-response cleanup
  - Date: 2026-12-30
  - File(s): `src/infra/slashInteractionResponse.js`, `test/slash-interaction-response.test.js`.
  - Checklist item(s): 1E response helper and callsite audit.
  - Behavior impact: A private follow-up deletes a deferred public placeholder only when the interaction is explicitly a slash command. An acknowledged component's source window is retained; successful slash placeholder cleanup remains unchanged.
  - Verification: In an isolated copy, `node --test test/slash-interaction-response.test.js test/index-interaction-defer-regression.test.js test/noodle-dev-admin.test.js test/profile-lock-coordination.test.js` passed 29/29. `npm run lint` and `git diff --check` passed. Injected database and mocked webhook errors were logged as expected.
  - Result: The wider response callsite matrix and Phase 1E exit remain open.

- [~] Refreshed non-security dependency pull requests
  - Date: 2026-12-30
  - Checklist item(s): 1A refreshed-base dependency review.
  - Behavior impact: Updated the branches of #257 and #265-#267 from their base and merged #257. The worktree updates all three CodeQL actions together; no CodeQL pull request was merged.
  - Verification: Reviewed the refreshed diffs, verified the setup-node and CodeQL release tags against their pinned commits, and confirmed #257's Node 20/22/24 and CodeQL checks passed before its guarded merge. The refreshed CodeQL PRs' checks also passed individually, and `npm run check:actions-pinned` passed for the coordinated worktree change. #264 remains excluded because its lockfile proposes a minimatch downgrade.
  - Result: #257 merged as `2b3bac82f8f4fcc79d4b3b931eee502a35967ed3`. The combined CodeQL workflow still needs CI validation on its eventual PR; do not merge the three separate CodeQL PRs in isolation.

- [~] Recognized ready bowls for unaccepted board orders as recovery
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path inventory.
  - Behavior impact: Deadlock detection checks the real available board for an order that can pay coins for a ready bowl. It conservatively postpones rescue if the board exceeds the 2,000-order inspection bound; nonmatching or nonpaying orders do not count as recovery, and a verified nonmatching bowl no longer makes an unavailable seasonal recipe count as cookable.
  - Verification: In a fresh isolated copy, `node --test test/resilience.test.js test/rescue-board-integration.test.js test/cook-season-availability.test.js test/seasons-takeout-evidence.test.js` passed 47/47 and `npm test` passed 732/732. The integration case opens the actual board, accepts its matching order and serves the bowl without consuming rescue cooldown. `npm run lint`, `git diff --check`, and `npm run review:guard` for tracked changes passed; the guard also passed for untracked files staged in an isolated copy. Mocked webhook fallback errors were logged as expected.
  - Result: The wider immediate-recovery inventory and deferred-state copy remain open.

- [~] Matched ready-bowl recovery to the active Takeout counter
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path inventory.
  - Behavior impact: While an entitled Takeout shift makes the main board idle, recovery detection checks the counter menu and remaining counter orders instead of treating inaccessible main-board orders as immediately serveable.
  - Verification: In an isolated copy, `node --test test/resilience.test.js test/rescue-board-integration.test.js test/takeout.test.js` passed 66/66, including a real counter serve without consuming rescue cooldown, and `npm test` passed 733/733. `npm run lint`, `git diff --check` and the tracked-file `npm run review:guard` passed. Injected database and mocked webhook errors were logged as expected.
  - Result: The wider immediate-recovery inventory and deferred-state copy remain open.

- [~] Matched rescue and cook-menu checks to seasonal cook gates
  - Date: 2026-12-30
  - File(s): `src/game/seasons.js`, `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/seasons-takeout-evidence.test.js`.
  - Checklist item(s): 1E state-aware recovery and cook controls.
  - Behavior impact: When no prepared bowls exist, a recipe blocked by the current season or event no longer prevents deadlock detection. At this stage existing bowls remained conservatively protected without inspecting unaccepted board orders; the subsequent change above adds that inspection. The cook menu now applies both event and seasonal restrictions, matching the actual cook action.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/seasons-takeout-evidence.test.js test/cook-quest-progress.test.js test/rescue-board-integration.test.js` passed 45/45. `npm run lint` and `git diff --check` passed. Injected cook failures and mocked webhook fallback errors were logged as expected.
  - Result: The wider immediate-recovery inventory and deferred-state copy remain open.

- [~] Stopped social modal mutations after failed acknowledgments
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/social-tip-transaction.test.js`, `test/social-party-window.test.js`.
  - Checklist item(s): 1B tip integrity and 1E modal response audit.
  - Behavior impact: Social modal handlers stop before mutation if their initial private defer fails. Expired interactions surface the error; other failures attempt an approved private error response. Recent-user activity is also recorded only after acknowledgment.
  - Verification: `node --test --test-concurrency=1 test/social-party-window.test.js test/social-tip-transaction.test.js test/social-blessing-window.test.js test/social-ephemeral-v2-reply.test.js test/blessing-transaction.test.js` passed 18/18, including failed deferrals for both tip modals and a party creation modal. `npm test` passed 729/729 in a fresh isolated copy before the subsequent cook-gate change; `npm run lint` and `git diff --check` passed. Expected injected errors and mocked target failures were logged.
  - Result: The wider modal and cross-writer audits remain open.

- [~] Recognized achievements awaiting evaluation as recovery
  - Date: 2026-12-30
  - File(s): `src/game/achievements.js`, `src/game/resilience.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path inventory.
  - Behavior impact: A zero-coin player with an unclaimed coin achievement whose criteria are already met is no longer incorrectly treated as economically deadlocked before the normal achievement evaluation. The recovery check is read-only and respects claimed rewards and the tutorial restriction.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/achievements.test.js` passed 54/54; the new unit regression failed as expected against the prior implementation in an isolated copy. The integration case opens orders, observes the achievement unlock, and claims its 750 coins without consuming rescue cooldown. `npm test` passed 729/729 in a fresh isolated copy. `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard also passed on new files staged in an isolated copy. Mocked raw webhook fallback errors were logged as expected.
  - Result: The wider immediate-recovery audit and deferred-state copy remain open.

- [~] Coordinated tip transfers and quest credit
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `src/db/schema.sql`, `test/social-tip-transaction.test.js`, `test/db-migrations.test.js`.
  - Checklist item(s): 1B tip-player producer and shared-profile writer coordination.
  - Behavior impact: Slash and both modal tip routes now acquire ordered user locks, read fresh profiles, and atomically persist the transfer, quest progress, notice and durable interaction receipt. Replays verify their original request, return saved balances and do not transfer again. Existing unexpired slash idempotency records remain honored. Tip modals enforce their owner; unexpected persistence errors receive the approved generic private response and invalid balances are rejected.
  - Verification: `node --test --test-concurrency=1 test/social-tip-transaction.test.js test/social-party-window.test.js test/social-ephemeral-v2-reply.test.js test/social-blessing-window.test.js test/blessing-transaction.test.js test/db-migrations.test.js` passed 22/22; the subsequent expanded `node --test --test-concurrency=1 test/social-tip-transaction.test.js test/db-migrations.test.js test/social-party-window.test.js` passed 6/6. Tests cover each route, duplicate and concurrent interactions, mismatched replay, failed receiver writes and retry, response expiry after commit, invalid balances, insufficient funds, modal ownership and legacy slash replay. `npm test` passed 728/728 in a fresh isolated copy, and `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard also passed on new files staged in an isolated copy. Injected failures and mocked target errors were logged as expected.
  - Result: Tip writes are coordinated with other participating writers; this does not establish a barrier against uncoordinated or older writers. Other 1B/1D work remains open.

- [~] Routed private party-kick results through deferred-response handling
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/social-party-window.test.js`.
  - Checklist item(s): 1E social command response audit.
  - Behavior impact: A successful private kick result resolves an existing private slash defer directly, or sends a private follow-up before dismissing a public placeholder. A failed follow-up leaves the placeholder intact.
  - Verification: `node --test --test-concurrency=1 test/social-party-window.test.js test/social-ephemeral-v2-reply.test.js test/social-blessing-window.test.js` passed 16/16, including private and public defers and an expired follow-up. Expected injected errors and mocked target failures were logged.
  - Result: The wider response callsite matrix remains open.

- [~] Preserved flag-only private main-command responses
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/sell-quest-progress.test.js`.
  - Checklist item(s): 1E private slash and modal response audit.
  - Behavior impact: Main-command slash responses now use the shared visibility-aware sender; flag-only ephemeral payloads cannot be edited into a public deferred reply. A private modal result cannot overwrite its target window, and private response construction recognizes the ephemeral flag as well as the property.
  - Verification: `node --test --test-concurrency=1 test/noodle-dev-admin.test.js test/sell-quest-progress.test.js test/slash-interaction-response.test.js test/profile-modal-recovery.test.js test/index-interaction-defer-regression.test.js` passed 29/29 in an isolated copy, including cached flag-only V2 slash and modal cases and the existing initial-reply fallback. The new slash regression failed against the earlier routing. `npm test` passed 727/727 in a fresh isolated copy. `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard was also run successfully on untracked files staged in an isolated copy. Expected injected errors and mocked webhook-fallback messages were logged.
  - Result: The wider response callsite matrix remains open.

- [~] Avoided error copy on successful private social results
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/social-ephemeral-v2-reply.test.js`, `test/social-blessing-window.test.js`.
  - Checklist item(s): 1E social response and blessing-window audit.
  - Behavior impact: Private social results after a public slash or explicitly public modal defer are delivered before their temporary placeholder is dismissed. Modal update deferrals preserve the source, failed deliveries leave their placeholder, and cleanup failures are logged without reporting delivered results as failures.
  - Verification: `node --test --test-concurrency=1 test/social-ephemeral-v2-reply.test.js test/social-blessing-window.test.js test/blessing-transaction.test.js test/social-party-window.test.js` passed 17/17, including sequential blessings, source preservation, private visibility, delivery failure and cleanup failure. `npm run lint` and `git diff --check` passed; expected injected errors and mocked target failures were logged.
  - Result: The wider response callsite matrix remains open.

- [~] Avoided error copy on successful private slash results
  - Date: 2026-12-30
  - File(s): `src/infra/slashInteractionResponse.js`, `test/slash-interaction-response.test.js`, `test/quests.test.js`.
  - Checklist item(s): 1E shared command-response audit.
  - Behavior impact: Quest, staff and upgrade private results after a public defer are sent privately before their temporary placeholder is dismissed. No generic failure text is shown for a successful private result; failed follow-ups leave the placeholder for error handling, and cleanup failures are logged without misreporting a delivered result.
  - Verification: `node --test --test-concurrency=1 test/slash-interaction-response.test.js test/quests.test.js test/profile-lock-coordination.test.js test/index-interaction-defer-regression.test.js` passed 19/19 in an isolated copy. Tests cover private V2 fallback, prior public replies, expired follow-ups and cleanup failure. `npm run lint` and `git diff --check` passed; expected injected errors and mocked webhook-fallback messages were logged.
  - Result: The wider response callsite matrix remains open.

- [~] Recognized a ready sellable garden harvest
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path inventory.
  - Behavior impact: An unlocked, ready plot with a sellable harvest and room in inventory prevents a false deadlock classification; the check respects tutorial and plot limits and uses the actual garden capacity limiter for mixed-item yields.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/fishing-quest-progress.test.js test/garden-quest-progress.test.js` passed 42/42, including actual mixed harvest and sale, unavailable harvest and capacity cases, and quest rollback. `npm run lint` and `git diff --check` passed. Expected injected errors and mocked webhook-fallback messages were logged.
  - Result: The deferred notice is still disabled while remaining recovery paths and controls are audited.

- [~] Recognized a ready fishing-and-sale recovery path
  - Date: 2026-12-30
  - File(s): `src/game/fishing.js`, `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path inventory.
  - Behavior impact: A player who can immediately catch a sellable fish with available category and stack capacity is not classified as economically deadlocked. The check respects the fishing unlock, tutorial, actual cooldown reductions, catch bonuses, content availability and a conservative pity-case restriction; it shares the cooldown calculation with the fishing menu and action.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/fishing-quest-progress.test.js` passed 40/40, including an actual catch and sale without consuming rescue cooldown, unlock/cooldown/capacity cases and fishing rollback. `npm run lint` and `git diff --check` passed. Expected injected errors and mocked webhook-fallback messages were logged.
  - Result: The deferred notice is still disabled while other possible recovery paths and state-aware controls are audited.

- [x] Documented existing environment switches referenced by tests
  - Date: 2026-12-30
  - File(s): `README.md`, `docs/ENVIRONMENT.md`.
  - Checklist item(s): Phase 1 verification and profile identity.
  - Behavior impact: None; the README now names the existing V2, profile-storage and telemetry switches, and the environment guide warns that changing profile storage mode requires reconciliation.
  - Verification: `npm run review:guard` passed on tracked changes and, separately, on newly added files staged in an isolated copy. `git diff --check` passed.

- [~] Preserved public placeholders until private delivery succeeds
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/sell-quest-progress.test.js`.
  - Checklist item(s): 1E command-window response audit.
  - Behavior impact: A publicly deferred main-command response is dismissed only after its private follow-up succeeds, including the Discord v13 raw V2 fallback. A failed private delivery leaves the placeholder available to error handling; already answered public messages are never dismissed by this path.
  - Verification: `node --test --test-concurrency=1 test/sell-quest-progress.test.js test/slash-interaction-response.test.js test/profile-modal-recovery.test.js test/index-interaction-defer-regression.test.js` passed 13/13, including follow-up failure, raw fallback and private visibility. `npm test` passed 722/722 in an isolated copy with a separate database. `npm run lint`, `npm run review:guard`, and `git diff --check` passed on tracked changes; the guard excludes untracked files, which were checked separately as recorded above. Expected injected errors and mocked webhook-fallback messages were logged.
  - Result: This resolves the main-command temporary-placeholder ordering case; the broader callsite matrix and rescue audit remain open.

- [~] Rechecked remaining dependency pull requests
  - Date: 2026-12-30
  - Checklist item(s): 1A refreshed-base review.
  - Behavior impact: None; no pull request was changed or merged.
  - Verification: `gh pr list` reported #257 and #265–#267 behind the current `main`; #264 is clean but its diff changes `minimatch` from 11.0.31 to 11.0.28. Reported checks completed successfully apart from skipped/neutral checks.
  - Result: The behind branches require refreshed-base review and #264 must not be merged as-is with the downgrade. Production merges remain subject to release gates.

- [~] Added disabled seasonal assignment completion primitive
  - Date: 2026-12-30
  - File(s): `src/game/quests.js`, `src/game/questCompensation.js`, `test/seasonal-compensation-process.test.js`.
  - Checklist item(s): 1B assignment-based seasonal compensation.
  - Behavior impact: An unconnected synchronous helper validates a captured assignment's identity and saved reward, classifies missing/completed/claimed/replayed instances, and completes an eligible incomplete instance using the same bookkeeping as ordinary quest progress. Invalid players, captured rewards, timestamps, bookkeeping or conflicting state fail explicitly before mutation.
  - Verification: `node --test --test-concurrency=1 test/seasonal-compensation-process.test.js test/seasonal-compensation-claim.test.js test/quests.test.js test/takeout.test.js` passed 31/31, including repeat completion, pre-completed/claimed state, changed reward, stale identity, invalid player and bookkeeping. Expected injected errors and mocked webhook-fallback messages were logged. `npm run lint` and `git diff --check` passed.
  - Result: The helper is not a campaign or snapshot and is not connected to production. It still requires authoritative occurrence capture, durable transactional markers and notice processing, coordination with all writers, and the designated-restart barrier before use.

- [~] Added blessing retry control for inaccessible sources
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/social-blessing-window.test.js`.
  - Checklist item(s): 1E blessing recovery.
  - Behavior impact: Rejected component blessings include the existing owner-restricted Bless control in their private response. Players can reopen the recipient picker even if the original source is inaccessible; expired interactions still cannot receive a response.
  - Verification: `node --test --test-concurrency=1 test/social-blessing-window.test.js test/blessing-transaction.test.js test/social-ephemeral-v2-reply.test.js test/social-party-window.test.js` passed 16/16, including an active-blessing rejection with an inaccessible source, reopening the picker, and blessing a different recipient while that private source remains inaccessible. Expected mocked target failures and injected errors were logged.
  - Result: The wider 1E response and rescue audits remain open.

- [~] Hardened blessing interaction recovery
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/blessing-transaction.test.js`, `test/social-blessing-window.test.js`, `test/social-ephemeral-v2-reply.test.js`.
  - Checklist item(s): 1B/1E blessing integrity and interaction recovery.
  - Behavior impact: Private modal deferrals are resolved in their own response, while modal update deferrals preserve the source and use a private follow-up. Blessing modal ownership is checked and failed deferrals stop before granting. Unexpected errors no longer expose internal exception text, and a notice-preparation failure after a committed slash blessing is handled separately from a failed grant.
  - Verification: `node --test --test-concurrency=1 test/social-blessing-window.test.js test/blessing-transaction.test.js test/social-ephemeral-v2-reply.test.js test/social-party-window.test.js` passed 16/16, including active/cooldown rejection followed by another target, slash/modal/picker routes, mismatched owner, failed deferrals, inaccessible source, unknown interactions, lock contention, post-commit notice failure and durable replay. Expected injected errors and mocked target failures were logged. `npm run lint` and `git diff --check` passed.
  - Result: A rejected blessing with an inaccessible source still needs a reliable reopen route; expired interactions cannot deliver one. The public-placeholder and broader 1E response audits remain open.

- [~] Added exact gift ingredient-capacity policy
  - Date: 2026-12-30
  - File(s): `src/game/inventory.js`, `src/commands/noodle.js`, `src/game/updateGiftClaim.js`, `test/update-gift-claim.test.js`.
  - Checklist item(s): 1D item-capacity integration.
  - Behavior impact: Normal gameplay and the disabled gift capacity helper share the same category classification, accumulated inventory counts and upgraded category limits. A whole gift must fit without displacing ingredients; invalid inventory or capacity data fails explicitly. The helper uses the same combined upgrade and staff effects as the main command.
  - Verification: `node --test --test-concurrency=1 test/update-gift-claim.test.js test/prep-chef-quest-progress.test.js test/fishing-quest-progress.test.js test/kitchen-quest-progress.test.js test/inventory.test.js` passed 33/33; it covers combined gift quantities, protein classification, pantry and protein upgrades, malformed inventory, blocked claim and successful retry. Expected injected errors and mocked webhook-fallback messages were logged. `npm run lint` and `git diff --check` passed.
  - Result: The checked capacity helper is available for the eventual News claim caller; that route, designated restart and production writer barrier remain unconnected and claims remain disabled.

- [~] Corrected disabled gift item-capacity application
  - Date: 2026-12-30
  - File(s): `src/game/updateGiftClaim.js`, `test/update-gift-claim.test.js`.
  - Checklist item(s): 1D item-capacity and atomic gift claims.
  - Behavior impact: After the required caller-supplied whole-gift capacity check succeeds, the disabled claim primitive applies each validated item quantity using safe-integer checks instead of imposing an unrelated per-item stack cap. A rejected capacity check leaves the gift unclaimed, and a non-boolean or asynchronous capacity result fails explicitly.
  - Verification: `node --test --test-concurrency=1 test/update-gift-claim.test.js test/update-gift-claim-per-guild.test.js test/update-gift-snapshot.test.js test/game-updates.test.js` passed 26/26, including the boundary above the unrelated stack cap, failed or asynchronous capacity checks, rollback and duplicate claims.
  - Result: A real category-capacity callback, News integration, designated restart and production writer barrier remain required; claims remain disabled.

- [~] Tested seasonal Takeout evidence boundaries
  - Date: 2026-12-30
  - File(s): `test/takeout.test.js`, `test/seasons-takeout-evidence.test.js`.
  - Checklist item(s): 1B chronological Takeout quest credit and occurrence evidence.
  - Behavior impact: No gameplay behavior changed. Regression coverage checks that repeated season labels and current configuration or event overrides do not establish historical occurrences, and that unavailable historical seasonal evidence does not award seasonal credit.
  - Verification: `node --test --test-concurrency=1 test/takeout.test.js test/seasons-takeout-evidence.test.js` passed 23/23 in an isolated copy; expected injected errors were logged. `npm run lint`, `npm run review:guard` and `git diff --check` passed during the focused verification.
  - Result: Seasonal Takeout credit still requires durable assignment windows, effective-season history, historical recipe classification and coordinated production wiring; unproven historical credit remains excluded.

- [~] Tested concurrent multi-step cooking retries
  - Date: 2026-12-30
  - File(s): `test/cook-quest-progress.test.js`.
  - Checklist item(s): 1B committed cooking quest credit and replay safety.
  - Behavior impact: No gameplay behavior changed. The regression overlaps distinct final interactions for one cooking run, accepts only the expected lock-busy rejection, retries, and checks both recipe records, inventory consumption and quest credit.
  - Verification: `node --test --test-concurrency=1 test/cook-quest-progress.test.js test/cook-flow-v2.test.js test/scene-routing-v2.test.js test/scene-state-v2.test.js` passed 52/52. Expected injected errors and mocked webhook-fallback messages were logged.
  - Result: The test covers this in-process overlap; it does not establish a cross-process writer barrier.

- [~] Coordinated social-command persistent notice writes
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/profile-lock-coordination.test.js`, `test/blessing-transaction.test.js`.
  - Checklist item(s): 1B/1E shared profile-writer and notice integrity.
  - Behavior impact: Social response preparation transitions notice queues using a fresh profile, checked unique player lease and immediate transaction. A busy profile retains the notice and logs deferred delivery; write failures propagate. Payload conversion remains synchronous and does not repeat notice processing during routing.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/blessing-transaction.test.js test/social-ephemeral-v2-reply.test.js test/social-party-window.test.js test/shared-order-quest-progress.test.js test/components-v2.test.js` passed 48/48, including contention, injected notice-write rollback, stale-cache preservation and subsequent delivery. Expected injected errors and contention warnings were logged. `npm test` passed 711/711 in an isolated copy; `npm run lint`, `npm run review:guard` and `git diff --check` passed. The guard does not scan untracked files.
  - Result: A response prepared while its player lease is already held defers its notice until a later response. Other profile writers and the startup writer barrier remain open.

- [~] Coordinated main-command persistent notice writes
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1E shared profile-writer and notice integrity.
  - Behavior impact: Main-command notice queue transitions use a fresh profile, checked unique player lease and immediate transaction. A busy profile leaves the notice queued and logs deferred delivery without disguising an already committed game action as a failure. The Start response is rendered after its earlier player lock is released to avoid nested lock acquisition. Database failures propagate.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js` passed 2/2, including contention before notice processing, an injected notice-write failure, unchanged queued notice and successful subsequent Start delivery. Expected injected errors and the contention warning were logged.
  - Result: Social notice handling and other profile writers still require coordination; this is not a startup writer barrier.

- [~] Preserved explicitly marked seasonal compensation rewards
  - Date: 2026-12-30
  - File(s): `src/game/questCompensation.js`, `src/game/quests.js`, `src/game/resilience.js`, `src/commands/noodle.js`, `test/seasonal-compensation-claim.test.js`.
  - Checklist item(s): 1B rotation-safe seasonal compensation claims.
  - Behavior impact: An explicitly marked, completed Seasonal Supper Rush assignment retains its full validated saved reward when a season rotates or seasonal quests are disabled or trimmed. Both existing Quests claim routes, menu availability and rescue detection recognize the preserved assignment. Assignment identity includes campaign, occurrence, instance and original assignment time; invalid or duplicate records fail explicitly. Already-claimed and unrelated seasonal quests retain their existing handling.
  - Verification: `node --test --test-concurrency=1 test/seasonal-compensation-claim.test.js test/resilience.test.js test/rescue-board-integration.test.js test/takeout.test.js` passed 60/60; the focused seasonal test was rerun after tightening its injected reward-write failure and passed 1/1. Tests cover claim before and after rotation using both routes, concurrent claims and retry, reward-write rollback, full coins/SXP/REP and level-up effects, recurring season labels, disabled seasonal quests, malformed rewards and duplicate identities. Expected injected errors and mocked webhook-fallback messages were logged. `npm run lint` and `git diff --check` passed.
  - Result: No production code creates the marker or activates compensation. Designated-restart capture, authoritative occurrence evidence, durable campaign/notice processing, writer coordination and release gates remain required.

- [~] Preserved already-answered public slash responses
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/sell-quest-progress.test.js`.
  - Checklist item(s): 1E command-window response audit.
  - Behavior impact: A private main-command result after an existing public reply is sent as a private follow-up without deleting that reply. Failures dismissing an unresolved deferred placeholder are logged.
  - Verification: `node --test --test-concurrency=1 test/sell-quest-progress.test.js test/slash-interaction-response.test.js test/profile-modal-recovery.test.js test/index-interaction-defer-regression.test.js` passed 13/13, including the actual empty-sell command on an already-replied public interaction. Expected injected errors and mocked response failures were logged. `npm run lint` and `git diff --check` passed.
  - Result at the time: The unresolved public-defer path still deleted its temporary placeholder before the private follow-up; the later placeholder-ordering entry addresses that case.

- [~] Coordinated multi-step cooking retries
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/cook-quest-progress.test.js`.
  - Checklist item(s): 1B committed cooking and quest-producer integrity.
  - Behavior impact: Each V2 cooking run carries a unique identity across turns. Its first completed-turn performance is frozen, and each recipe commits its own replay-protected result and summary effects. Retrying after a partial failure resumes without cooking an earlier recipe twice or changing the frozen score; a step error is delivered privately rather than reported as a successful completed run. Old in-memory scenes without a run identity must be reopened.
  - Verification: `node --test --test-concurrency=1 test/cook-quest-progress.test.js test/cook-flow-v2.test.js test/scene-routing-v2.test.js test/scene-state-v2.test.js test/sell-quest-progress.test.js` passed 54/54. Tests cover two recipes, a failure after the first commit, retry with a different final action, repeated completion, frozen score, summary quantities and run identity across turns. An isolated `npm test` passed 710/710. Expected injected errors and mocked webhook-fallback messages were logged. `npm run lint` and `git diff --check` passed.
  - Result: The wider player-writer audit and compensation gates remain open.

- [~] Added replay protection to direct cooking
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/cook-quest-progress.test.js`.
  - Checklist item(s): 1B committed cooking and quest-producer integrity.
  - Behavior impact: Direct single-recipe cook actions record their interaction result in the same checked transaction as ingredients, bowls and quest credit. Replays cannot cook twice after response-cache expiry; recipe pickers and silent multi-step minigame calls retain their existing handling.
  - Verification: `node --test --test-concurrency=1 test/cook-quest-progress.test.js test/sell-quest-progress.test.js` passed 3/3, covering rollback and retry after a ledger failure, replay after response-cache deletion, and a distinct successful interaction. Expected injected errors and mocked webhook-fallback messages were logged. `npm run lint` and `git diff --check` passed.
  - Result at this step: Silent multi-step cooking required a distinct per-step replay and result-aggregation design, implemented in the later entry above.

- [~] Added durable replay protection to manual serving
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/sell-quest-progress.test.js`.
  - Checklist item(s): 1B committed serving and quest-producer integrity.
  - Behavior impact: Manual serving and its quest credit share the existing checked transaction with a durable interaction result. A repeated interaction cannot serve a newly available order after the temporary response cache expires; a separate interaction can serve it normally.
  - Verification: `node --test --test-concurrency=1 test/sell-quest-progress.test.js test/shared-order-quest-progress.test.js test/takeout.test.js` passed 24/24. Tests include rollback and retry after an injected ledger failure, replay after the response cache is cleared, and a distinct successful interaction; expected injected errors and mocked webhook-fallback messages were logged.
  - Result: Multi-step cooking and other uncoordinated writers still require separate auditing; seasonal compensation remains disabled.

- [~] Recognized per-guild vote recovery on the claim target
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path inventory.
  - Behavior impact: A pending vote reward prevents a false rescue in per-guild mode when the current profile is the same profile the vote-claim route would target. A pending reward in a different profile is not assumed to be usable by the current one.
  - Verification: `node --test --test-concurrency=1 test/rescue-board-integration.test.js test/resilience.test.js` passed 38/38, including actual claim on the local target and exclusion when another guild is the claim target. A fresh isolated `npm test` passed 710/710. `npm run lint`, `git diff --check`, and `npm run review:guard` passed; the guard excludes untracked files. Expected mocked webhook-fallback logging was observed.
  - Result: The rest of the recovery-path inventory, state-aware controls, and command-window matrix remain open.

- [~] Coordinated multi-buy purchases and quest credit
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/prep-chef-quest-progress.test.js`.
  - Checklist item(s): 1B purchase/quest-producer integrity.
  - Behavior impact: Multi-buy uses a unique checked player lease, fresh profile and market state, and an immediate transaction for inventory, cost, stock, quest credit and the durable interaction result. A repeated interaction cannot purchase again after the short-lived response cache expires.
  - Verification: `node --test --test-concurrency=1 test/prep-chef-quest-progress.test.js test/fishing-quest-progress.test.js test/kitchen-quest-progress.test.js` passed 3/3, covering exact cost, quantities, stale cached profile, expired lease, rollback and retry after an injected ledger failure, and replay after deleting the response cache. An isolated `npm test` passed 709/709. Expected injected errors and mocked webhook-fallback messages were logged. `npm run lint`, `git diff --check`, and `npm run review:guard` passed; the review guard does not scan untracked files.
  - Result: The remaining writer, seasonal compensation and release gates are still open.

- [~] Corrected and replay-protected single-item purchases
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/prep-chef-quest-progress.test.js`.
  - Checklist item(s): 1B purchase/quest-producer integrity.
  - Behavior impact: Single-item buys add the accepted quantity once, rather than adding requested items and then adding the purchased quantity a second time. Capacity-limited buys add, charge, decrement stock and credit quests for the same actual quantity. Repeated interactions reuse the durable producer result.
  - Verification: `node --test --test-concurrency=1 test/prep-chef-quest-progress.test.js test/fishing-quest-progress.test.js test/kitchen-quest-progress.test.js` passed 3/3, including exact inventory, price, stock and quest quantities for full and partially limited buys and a repeated interaction. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The remaining writer, seasonal compensation and release gates are still open.

- [~] Added replay protection for fishing quest producers
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/fishing-quest-progress.test.js`.
  - Checklist item(s): 1B quest-producer coordination.
  - Behavior impact: Fishing actions now record their result in the existing durable quest-producer ledger within the same checked transaction as catch inventory and quest progress. A repeated interaction cannot catch or credit another fish even after its cooldown expires.
  - Verification: `node --test --test-concurrency=1 test/fishing-quest-progress.test.js test/kitchen-quest-progress.test.js` passed 2/2, including injected ledger rollback, repeat delivery and a separate subsequent catch. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: Other uncoordinated writers, seasonal compensation and the production writer barrier remain open.

- [~] Coordinated kitchen collection and quest credit
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/kitchen-quest-progress.test.js`.
  - Checklist item(s): 1B quest-producer and profile-writer coordination.
  - Behavior impact: Kitchen view, start and collection now use a checked player lease, fresh reads and an immediate transaction. Starts and collections record their interaction result in the durable producer ledger alongside inventory, batch, server and quest updates; retries cannot start or collect twice.
  - Verification: `node --test --test-concurrency=1 test/kitchen-quest-progress.test.js test/garden-kitchen-achievement-metrics.test.js test/rescue-board-integration.test.js test/components-v2.test.js` passed 37/37, covering ledger failure rollback, expired lease, multiple collected batches, retry after newly ready stock and duplicate starts. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: Other uncoordinated writers, seasonal compensation and the production writer barrier remain open.

- [~] Preserved order content when displaying rescue notices
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E rescue and player-window preservation.
  - Behavior impact: Rescue and catch-up embeds are composed alongside existing native menu content instead of replacing it; prebuilt Components V2 menus retain their controls and receive the notices as containers.
  - Verification: `node --test --test-concurrency=1 test/rescue-board-integration.test.js test/resilience.test.js test/components-v2.test.js test/profile-lock-coordination.test.js` passed 72/72. Integration checks both legacy-shaped and prebuilt V2 order boards, rescue text, and enabled Accept navigation after refresh. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The deferred notice, complete state-aware controls and broader response audit remain open.

- [~] Recognized global-profile vote rewards during rescue checks
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path audit.
  - Behavior impact: Outside the forced tutorial, a pending vote reward on the global profile prevents a false rescue; per-guild vote routing remains conservative because the claim may pay a different profile.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/profile-lock-coordination.test.js` passed 39/39, including an orders-to-vote-claim integration. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: Per-guild vote targeting, deferred notice and state-aware controls remain open.

- [~] Recognized usable completed quest rewards during rescue checks
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path audit.
  - Behavior impact: Outside the forced tutorial, a completed and unclaimed active quest with a coin reward prevents a false rescue; incomplete, claimed and non-coin rewards do not. The production check runs after normal quest rotation.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/profile-lock-coordination.test.js` passed 38/38, including an orders-to-quest-claim integration. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The deferred notice remains disabled until all immediate recovery paths and controls are audited.

- [~] Recognized usable achievement rewards during rescue checks
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path audit.
  - Behavior impact: Outside the forced tutorial, a saved unlocked, unclaimed achievement with a current coin reward prevents a false rescue; claimed, removed, locked and non-coin rewards do not.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/profile-lock-coordination.test.js` passed 37/37, including an orders-to-achievement-claim integration. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The deferred notice remains disabled until all immediate recovery paths and controls are audited.

- [~] Recognized usable daily rewards during rescue checks
  - Date: 2026-12-30
  - File(s): `src/game/daily.js`, `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E immediate recovery-path audit.
  - Behavior impact: Outside the forced tutorial, a currently claimable daily reward that actually grants coins prevents a false rescue and preserves the rescue cooldown. Detection shares the claim's streak calculation and respects already-claimed and zero-coin rewards.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/rescue-board-integration.test.js test/profile-lock-coordination.test.js` passed 36/36, including an orders-to-daily-claim integration and a streak-bonus-only reward. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The deferred notice remains disabled until all immediate recovery paths and controls are audited.

- [~] Coordinated achievement view persistence
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1D profile writer coordination; 1E achievement reward recovery-path audit.
  - Behavior impact: Opening Achievements now evaluates and saves unlocks under the checked fresh-profile transaction without invoking unrelated quest or order progression.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/achievements.test.js test/achievement-button-state.test.js` passed 16/16, including an injected achievement-view write failure followed by a successful retry. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The wider writer barrier and remaining recovery paths remain open.

- [~] Coordinated achievement reward claims
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1D profile writer coordination; 1E achievement reward recovery-path audit.
  - Behavior impact: Both achievement claim controls now use the shared fresh-profile transaction and checked player lease; failed writes or expired leases do not grant the reward or consume its claim.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/achievements.test.js test/achievement-button-state.test.js` passed 16/16, including expired locks, injected database failures, success and repeat claims for both controls. Expected injected errors and test interaction webhook fallbacks were logged. `npm run lint` and `git diff --check` passed.
  - Result: The wider writer barrier and remaining recovery paths remain open.

- [~] Coordinated News read-marker persistence
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/profile-lock-coordination.test.js`.
  - Checklist item(s): 1B/1D profile writer coordination before the News claim flow.
  - Behavior impact: Marking News as seen now reads and saves the profile under the shared player lock instead of writing a potentially stale cached profile over newer rewards or progress.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/news-version-semantics.test.js` passed 12/12, including stale-cache and lock-contention News interactions; the injected vote failure was logged as expected. The lock-contention regression failed against the original uncoordinated News write in an isolated copy. `npm run lint`, `git diff --check`, and `npm run review:guard` passed; the guard excludes untracked files. A refreshed isolated `npm test` run passed 703/703, including the gift revocation tests.
  - Result: Other profile writers, the claim flow and production snapshot coordination remain open.

- [~] Kept deleted profiles from reusing frozen gift eligibility
  - Date: 2026-12-30
  - File(s): `src/db/schema.sql`, `src/game/updateGiftClaim.js`, `test/update-gift-claim.test.js`, `test/update-gift-snapshot.test.js`.
  - Checklist item(s): 1D profile eligibility and restart boundaries.
  - Behavior impact: Deleting an eligible profile records an immutable revocation, so recreating it cannot reuse its earlier snapshot. Global-mode deletion conservatively revokes the user if any associated profile row is removed; this may require reconciliation rather than guessing which remaining legacy row is authoritative. Legacy-only profiles that remain intact can still materialize their existing global profile and claim once.
  - Verification: `node --test --test-concurrency=1 test/update-gift-snapshot.test.js test/update-gift-claim.test.js test/update-gift-claim-per-guild.test.js test/db-migrations.test.js test/db-player-schema.test.js test/game-updates.test.js` passed 32/32. The prior isolated `npm test` run passed 701/701 before the revocation change. `npm run lint` and `git diff --check` passed.
  - Result: The capture and claim primitives remain unconnected. Production writer coordination, reconciliation, startup designation, item capacity and the News route remain open.

- [~] Added guarded update-gift snapshot primitives
  - Date: 2026-12-30
  - File(s): `src/game/updateGiftSnapshot.js`, `src/db/schema.sql`, `src/db/migrations.js`, `test/update-gift-snapshot.test.js`, `test/update-gift-claim-per-guild.test.js`, `test/db-migrations.test.js`.
  - Checklist item(s): 1D designated-restart eligibility capture and restart safety.
  - Behavior impact: The unconnected snapshot primitive records a durable capture owner before scanning bounded pages, uses fresh profile resolution for global/legacy identities, captures per-guild identities separately, freezes snapshot metadata and reward configuration, and refuses a later automatic retry after incomplete or failed capture. Invalid identities, lost writer barriers and mode changes fail closed. Existing databases acquire the new metadata and guards.
  - Verification: `node --test --test-concurrency=1 test/update-gift-snapshot.test.js test/update-gift-claim.test.js test/update-gift-claim-per-guild.test.js test/db-migrations.test.js test/game-updates.test.js` passed 27/27, including global and legacy-only profiles, per-guild isolation, page boundaries, lost barriers, failed capture and immutable state. `npm run lint` and `git diff --check` passed.
  - Result: The barrier used in these tests is a fixture, not evidence that production writers are coordinated. Neither primitive is connected to startup or News. Actual writer exclusion, cutoff designation, recovery/backup proof, capacity integration and release gates remain open; claims stay disabled.

- [~] Hardened update-gift snapshot and delivery evidence
  - Date: 2026-12-30
  - File(s): `src/db/schema.sql`, `src/game/updateGiftClaim.js`, `test/update-gift-claim.test.js`, `test/update-gift-claim-per-guild.test.js`.
  - Checklist item(s): 1D immutable eligibility and global claims; confirmed production-delivery gate.
  - Behavior impact: Eligibility is writable only while a snapshot is capturing, completed or failed snapshots cannot be silently rearmed, and claim rows cannot be changed or deleted. Before crediting a gift, the disabled claim primitive verifies the sent production schedule, message ID, update ID and frozen reward; canary delivery cannot satisfy it. Per-guild eligibility is checked for the claiming profile while the claim key remains global.
  - Verification: `node --test --test-concurrency=1 test/update-gift-claim.test.js test/update-gift-claim-per-guild.test.js test/db-migrations.test.js test/game-updates.test.js` passed 20/20. `npm run lint` and `git diff --check` passed.
  - Result: The capture process, restart cutoff, cross-writer safety, item-capacity integration and News route remain unimplemented; do not activate claims.

- [~] Added disabled update-gift claim primitives
  - Date: 2026-12-30
  - File(s): `src/db/schema.sql`, `src/db/migrations.js`, `src/game/updateGiftCampaign.js`, `src/game/updateGiftClaim.js`, `src/jobs/gameUpdates.js`, `src/infra/locks.js`, `src/commands/noodleSocial.js`, `test/update-gift-claim.test.js`, `test/db-migrations.test.js`.
  - Checklist item(s): 1D global claim ledger and atomic reward application.
  - Behavior impact: Added separate eligibility and global user/update claim tables and an unconnected claim primitive that requires a completed mode-matching snapshot and production delivery evidence. Profile rewards and the claim marker share a transaction; concurrent attempts retry the existing profile lock and return an already-claimed result after a successful grant. Item grants require a caller-supplied capacity check and fail without consuming the gift if inventory is full. Existing social lock retries use the same extracted helper.
  - Verification: `node --test --test-concurrency=1 test/update-gift-claim.test.js test/db-migrations.test.js test/game-updates.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js` passed 21/21, including both gates, concurrent claims, inventory refusal and injected ledger rollback. Expected social target-edit failures were logged by fixtures. `npm run lint` and `git diff --check` passed.
  - Result: The designated-restart snapshot, trustworthy cross-writer coordination, production-readiness checks and News claim flow are not implemented. Claims remain disabled and the primitive must not be exposed until all gates and item-capacity integration are verified.

- [~] Recognized a cookable temporary recovery recipe
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `test/resilience.test.js`.
  - Checklist item(s): 1E audit of immediate recovery paths.
  - Behavior impact: Deadlock detection now uses the existing permanent-and-temporary recipe list, so an already granted, cookable fallback is not classified as a deadlock.
  - Verification: `node --test --test-concurrency=1 test/rescue-board-integration.test.js test/resilience.test.js` passed 33/33. `npm test` passed 690/690 in an isolated workspace copy. `npm run lint` and `git diff --check` passed.
  - Result: Deferred-state player messaging and controls, other immediate recovery routes and the complete 1E exit remain open.

- [~] Deferred a subset of exhausted-board rescues
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `src/commands/noodle.js`, `test/resilience.test.js`, `test/rescue-board-integration.test.js`.
  - Checklist item(s): 1E depleted-board rescue and cooldown protection.
  - Behavior impact: A deadlocked player with a fully served board, no accepted order, no active tutorial and no active Takeout shift does not receive an unusable fallback recipe or spend the rescue cooldown. The check is repeated after the board is refreshed; House 24/7's expanded board and tutorial, accepted-order and active-Takeout paths remain eligible for normal evaluation.
  - Verification: `node --test --test-concurrency=1 test/rescue-board-integration.test.js test/resilience.test.js` passed 32/32, including persisted command-level board refresh, tutorial, accepted-order, active-Takeout and House 24/7 cases. An isolated `npm test` run passed 688/688 before the integration test was added. `npm run lint` and `git diff --check` passed.
  - Result: Deferred-state player messaging and controls, other immediate recovery routes and the complete 1E exit remain open.

- [~] Avoided a false rescue when Takeout earnings are claimable
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `test/resilience.test.js`.
  - Checklist item(s): 1E audit of immediate recovery paths.
  - Behavior impact: Positive unclaimed Takeout earnings prevent deadlock detection from granting temporary rescue access or consuming its cooldown. The existing Takeout claim route permits grace access to unclaimed earnings even when Takeout is disabled.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js` passed 29/29. `npm run lint` and `git diff --check` passed; inspected the Takeout claim and grace-access routes.
  - Result: The wider rescue-path audit, depleted-board deferral and Phase 1 remain open.

- [~] Avoided a false rescue for cookable recipes with optional ingredients
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `test/resilience.test.js`.
  - Checklist item(s): 1E audit of immediate recovery paths.
  - Behavior impact: Missing optional recipe ingredients no longer make an otherwise cookable recipe appear deadlocked or consume a rescue cooldown. Missing required ingredients still block cooking.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js` passed 28/28. `npm run lint` and `git diff --check` passed. Swept `detectDeadlock` and `applyResilienceMechanics` callsites.
  - Result: The wider rescue-path audit, depleted-board deferral and Phase 1 remain open.

- [~] Preserved social response privacy and revalidated the current changes
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/social-ephemeral-v2-reply.test.js`.
  - Checklist item(s): 1E response audit for private Components V2 and expired public placeholders.
  - Behavior impact: Flag-only ephemeral social responses remain private; an expired public slash placeholder propagates its delivery error without attempting a second send.
  - Verification: `npm test` passed 684/684 in an isolated workspace copy after these changes. `npm run lint`, `npm run review:guard` and `git diff --check` passed in the working tree; the guard excludes untracked files.
  - Result: The wider response audit, rescue and the other Phase 1 contracts remain open.

- [~] Hardened private component fallbacks and shared slash response routing
  - Date: 2026-12-30
  - File(s): `src/infra/slashInteractionResponse.js`, `src/commands/noodle.js`, `src/commands/noodleDev.js`, `src/commands/noodleQuests.js`, `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `src/index.js`, `test/slash-interaction-response.test.js`, `test/profile-modal-recovery.test.js`, `test/noodle-dev-admin.test.js`.
  - Checklist item(s): 1E response audit across slash, component and modal flows.
  - Behavior impact: Quest, staff and upgrade slash responses share visibility-aware V2 routing. Private staff/upgrade component responses and private modal responses use Discord v13-compatible raw delivery if component validation rejects the normal private reply. A V2 payload with only the ephemeral flag is treated as private even without an `ephemeral` property. Failed webhook recovery cannot post an ephemeral or unknown-visibility source window into a public channel, and unrecoverable delivery errors propagate instead of returning success-shaped empty results. Dev-panel owner denials send a private response without editing the owner's deferred window.
  - Verification: `node --test --test-concurrency=1 test/profile-modal-recovery.test.js test/sell-quest-progress.test.js test/social-party-window.test.js test/slash-interaction-response.test.js test/blessing-transaction.test.js` passed 10/10. In an isolated copy, `node --test --test-concurrency=1 test/noodle-dev-admin.test.js` passed 14/14 and `node --test --test-concurrency=1 test/quests.test.js test/staff.test.js test/profile-lock-coordination.test.js` passed 30/30. `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard excludes untracked files. Injected delivery/SQLite failures log as expected.
  - Result: These are additional 1E fixes, not completion of the callsite matrix, depleted-board rescue or Phase 1.

- [~] Kept quest errors private and preserved party source windows
  - Date: 2026-12-30
  - File(s): `src/commands/noodleQuests.js`, `src/commands/noodleSocial.js`, `test/quests.test.js`, `test/social-party-window.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`.
  - Checklist item(s): 1E command-window audit, private responses and safe temporary-response cleanup.
  - Behavior impact: A private quest result after a public defer now resolves the public placeholder generically and delivers the private V2 result as a private follow-up. Unknown/expired interactions propagate without attempting another send. The party target-edit path no longer deletes a deferred source window or an unknown-visibility response; only an explicitly private modal response is dismissed after its target edit succeeds, and cleanup/edit failures are logged.
  - Verification: In an isolated copy, `node --test --test-concurrency=1 test/quests.test.js` passed 5/5. `node --test --test-concurrency=1 test/social-party-window.test.js test/blessing-transaction.test.js test/social-ephemeral-v2-reply.test.js` passed 10/10; the social fixtures use temporary databases. `npm run lint` and `git diff --check` passed.
  - Result: The `/noodle-quests` response and party target-edit paths are covered; the broader callsite matrix and full 1E exit remain open.

- [~] Avoided a false rescue when an accepted order has a ready bowl
  - Date: 2026-12-30
  - File(s): `src/game/resilience.js`, `test/resilience.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`.
  - Checklist item(s): Audit immediate recovery paths before activating rescue.
  - Behavior impact: A matching, positive-quantity bowl for an accepted, unexpired order with a recognized paying tier prevents deadlock detection from granting temporary rescue access and consuming its cooldown. Expired, mismatched and empty bowls do not qualify. Tutorial expiry follows the existing serve behavior.
  - Verification: `node --test --test-concurrency=1 test/resilience.test.js test/orders-board.test.js test/blessing-transaction.test.js test/social-ephemeral-v2-reply.test.js` passed 48/48; the subsequent isolated `npm test` passed 672/672. `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard excludes untracked files.
  - Result: This is only one rescue recovery path; depleted-board deferral, other usable paths and state-aware controls remain open.

- [~] Preserved sequential blessing and social error windows
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `src/commands/noodle.js`, `test/blessing-transaction.test.js`, `test/social-ephemeral-v2-reply.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`.
  - Checklist item(s): Keep the blessing window usable after rejected attempts, use approved active-blessing copy, and recover when a committed blessing's source message is unavailable.
  - Behavior impact: Active blessings return the approved private message. A successful subsequent blessing retains social controls; when its source cannot be updated, a private owner-scoped copy of the successful result provides those controls instead of an unrelated shared-order warning. Delivery errors after a committed blessing propagate separately from grant failures, and durable interaction replay prevents duplicate grants. Social error follow-ups no longer delete a modal/source first; public deferred slash errors use a generic public placeholder and private details. Discord v13 ephemeral flag fallback now preserves private V2 responses in both social and main command paths. Fixed social raw-error handling's undefined function using the same narrowly scoped token-unavailable predicate as the main command.
  - Verification: `node --test --test-concurrency=1 test/blessing-transaction.test.js test/social-ephemeral-v2-reply.test.js test/components-v2.test.js test/shared-order-solo-leader.test.js test/sell-quest-progress.test.js test/profile-modal-recovery.test.js test/index-interaction-defer-regression.test.js` passed (55 tests before the additional token-classification cases). Tests cover active rejection followed by another recipient, inaccessible source, expired webhook, replay, V2/private flags, public/private deferred errors and unrelated shared-order responses; expected injected errors are logged. After the token-classification cases were added, isolated `npm test` passed 671/671, and `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard excludes untracked files.
  - Result: These social and blessing paths are improved. The complete 1E response audit, rescue and the other Phase 1 contracts remain open.
  - Next step: Continue Phase 1 and run its remaining release and concurrency gates.

- [~] Preserved modal recovery until target edits succeed
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/profile-modal-recovery.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`.
  - Checklist item(s): Avoid deleting the only modal response before confirming that the source window was updated.
  - Behavior impact: Target edits happen before cleanup, and cleanup is limited to responses explicitly known to be ephemeral. Failed or inaccessible source edits keep the modal response available for the existing fallback; cleanup failures are logged.
  - Verification: `node --test --test-concurrency=1 test/profile-modal-recovery.test.js test/index-interaction-defer-regression.test.js` passed 6/6; the added fixture exercises successful, failed and inaccessible source edits, private placeholder cleanup, and an unknown-visibility forage modal. The injected source-edit failure is logged as expected.
  - Result: Modal recovery is improved for these paths; the rest of the 1E audit and the Phase 1 compensation and coordination work remain open.
  - Next step: Continue the remaining Phase 1 slices and verify all response paths.

- [~] Preserved player windows on central interaction errors
  - Date: 2026-12-30
  - File(s): `src/index.js`, `src/infra/interactionErrorResponse.js`, `test/index-interaction-defer-regression.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`.
  - Checklist item(s): Stop deleting a deferred component's original message when reporting an error and preserve private error visibility.
  - Behavior impact: Component and modal errors send a private reply or follow-up without deleting the source. A deferred public slash placeholder is resolved with approved generic recovery text before a private detail follow-up; an ephemeral slash placeholder receives the private error directly. Failure to resolve the placeholder is logged, and missing-access response failures retain the existing DM fallback. Previously skipped unknown/already-acknowledged component errors now attempt reporting and log failures.
  - Verification: `node --test --test-concurrency=1 test/index-interaction-defer-regression.test.js test/sell-quest-progress.test.js test/components-v2.test.js` passed 40/40. Tests cover deferred component source preservation, public/private deferred slash responses, initial replies, failed placeholder edits and missing-access fallback. `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard excludes untracked files.
  - Result: The central error path is improved; expired source recovery, modal target edits, bot-wide response audit and the remaining 1E behaviors still require implementation and tests.
  - Next step: Continue the remaining Phase 1 slices and their stated release gates.

- [~] Recovered empty and post-sale sell windows
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/sell-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`.
  - Checklist item(s): Provide the approved private empty-sell notice and retain an owner-restricted route out of the selected-items view, including after selling the last item.
  - Behavior impact: Sell selection and post-sale quantity views include the existing profile Cancel route. Empty sell uses the approved wording and explicitly private responses preserve the Components V2 flag instead of updating the source window. Private component and slash responses retain both flags; Discord v13 invalid-component errors use raw V2 fallback, and other component delivery failures are logged and propagated.
  - Verification: `node --test --test-concurrency=1 test/sell-quest-progress.test.js test/components-v2.test.js test/live-regressions-08-03.test.js test/profile-lock-coordination.test.js` passed 40/40; isolated fixtures cover the last-item sale, Cancel navigation, initial/deferred private notices, public/private deferred slash responses and invalid-component fallback. Injected delivery and database failures emit expected error logs. `npm test -- --test-reporter=dot` passed in an isolated copy using installed dependencies. `npm run lint`, `npm run review:guard` and `git diff --check` passed; the guard excludes untracked files.
  - Result: This is a partial 1E slice, not the bot-wide window audit or rescue/blessing completion. Phase 1 and both compensation campaigns remain incomplete.
  - Next step: Continue 1E recovery and the outstanding 1B/1D snapshot and writer-coordination contracts.

- [~] Reviewed remaining dependency updates and merged #259
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`; GitHub PR #259.
  - Checklist item(s): Recheck current-base dependency diffs and checks before merging.
  - Behavior impact: #259 updates `jose` from 6.2.18 to 6.3.1; the reviewed diff changes only the dependency and lockfile. No bot restart, production data write or local worktree reset was performed.
  - Verification: Before merge the PR was one commit ahead and zero behind the then-current main, had no review comments, and its Node 20/22/24 checks passed. GitHub confirmed merge commit `eb043acc5d0fbc5d088018a15902a2b4366df19d`. #264 was also current-base but its reviewed lockfile downgraded minimatch from 11.0.31 to 11.0.28, so it was not merged. The remaining PRs must be rechecked against the new main and current checks.
  - Result: #259 is merged; #257, #264, #265, #266 and #267 remain open. No alerts were dismissed.
  - Next step: Refresh and review remaining PRs without downgrading the verified dependency resolutions.

- [~] Added frozen update-gift campaigns and confirmed-delivery evidence
  - Date: 2026-12-30
  - File(s): `src/db/schema.sql`, `src/db/migrations.js`, `src/game/updateGiftCampaign.js`, `src/jobs/gameUpdates.js`, `src/jobs/scheduledDelivery.js`, `test/db-migrations.test.js`, `test/game-updates.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Freeze one reward per update ID and record confirmed production delivery without accepting private canaries or mismatched content.
  - Behavior impact: Scheduling atomically freezes the canonical reward and rejects changed or removed rewards for that campaign. Normal delivery and manual reconciliation atomically record the first matching confirmed production message and schedule; canary delivery does not open the production gate. Invalid or mismatched gift evidence prevents confirmation and leaves the delivery requiring reconciliation. Existing campaign tables receive the new evidence columns idempotently.
  - Verification: `node --test --test-concurrency=1 test/game-updates.test.js test/scheduled-delivery.test.js test/db-migrations.test.js` passed 28/28, including production/canary attempts, reconciled delivery, mismatched rewards, no-gift posts, repeated delivery and transactional rollback. `npm test -- --test-reporter=dot` passed in an isolated copy using installed dependencies; it did not use the workspace database. `npm run lint`, `git diff --check` and `npm run review:guard` passed; the guard excludes untracked files.
  - Result: Reward and delivery evidence are persisted, but the designated-restart snapshot, News claim, global claim ledger and writer-coordination prerequisites are not implemented. Claims remain disabled.
  - Next step: Implement the separately persisted snapshot and claim boundaries without silently substituting a later cutoff.

- [~] Added update-gift configuration and scheduling snapshots
  - Date: 2026-12-30
  - File(s): `content/update-gifts.json`, `src/content/index.js`, `src/jobs/gameUpdates.js`, `src/commands/noodle.js`, `test/game-updates.test.js`, `docs/ENVIRONMENT.md`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Validate configured gifts, show the selected gift in the dev preview and freeze it with the scheduled post without activating claims.
  - Behavior impact: The draft `v0-7-1` configuration contains the approved 5,000c, 1,500 SXP and 250 REP gift; it still needs a matching game-update entry and designated restart ID. Invalid IDs, amounts, items, recipes or duplicate entries block preview/scheduling with a dev-only error. Existing updates without gifts remain supported. Scheduling stores a copy of the matching gift with the post.
  - Verification: `node --test --test-concurrency=1 test/game-updates.test.js test/scheduled-delivery.test.js` passed 24/24, including actual dev preview/scheduling in an isolated database, invalid configurations, reward edits after scheduling, existing no-gift updates and delivery-mode reconciliation. `npm run lint`, `git diff --check` and `npm run review:guard` passed; the guard excludes untracked files.
  - Result: At this point the designated-restart eligibility snapshot, unique campaign reward enforcement, production-delivery gate, News claim and global claim ledger remained unimplemented. Subsequent work is recorded above. Claims must remain disabled and this partial work must not be announced as an active gift.
  - Next step: Implement the separately persisted snapshot and campaign/claim boundaries with both gate orderings, durable replay protection and all profile-writer prerequisites.

- [x] Fixed upgrade insufficient-funds responses
  - Date: 2026-12-30
  - File(s): `src/game/upgrades.js`, `src/commands/noodleUpgrades.js`, `src/index.js`, `test/profile-lock-coordination.test.js`, `test/garden-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Preserve upgrade validation and show the approved private cost, balance and shortfall; verify harvest quest credit after obtaining automatic harvesting.
  - Behavior impact: Upgrade failures render their text inside a valid Components V2 payload; insufficient funds use the approved wording and explicitly route privately without editing the original component. Other upgrade and staff validation messages remain visible. Successful upgrade delivery retains normal update/edit behavior.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/garden-quest-progress.test.js test/upgrades.test.js` passed 21/21, covering 73c/200c/127c, unchanged funds/upgrades, an exact-balance purchase, invalid upgrade, initial/deferred private delivery, delivery failure, successful updates and raw V2 fallback. A Gardener obtained via the upgrades interface advances the harvest quest by the same amount as manual harvest and does not double-count replay. `npm run lint`, `git diff --check` and `npm run review:guard` passed; the guard excludes untracked files. Swept `purchaseUpgrade`, `buildUpgradesPayload` and upgrade-result dispatch callsites.
  - Result: The 1C slice is verified; Phase 1 overall remains incomplete.
  - Next step: Continue 1B's seasonal evidence and compensation and the remaining 1D/1E contracts.

- [~] Persisted progression catch-up on picker routes
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/takeout.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Preserve prepared Takeout and other progression mutations when opening accept, buy, sell, cook, cancel and serve pickers.
  - Behavior impact: These picker returns now use the existing transactional commit path instead of discarding prepared player/server changes. An injected server failure rolls the player, hour marker and quest progress back together.
  - Verification: `node --test --test-concurrency=1 test/takeout.test.js test/garden-quest-progress.test.js test/profile-lock-coordination.test.js test/prep-chef-quest-progress.test.js` passed 25/25, including picker catch-up, accept-picker rendering, injected failure, retry and replay. `NOODLE_SKIP_DB=1 node --test --test-concurrency=1 test/accept-flow-v2.test.js test/accept-picker-selection-state.test.js test/orders-board-menu-dispatch-v2.test.js test/cook-flow-v2.test.js test/serve-flow-v2.test.js` passed 52/52. The full `npm test -- --test-reporter=dot` suite passed in a separate workspace copy with its own database. `npm run lint`, `git diff --check` and `npm run review:guard` passed; the guard excludes untracked files.
  - Result: The wider writer audit, seasonal Takeout credit and compensation remain incomplete.
  - Next step: Continue 1B's durable seasonal evidence and coordinated writer work.

- [~] Verified tutorial forage and per-guild vote routing
  - Date: 2026-12-30
  - File(s): `test/garden-quest-progress.test.js`, `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Exercise the actual tutorial forage redirect and per-guild vote-claim transaction after progression coordination.
  - Behavior impact: Tests only. A stale forage picker during the tutorial redirects to forage without retaining the outer lock; a per-guild claim targets the latest profile rather than replacing it with the invoking guild's profile.
  - Verification: `node --test --test-concurrency=1 test/garden-quest-progress.test.js test/profile-lock-coordination.test.js test/takeout.test.js` passed 24/24. Tests cover redirect replay, actual harvest credit, a per-guild server-write failure and rollback, retry and repeated claim. `npm run lint` and `git diff --check` passed.
  - Result: The wider writer audit and replay guarantees remain incomplete.
  - Next step: Continue 1B's occurrence evidence, coordinated writers and compensation requirements.

- [~] Added evidence-bounded Takeout quest credit
  - Date: 2026-12-30
  - File(s): `src/game/takeout.js`, `src/game/quests.js`, `test/takeout.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Credit evidenced automated servings chronologically and commit quest progress with the Takeout hour marker through both catch-up paths.
  - Behavior impact: New shifts record when quest-credit evidence begins. Successful hourly servings advance saved daily, weekly and monthly serve quests only when assignment timing, cadence window and recipe predicates are provable. Legacy shifts and seasonal, story, NPC-specific, missing-recipe and other unprovable credit are excluded.
  - Verification: `node --test --test-concurrency=1 test/takeout.test.js` passed 21/21, including both route transactions, injected player/server failures, retry, cross-route replay, a restarted process exercising each route, assignment and cadence boundaries, completion bookkeeping and excluded evidence. `npm run lint` and `git diff --check` passed.
  - Result: Seasonal Takeout credit and evidence of the relevant season occurrence remain unimplemented; other cross-writer, replay, compensation and release requirements remain open. Phase 1B is incomplete.
  - Next step: Establish durable seasonal occurrence evidence without reconstructing older assignments or assuming unchanged settings or events; continue the remaining Phase 1 contracts.

- [~] Serialized general progression catch-up
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/takeout.test.js`, `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Coordinate the general progression Takeout catch-up path with the dedicated Takeout handler.
  - Behavior impact: Progression actions now use fresh detached profile and server state inside a uniquely owned, verified immediate transaction, committing player, server and existing result together. Vote claims use the same detached profile in global mode and retain separate profile handling in per-guild mode.
  - Verification: `node --test --test-concurrency=1 test/takeout.test.js test/profile-lock-coordination.test.js test/garden-quest-progress.test.js test/prep-chef-quest-progress.test.js test/cook-quest-progress.test.js test/sell-quest-progress.test.js test/voteRewards.test.js` passed 40/40. Tests inject failures in both catch-up paths, verify rollback and retry, check a general catch-up followed by dedicated Takeout does not repeat servings, and verify a global-profile vote claim. `npm run lint` and `git diff --check` passed.
  - Result: Per-guild vote routing and remaining writers require further regression testing; Takeout still emits no quest events.
  - Next step: Implement evidence-bounded Takeout quest events without reconstructing older assignments.

- [~] Serialized the dedicated Takeout handler
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/takeout.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Prepare the dedicated Takeout catch-up path for atomic quest credit.
  - Behavior impact: The Takeout handler now verifies a uniquely owned user lease, reads detached fresh state, and executes its synchronous action and player write in one immediate transaction. It invalidates stale player caches after the transaction.
  - Verification: `node --test --test-concurrency=1 test/takeout.test.js test/takeout-menu-season-guard.test.js test/garden-quest-progress.test.js test/prep-chef-quest-progress.test.js` passed 25/25, including an injected Takeout write failure, full rollback and successful retry; `npm run lint` and `git diff --check` passed. An initial edit matched the pantry block instead of Takeout; it was corrected before validation.
  - Result: Takeout quest credit and expired-lease route tests are still pending. Other profile and server writers remain uncoordinated.
  - Next step: Coordinate the general catch-up callsite and add its quest-credit evidence.

- [~] Added durable harvest and Prep Chef action replay records
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `src/db/schema.sql`, `test/db-migrations.test.js`, `test/garden-quest-progress.test.js`, `test/prep-chef-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Couple manual/automatic harvest and Prep Chef purchases to persistent interaction replay detection.
  - Behavior impact: Garden, forage and order producer routes use fresh profile/server reads inside an immediate transaction with a uniquely owned, checked player lease. Profile/server changes, the existing result and a non-expiring action result commit together. Acceptance steps include the selected order tokens so distinct orders in one interaction are not collapsed. The tutorial forage redirect runs only after the outer lock is released.
  - Verification: `node --test --test-concurrency=1 test/garden-quest-progress.test.js test/prep-chef-quest-progress.test.js test/forage-tutorial-routing.test.js test/tutorial-nav-dispatch-regression.test.js test/db-migrations.test.js test/profile-lock-coordination.test.js` passed 21/21; tests cover replay after the old idempotency record is removed and inventory changes, a restarted process, component replay, injected ledger failure and retry, and two order-acceptance steps sharing an interaction ID. `npm run lint`, `git diff --check`, and `npm run review:guard` passed.
  - Result: The action ledger grows with producer interactions. Main notice preparation and other profile writers still need coordination, and replay across every nested component route requires further verification. Takeout credit and compensation remain open.
  - Next step: Expand producer replay/lease regressions and complete the remaining 1B writer and Takeout boundaries.

- [~] Isolated social action lease ownership
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `test/blessing-transaction.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Prevent an expired social action from sharing a lease owner with a concurrent replay of the same interaction.
  - Behavior impact: Blessing and shared-order completion use a new unique owner per invocation, while retaining their durable action identity and transaction checks. A stale invocation therefore cannot release a replacement invocation's lease merely because their interaction IDs match.
  - Verification: `node --test --test-concurrency=1 test/blessing-transaction.test.js test/shared-order-quest-progress.test.js test/profile-lock-coordination.test.js test/seasonRollover.test.js test/quests.test.js` passed 9/9. Blessing tests verify all three routes acquire distinct owners on an identical replay. `npm run lint`, `git diff --check`, and `npm run review:guard` passed.
  - Result: Other profile writers and the remaining Phase 1 contracts still require coordination.
  - Next step: Continue 1B's replay, Takeout, snapshot and writer-coordination requirements.

- [~] Corrected shared-order seasonal serve predicates
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `src/commands/noodle.js`, `src/game/seasons.js`, `test/shared-order-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Preserve manual-serving seasonal recipe rules for shared-order contributor quest credit.
  - Behavior impact: Shared orders still credit general serving quests, but a seasonal recipe only advances seasonal-tier quests in its effective season. Main and social routes share the same event-over-settings season resolver; the social route reads server state inside the completion transaction without rotating saved quest assignments.
  - Verification: `node --test --test-concurrency=1 test/shared-order-quest-progress.test.js test/profile-lock-coordination.test.js test/blessing-transaction.test.js test/quests.test.js test/garden-quest-progress.test.js test/prep-chef-quest-progress.test.js test/seasonRollover.test.js test/events.test.js` passed 11/11. Shared-order cases cover matching and mismatched event seasons even when the persisted server season is stale. An isolated `npm test` passed 653/653; `npm run lint`, `git diff --check`, and `npm run review:guard` passed in the worktree.
  - Result: Saved quest rotation and the designated-restart compensation snapshot remain unresolved; the shared-order fix does not claim historical evidence.
  - Next step: Continue 1B's replay, Takeout, snapshot and writer-coordination requirements.

- [~] Revalidated current coordinated routes
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Run the full regression suite after quest, staff and upgrade writer changes.
  - Behavior impact: Validation only; tests ran in a separate source copy with its own database and existing local dependencies.
  - Verification: `npm test` passed 653/653 in the isolated copy. `npm run lint`, `git diff --check`, and `npm run review:guard` passed in the worktree; the guard reports tracked changes and does not include untracked files.
  - Result: The tested work is still partial. Phase 1B producer replay, Takeout credit, snapshot compensation and cross-writer coordination, and later Phase 1 slices remain incomplete.
  - Next step: Continue implementing the open Phase 1 contracts; keep release-gated campaigns disabled.

- [~] Tested expired command leases
  - Date: 2026-12-30
  - File(s): `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Verify the quest, staff and upgrade routes reject an already-expired acquired lease before changing profiles.
  - Behavior impact: Tests only. The regression forces expiry immediately after acquisition and checks all five slash/component routes leave the stored profile unchanged.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/quests.test.js test/upgrades.test.js test/staff.test.js test/garden-quest-progress.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js test/webhook-profile-coordination.test.js` passed 48/48; `npm run lint`, `git diff --check`, and `npm run review:guard` passed.
  - Result: This does not establish coordination with remaining writers or durable component replay.
  - Next step: Continue the Phase 1 writer and replay audit.

- [~] Serialized quest reads with quest persistence
  - Date: 2026-12-30
  - File(s): `src/commands/noodleQuests.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Avoid a database write intervening between the fresh quest read and its transaction.
  - Behavior impact: The quest route now checks the unique user lease and performs its fresh reads, reward calculation, profile/server writes and existing replay-record write in the same immediate transaction. No network operation runs inside that transaction.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/quests.test.js test/upgrades.test.js test/staff.test.js test/garden-quest-progress.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js test/webhook-profile-coordination.test.js` passed 48/48, including injected quest rollback and retry; `npm run lint` and `git diff --check` passed.
  - Result: The quest replay record remains expiring, and unrelated writers and compensation still require coordination.
  - Next step: Continue the Phase 1 writer and replay audit.

- [~] Made staff and upgrade writes transactional
  - Date: 2026-12-30
  - File(s): `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Fence these profile writers against lease takeover and prevent partial menu preparation or purchase persistence.
  - Behavior impact: Staff and upgrade routes use unique lock owners and immediate transactions that verify the lease before reading or writing. Slash replay records and related state commit together, with an in-lock replay recheck; component location and successful purchase writes commit together. Staff reads fresh server state.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/quests.test.js test/upgrades.test.js test/staff.test.js test/garden-quest-progress.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js test/webhook-profile-coordination.test.js` passed 48/48. Tests inject failures after initial writes for both slash and component routes and verify complete rollback and successful component retries. `npm run lint` and `git diff --check` passed. An initial run found misplaced transaction parentheses; these were corrected before the successful rerun.
  - Result: Component purchase replay is not newly deduplicated and slash replay records still expire. Coordination with remaining writers remains incomplete.
  - Next step: Continue the Phase 1 writer and replay audit.

- [~] Removed stale staff and upgrade profile reads
  - Date: 2026-12-30
  - File(s): `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Avoid overwriting a newer player profile using a cached tutorial or component read.
  - Behavior impact: Staff and upgrade slash and component handlers load detached profiles after acquiring the shared lock and invalidate stale request caches; tutorial checks also read fresh detached profiles. Existing successful and rejected player responses are unchanged.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/quests.test.js test/upgrades.test.js test/staff.test.js test/garden-quest-progress.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js test/webhook-profile-coordination.test.js` passed 48/48; regression cases cover all four routes with stale request caches, both with and without a location change. `npm run lint` and `git diff --check` passed.
  - Result: The shared lease still expires, staff and upgrade writes are not fenced or universally transactional, and other writers remain uncoordinated.
  - Next step: Continue the Phase 1 writer and replay audit.

- [~] Coordinated quest claim persistence
  - Date: 2026-12-30
  - File(s): `src/commands/noodleQuests.js`, `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Protect daily and quest claims from stale request-cache overwrites and partial persistence.
  - Behavior impact: The quest route rereads player and server state after acquiring a uniquely owned user lease, rechecks its existing replay record, and commits player, server and replay result together after verifying the lease. Successful commits invalidate the request cache.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/quests.test.js test/garden-quest-progress.test.js test/blessing-transaction.test.js test/shared-order-quest-progress.test.js test/webhook-profile-coordination.test.js` passed 7/7. The quest regression warms a stale cache, injects a replay-record failure to verify rollback, then verifies fresh state, a successful claim and an ordinary retry. `npm run lint` and `git diff --check` passed.
  - Result: The existing quest replay record still expires. Global writer coordination, rotation-safe compensation and durable producer replay remain incomplete.
  - Next step: Continue coordinating profile writers and implementing the remaining Phase 1 contracts.

- [~] Coordinated slash profile and season preparation
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/garden-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Remove unlocked main-command profile creation, last-kitchen updates and seasonal rollover writes before the action lock.
  - Behavior impact: Main-command preparation now uses a fresh profile under the shared lock and commits any location or season changes together. Season tracking is also persisted when it changes without converting bowls. A busy response skips additional profile preparation, avoiding a write while another action owns the lock.
  - Verification: `node --test --test-concurrency=1 test/garden-quest-progress.test.js test/prep-chef-quest-progress.test.js test/cook-quest-progress.test.js test/sell-quest-progress.test.js test/seasonRollover.test.js test/profile-lock-coordination.test.js test/daily-reminder-profile-coordination.test.js test/webhook-profile-coordination.test.js` passed 11/11. The garden integration holds the player lock and verifies unchanged persisted state and a busy response before confirming that the same slash route succeeds after release. `npm run lint` and `git diff --check` passed.
  - Result: Subsequent notice processing, V2 routing, other direct writers and expired-lease fencing remain open; the new busy delivery context remains subject to copy review.
  - Next step: Continue coordinating remaining profile writers and implementing durable replay for the 1B producers.

- [~] Coordinated legacy component profile preparation
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `src/infra/playerMutation.js`, `test/garden-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Remove an unlocked profile creation and last-kitchen write from the legacy component dispatcher.
  - Behavior impact: The dispatcher prepares a fresh detached profile and persists any required creation or kitchen-location update under the shared player lock. Existing profile normalization is reused; owner checks for the existing restricted component kinds occur before preparation. Busy users receive the existing busy wording.
  - Verification: `node --test --test-concurrency=1 test/garden-quest-progress.test.js test/daily-reminder-profile-coordination.test.js test/player-mutation.test.js test/profile-lock-coordination.test.js test/prep-chef-quest-progress.test.js test/webhook-profile-coordination.test.js` passed 6/6. The garden integration checks that a held lock prevents profile mutation and that the same route succeeds after release. `npm run lint` and `git diff --check` passed.
  - Result: Earlier V2 routing, slash-command preparation, notice persistence, additional component writers and lease fencing remain to be coordinated; this change does not establish global safety. The busy response's new delivery context remains subject to copy review.
  - Next step: Continue the cross-writer audit and durable replay requirements.

- [~] Exercised webhook routes through a local HTTP listener
  - Date: 2026-12-30
  - File(s): `test/webhook-profile-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Verify the actual vote, Stripe, Discord purchase and subscription webhook routing and retry behavior after writer coordination.
  - Behavior impact: Tests only. The test starts the real HTTP handler in an isolated child process with a mocked Discord login, loopback-only listener, generated test credentials and outbound networking disabled.
  - Verification: `node --test --test-concurrency=1 test/webhook-profile-coordination.test.js test/subscription-webhook.test.js test/store-webhook-purchase.test.js test/player-mutation.test.js test/daily-reminder-profile-coordination.test.js` passed 5/5. Every route returned 503 while the user lock was held, then processed the retry successfully and did not repeat the reward on an ordinary duplicate. `npm run lint` and `git diff --check` passed.
  - Result: This supersedes the earlier lack of local HTTP-route evidence; it does not validate production provider retry behavior, replay after the existing key expiry, or complete coordination with other writers.
  - Next step: Continue 1B's remaining profile-writer, durable replay, Takeout and compensation work.

- [~] Revalidated current Phase 1 work
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Run the practical full regression set after the webhook and reminder writer changes.
  - Behavior impact: Validation only; no production state or deployment was changed.
  - Verification: `npm test --prefix /tmp/noodle-phase1-validation-D4ngrThI -- --test-reporter=dot` passed in an isolated workspace copy. `npm run lint`, `npm run review:guard` and `git diff --check` passed.
  - Result: The implemented paths pass the local regression suite, but the live webhook handlers, cross-writer safety, compensation, and remaining Phase 1 slices are not complete.
  - Next step: Continue 1B and retain all rollout gates.

- [~] Coordinated the reminder opt-out toggle
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/daily-reminder-profile-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Coordinate the reminder preference component with the reminder job and other shared-profile writers.
  - Behavior impact: The DM toggle now reads and persists its preference under the same player lock; a busy lock reports the existing busy wording instead of overwriting another action. Missing database access is reported instead of presenting an unsaved toggle as successful.
  - Verification: `node --test --test-concurrency=1 test/daily-reminder-profile-coordination.test.js test/dailyRewardReminders.test.js test/player-mutation.test.js test/subscription-webhook.test.js test/store-webhook-purchase.test.js` passed 6/6. The reminder integration invokes the real toggle while delivery is in flight, checks that the opt-out survives the post-send write, and verifies the busy-lock response. `npm run lint` and `git diff --check` passed.
  - Result: The busy response's new delivery context remains subject to copy review; reminder send/marker uncertainty and remaining profile writers are not resolved by this change.
  - Next step: Continue reconciling shared profile mutation paths and the 1B replay-safe processing requirements.

- [~] Coordinated subscription webhook mutations
  - Date: 2026-12-30
  - File(s): `src/game/subscriptionWebhook.js`, `src/index.js`, `test/subscription-webhook.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Coordinate Discord subscription lifecycle and monthly reward writes with player mutations and preserve distinct lifecycle-event identities.
  - Behavior impact: Lifecycle state, monthly coin grant and the existing per-event idempotency record now commit in one locked transaction. Duplicate event keys are rechecked under the lock; distinct create, update and delete events remain independently processed. Notifications remain outside the lock and failed persistence returns HTTP 503.
  - Verification: `node --test --test-concurrency=1 test/subscription-webhook.test.js test/store-webhook-purchase.test.js test/player-mutation.test.js test/daily-reminder-profile-coordination.test.js test/subscriptions.test.js test/voteRewards.test.js test/blessing-transaction.test.js` passed 35/35, including lock contention, cached profile isolation, injected rollback, repeated events, same-period update and delete. `npm run lint`, `npm run review:guard` and `git diff --check` passed.
  - Result: The lifecycle transaction and domain are tested, but the live HTTP handler is not yet exercised end to end. Expiring idempotency, other profile/server writers, lease fencing and all remaining 1B requirements remain open.
  - Next step: Continue the writer audit and verify actual webhook routing and retries without claiming global coordination.

- [~] Coordinated store purchase webhook mutations
  - Date: 2026-12-30
  - File(s): `src/game/storeWebhookPurchase.js`, `src/index.js`, `test/store-webhook-purchase.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Coordinate Stripe and Discord one-time purchase profile writes with the shared user lock without holding it during alerts.
  - Behavior impact: Both providers now recheck their existing idempotency key under the lock and persist the grant, idempotency result and purchase-event record in one immediate transaction. A lock or persistence failure returns HTTP 503; successful alert delivery remains outside the lock. Existing key lifetimes and fallback event identities are unchanged.
  - Verification: `node --test --test-concurrency=1 test/store-webhook-purchase.test.js test/player-mutation.test.js test/daily-reminder-profile-coordination.test.js test/voteRewards.test.js test/subscriptions.test.js test/blessing-transaction.test.js` passed 34/34. Both provider cases cover lock contention, stale-cache isolation, injected post-ledger profile failure and rollback, successful grant, and repeated delivery. `npm run lint`, `npm run review:guard` and `git diff --check` passed.
  - Result: The transaction helper is tested, but the live HTTP handlers have not been exercised end to end. Existing expiring purchase dedupe remains expiring; missing provider identifiers and replay after its expiry are not newly guaranteed. Subscription, Takeout and other writers still need coordination.
  - Next step: Coordinate subscription lifecycle and monthly grants while preserving distinct lifecycle event identities and testing retry and rollback.

- [~] Coordinated vote webhook profile mutations
  - Date: 2026-12-30
  - File(s): `src/infra/playerMutation.js`, `src/index.js`, `src/jobs/dailyRewardReminders.js`, `test/player-mutation.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Bring the vote webhook's profile writes under the shared user lock, using fresh reads and an immediate transaction; reuse the same boundary for the reminder's post-delivery marker.
  - Behavior impact: Vote writes no longer persist a profile read before acquiring the player lock. A busy lock or failed persistence returns a retryable HTTP 503 rather than acknowledging an uncommitted vote. Existing per-source vote deduplication and reward multipliers remain unchanged.
  - Verification: `node --test --test-concurrency=1 test/player-mutation.test.js test/daily-reminder-profile-coordination.test.js test/dailyRewardReminders.test.js test/voteRewards.test.js test/blessing-transaction.test.js test/profile-lock-coordination.test.js` passed 21/21. The new mutation test covers stale request caches, lock contention, vote retry, rollback and rejecting asynchronous transaction callbacks. `npm run lint`, `npm run review:guard` and `git diff --check` passed.
  - Result: The helper and vote domain are tested, but the live HTTP handler has not been exercised end to end. Purchase/subscription webhooks, Takeout, other writers and expired-lease fencing remain open; the change is not a claim of global coordination.
  - Next step: Coordinate and verify the remaining webhook writers, preserving their distinct idempotency and delivery semantics.

- [~] Coordinated the post-delivery reminder profile write
  - Date: 2026-12-30
  - File(s): `src/jobs/dailyRewardReminders.js`, `test/daily-reminder-profile-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Remove the stale-profile overwrite risk from the daily reminder job while coordinating its profile mutation with the shared user lock.
  - Behavior impact: The reminder reads a detached profile before sending and, after delivery, obtains the user lock and rereads the current profile inside a transaction before marking the reminder day. No lock is held during Discord network operations. A newer reminder day is not replaced by an older one. If the post-send lock or write fails, the scheduler reports `sent_state_unconfirmed` rather than claiming that the DM itself failed.
  - Verification: `node --test --test-concurrency=1 test/daily-reminder-profile-coordination.test.js test/dailyRewardReminders.test.js test/blessing-transaction.test.js test/profile-lock-coordination.test.js test/shared-order-quest-progress.test.js` passed 6/6, including a profile update during the DM, cache isolation, later reminder marker, busy-lock reporting and DM failure. `npm run lint`, `npm run review:guard` and `git diff --check` passed.
  - Result: A delivered DM followed by a failed marker write remains explicitly unconfirmed and could be sent again; this change does not add a delivery ledger or make cross-process reminder delivery exactly once. Other unlocked and stale profile writers still require coordination.
  - Next step: Continue the cross-writer audit and resolve the remaining replay and compensation boundaries before considering 1B complete.

- [~] Tested durable blessings and corrected legacy profile selection
  - Date: 2026-12-30
  - File(s): `src/commands/noodleSocial.js`, `src/db/index.js`, `test/blessing-transaction.test.js`, `test/db-migrations.test.js`, `test/db-player-schema.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Exercise all three blessing routes, durable interaction replay, recipient rejection, rollback, profile cache isolation and schema creation; preserve legacy-only profiles.
  - Behavior impact: Blessing replay uses the durable action record rather than a separate expiring result cache and rejects a mismatched recipient. Global/legacy profile selection now compares both activity timestamps consistently, preventing a newly persisted weak global profile from being hidden by its otherwise equivalent legacy copy.
  - Verification: `node --test --test-concurrency=1 test/blessing-transaction.test.js test/db-player-schema.test.js test/db-migrations.test.js test/profile-lock-coordination.test.js test/shared-order-quest-progress.test.js test/social.test.js test/garden-quest-progress.test.js test/prep-chef-quest-progress.test.js test/cook-quest-progress.test.js test/sell-quest-progress.test.js test/counting-rewards.test.js` passed 50/50. `npm test --prefix /tmp/noodle-phase1-validation-dZcKrKrM -- --test-reporter=dot` passed in an isolated workspace copy. `npm run lint`, `npm run review:guard` and `git diff --check` passed.
  - Result: Tests cover each route's success, replay, mismatch and active rejection; cooldown and expiry; concurrent givers; an injected failure after the first player write; request-cache isolation; legacy and new profiles; durable ledger reopening; and idempotent schema creation. Complete coordination with unrelated player/server writers, lease fencing and command-window recovery is not established.
  - Next step: Coordinate all writers and implement the remaining 1B replay-safe catch-up and compensation requirements before progressing to the later Phase 1 slices.

- [~] Identified remaining Takeout writer boundary
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `src/game/takeout.js`, `src/game/quests.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Trace both automated Takeout catch-up callsites before introducing chronological quest credit.
  - Behavior impact: Planning only. The dedicated Takeout branch has its own `lock:user:` block before the general progression block; both currently use a mutable profile and separate persistence. Quest rotation can also discard assignments when `ensureQuests` advances to a later period.
  - Verification: Inspected both `processTakeoutCatchup` callsites, `commitState`, and quest rotation/progress code. The required per-hour assignment evidence, durable replay boundary and cross-writer fencing have not been implemented or verified.
  - Result: Adding serve events to either callsite alone would not meet the chronological, replay or concurrency contract.
  - Next step: Design and test a shared durable, coordinated catch-up boundary that excludes unprovable historical assignments without inventing credit.

- [~] Began durable blessing replay protection
  - Date: 2026-12-30
  - File(s): `src/db/index.js`, `src/db/schema.sql`, `src/commands/noodleSocial.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added a non-expiring blessing interaction ledger and a shared transaction for slash, modal and recent-player picker blessings.
  - Behavior impact: Successful blessings persist giver and recipient counters, quest progress, achievements, notice, server activity and replay record together. Existing rejection wording and the no-stacking rule remain in use.
  - Verification: Migration, transaction, route and replay tests are pending. Coordination with every profile and server writer remains unverified.
  - Result: Blessing integrity and Phase 1B are not complete.
  - Next step: Test all three routes, rollback, rejection, retries, migration and cache behavior; coordinate remaining writers.

- [~] Coordinated quest, staff and upgrade player locks
  - Date: 2026-12-30
  - File(s): `src/commands/noodleQuests.js`, `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `test/profile-lock-coordination.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Aligned these command and component mutation paths with the `lock:user:` key used by the main and social commands; made tutorial routing checks use detached profiles without an unlocked profile creation write.
  - Behavior impact: These paths now contend with main/social player mutations rather than using a separate lock namespace. Other writers and expiring-lease fencing still require review.
  - Verification: `node --test --test-concurrency=1 test/profile-lock-coordination.test.js test/shared-order-quest-progress.test.js test/db-player-schema.test.js test/social.test.js test/quests.test.js test/staff.test.js` passed 58/58; the new test holds the main player lock and checks all five affected command/component routes. `npm run lint` passed.
  - Result: Cross-writer coordination remains incomplete until all relevant player mutations are audited and verified.
  - Next step: Verify normal routing and shared-lock contention; continue the remaining writer audit.

- [~] Began atomic shared-order completion
  - Date: 2026-12-30
  - File(s): `src/db/index.js`, `src/commands/noodleSocial.js`, `test/shared-order-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added uncached player reads and explicit request/shared cache invalidation; moved all contributor rewards and order completion into one SQLite transaction, with current-order, contribution, eligibility and lock-lease rechecks.
  - Behavior impact: Each actual contributor's served quest advances by the order's servings with the recipe tier. Rewards, notices, both quest events and order completion commit together; an aborted transaction commits none.
  - Verification: The focused 58-test command above passed after the incomplete-confirmation and existing-busy-wording changes, including injected mid-transaction failure and rollback, request-cache isolation, concurrent retries, contributor-only credit, and common/seasonal/NPC recipe predicates. Full coordination with other profile writers remains unverified.
  - Result: Shared-order completion and the wider 1B slice remain incomplete. The stale-state/busy responses reuse existing wording, but their new delivery context remains subject to the plan's approval gate.
  - Next step: Verify the expanded regression, coordinate other profile writers and obtain approval of any new player-facing states before release.

- [~] Included double-crafted bowls in cook quests
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/cook-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Count the extra bowls actually added by double-craft while retaining existing base-batch failure and salvage credit semantics.
  - Behavior impact: Cook quests gain credit for the additional double-crafted bowls. A failed base attempt remains counted once, and salvage from that attempt is not counted a second time; changing this established behavior to count only stored bowls would be a separate gameplay change.
  - Verification: `node --test --test-concurrency=1 test/cook-quest-progress.test.js test/cook-inventory-outcome-invariants.test.js test/cook-flow-v2.test.js test/prep-chef-quest-progress.test.js test/garden-quest-progress.test.js` passed 36/36. The command integration covers ordinary cooking, guaranteed double-craft using permitted staff/upgrade levels, storage capacity, seasonal predicates, and a failed minigame batch; the existing outcome invariant test covers salvage quantities. `npm run lint`, `npm run review:guard`, and `git diff --check` passed. The full suite passed using `npm test --prefix /home/codespace/.copilot/session-state/1941556a-1b97-4269-b602-32d27e3eb2b3/files/phase1-validation-eH6BlT -- --test-reporter=dot` in an isolated workspace copy, which was subsequently removed.
  - Result: The wider 1B producer, replay/concurrency, blessing and compensation requirements remain open.
  - Next step: Continue 1B with replay-safe producer handling, blessings and assignment-based compensation.

- [~] Added Prep Chef purchase quest credit
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/prep-chef-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Emit a `buy` quest event for the actual quantities that Prep Chef adds to inventory, in the same player mutation.
  - Behavior impact: Successful automatic purchases can advance buy quests; skipped or blocked purchases do not emit credit. Existing purchase rules and player-facing messages are unchanged.
  - Verification: `node --test --test-concurrency=1 test/prep-chef-quest-progress.test.js test/garden-quest-progress.test.js test/quests.test.js test/prepChefMessages.test.js test/garden-kitchen-achievement-metrics.test.js` passed 7/7, including both purchase routes, partial purchase, insufficient coins, sold-out stock, ready bowls and ordinary repeated interactions. The sold-out test uses a modified temporary content fixture because the existing stock roller refreshes entries on every invocation. `npm run lint` passed before the final test-only fixture change. Generic interaction replay persistence is separate from the player upsert, and component interactions bypass its lookup, so crash and cross-component replay safety are not established.
  - Result: The wider 1B producer, durable replay/concurrency, blessing and compensation requirements remain open.
  - Next step: Address the durable replay gap alongside related profile writers before treating this producer as complete.

- [~] Added automatic harvest quest credit
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/garden-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Forward successful auto-harvested plots to the same quest event used by manual harvest at all six callsites.
  - Behavior impact: Successful automatic harvests advance harvest quests with the player mutation; unready or fully blocked plots do not. Existing notices and manual harvest handling are unchanged.
  - Verification: `node --test --test-concurrency=1 test/garden-quest-progress.test.js test/quests.test.js test/garden-kitchen-achievement-metrics.test.js` passed 5/5, including all six callsites, manual harvest, unready plots, blocked and partial capacity, and repeated interactions. `npm run lint` and `git diff --check` passed before the final test-only expansion.
  - Result: The wider 1B replay/concurrency, producer, blessing and compensation requirements remain open.
  - Next step: Address the durable replay and concurrency gap before treating automatic harvest as complete.

- [~] Traced blessing transaction and cook-credit boundaries
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Examined all three blessing routes, player caches, locks, idempotency, and the cook outcome and quest-credit paths.
  - Behavior impact: No gameplay behavior changed. The cook quest currently credits the base batch even when some attempts fail, while double-crafted bowls are added separately; salvage is a subset of failures and is stored as bowls. Counting only stored bowls would therefore also change established failure and salvage semantics, not just add double-craft credit.
  - Verification: `node --test --test-concurrency=1 test/social.test.js test/social-notice-routing.test.js test/cook-inventory-outcome-invariants.test.js test/cook-flow-v2.test.js test/sell-quest-progress.test.js` passed 67/67; the isolated sale test logged its expected raw-webhook fallback warning. These tests do not establish atomicity or replay safety of blessing routes.
  - Result: The slash visit saves the recipient but not the giver; modal and picker separately save giver, recipient and server. None of the three evaluates the giver's achievements in the blessing mutation. Player reads can share mutable request and process cache references, and `upsertPlayer` invalidates the process cache but not an existing request cache. The quest command uses `user:` locks while blessing uses `lock:user:`; expiring leases and a separately written, expiring idempotency result do not establish atomicity across writers or crashes.
  - Next step: Implement a shared transaction with fresh, rollback-safe player state, durable interaction replay protection and coordination with all relevant writers; test all three routes before marking 1B complete. Decide and test the intended cook-failure/salvage semantics before changing cook credit.

- [~] Corrected sale credit for serving-coin quests
  - Date: 2026-12-30
  - File(s): `src/commands/noodle.js`, `test/sell-quest-progress.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Removed the single-item sale's non-serving `earn_coins` quest event; preserved sale rewards and the manual serve producer.
  - Behavior impact: Neither single nor bulk ingredient sales advance quests requiring coins earned by serving customers. Successful manual serving continues to advance those quests.
  - Verification: The isolated-database integration test reproduced the bug before the fix (quest progress increased by 6 after a sale). `node --test --test-concurrency=1 test/sell-quest-progress.test.js test/serve-flow-v2.test.js test/quests.test.js` passed 13/13 after the fix; `npm run lint` and `git diff --check` passed.
  - Result: The sale-specific 1B regression is fixed; the remaining quest producers, blessing atomicity, compensation and release gates are not complete.
  - Next step: Continue 1B in order, preserving replay safety and transaction boundaries.

- [x] Completed Phase 1A dependency security remediation
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Reviewed and merged #269, whose lockfile updates match the already validated local `cross-spawn` 7.1.2, `semver` 7.8.6, and `ws` 8.23.4 resolutions.
  - Behavior impact: The default branch now has the patched dependency resolutions; no player-facing copy or production data was changed.
  - Verification: #269 reported passing Node 20/22/24 builds before merge; GitHub confirmed merge commit `ddf013c6f092373cf616545a5a5040dc5cbc5d73`. A subsequent GitHub check returned zero open Dependabot, code-scanning, or secret-scanning alerts. `npm audit --package-lock-only` reported zero vulnerabilities, and `npm ls ws cross-spawn semver minimatch --package-lock-only` confirmed the local patched resolutions. Prior clean-install validations passed all 639 tests and lint on Node 20, 22 and 24.
  - Result: The dependency/security slice is complete. Remaining #257, #259, #264, #265, #266 and #267 require current-base review and passing checks before any merge; #264's previous diff downgraded minimatch and must not be merged without re-review. Recheck all PRs and alerts before release.
  - Next step: Begin 1B quest and blessing integrity under Contract 1.

- [~] Merged refreshed minimatch update and documented lint requirements
  - Date: 2026-12-30
  - File(s): `README.md`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Rechecked the dependency PRs after Dependabot updated their heads; clarified the existing ESLint Node engine requirements without changing the production runtime minimum.
  - Behavior impact: #258 now resolves minimatch 11.0.31 and its dependencies to the same versions already validated locally; the previously reviewed 11.0.12 proposal is superseded. No gameplay or production data was changed.
  - Verification: `gh pr checks 258 --watch --interval 10` reported passing Node 20/22/24 builds before merge; the CodeQL result was neutral and checklist enforcement was skipped. The prior clean-install Node 20/22/24 validations cover these local minimatch resolutions. `npm run review:guard` and `git diff --check` passed after the README edit.
  - Result: GitHub confirmed #258 merged as `ab363bd1f44ed31e5d177c578dc935e31402140b`; its two minimatch alerts no longer appeared in the subsequent open-alert check. Five alerts remain open on the default branch: #35 for ws, #36, #37 and #39 for cross-spawn, and #38 for semver. #264 was also refreshed and proposed minimatch 11.0.28 rather than its earlier vulnerable 11.0.18; after #258 merged it became conflicting. A Dependabot rebase was requested, and its new diff must be reviewed to avoid downgrading 11.0.31. Other PRs and GitHub alert reconciliation remain open.
  - Next step: Recheck remaining PR heads, lockfile changes and checks after the default-branch updates; do not merge stale or downgrading resolutions.

- [~] Continued Phase 1A validation and PR review
  - Date: 2026-12-30
  - File(s): `package.json`, `package-lock.json`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Reviewed current dependency PR diffs and checks; merged #268 after its Node 20/22/24 checks passed and aligned this branch's `node-cron` resolution with 4.6.2. Requested Dependabot rebases on #257, #259 and #265; their updated checks and merge readiness remain outstanding.
  - Behavior impact: `node-cron` is updated from 4.6.0 to 4.6.2; the other patched dependency resolutions remain unchanged. No player-facing copy or production data was changed.
  - Verification: In separate isolated validation copies, `npm ci --no-audit --no-fund`, `npm run lint`, and `npm test -- --test-reporter=dot` passed with Node 20.20.2, 22.23.2 and 24.20.0, each running all 639 tests. `npm audit --package-lock-only` reported zero vulnerabilities; `npm run check:syntax`, `npm run review:guard`, and `git diff --check` passed in the workspace. GitHub confirmed #268 merged as `6b8e333ff5ff804de920b45217879ceef032db51`.
  - Result: Seven Dependabot alerts remain open on the default branch: #34 and #40 for minimatch, #36, #37 and #39 for cross-spawn, #38 for semver and #35 for ws. The local lockfile contains versions at or above the patched versions for all seven; these local changes have not been merged to the default branch. #258 and #264 resolve minimatch versions affected by GHSA-p9q2-3w37-w9wr and must not be merged as-is. Other outstanding dependency PRs require refreshed base/checks and review; no alerts were dismissed. The declared Node minimum is still broader than the existing ESLint engine requirement.
  - Next step: Recheck rebased PRs and their checks before any further safe merges, complete the remaining PR review, and retain the release and production-approval gates.

- [x] Corrected the counting milestone notice test
  - Date: 2026-12-30
  - File(s): `test/counting-rewards.test.js`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Fixed the known 2G counting-test mismatch without changing the existing milestone notice or marking the remaining counting implementation complete.
  - Behavior impact: Test expectation now matches the existing approved milestone wording; runtime behavior is unchanged.
  - Verification: `node --test --test-concurrency=1 test/counting.test.js test/counting-rewards.test.js` passed 19/19. After copying the updated test into the isolated clean-install validation copy, `npm test --prefix /home/codespace/.copilot/session-state/1941556a-1b97-4269-b602-32d27e3eb2b3/dependency-validation` passed 639/639. `npm run lint`, `npm run review:guard`, and `git diff --check` passed in the workspace.
  - Result: The previously recorded counting test failure is resolved. Other Phase 1A, 2G, and release gates remain open.
  - Next step: Continue Phase 1A dependency PR review and supported Node-version validation.

- [~] Began Phase 1A dependency remediation
  - Date: 2026-12-30
  - File(s): `package.json`, `package-lock.json`, `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Rechecked dependency alerts and PR #258; updated the affected lockfile resolutions and the existing minimatch override without changing unrelated player-facing behavior.
  - Behavior impact: The lockfile resolves `ws` 8.23.4, `cross-spawn` 7.1.2, `semver` 7.8.6 and `minimatch` 11.0.31; the minimatch update also resolves `brace-expansion` 5.1.6 and `@isaacs/nonrecursive-glob-match` 1.1.14. Existing parent ranges accept these releases. The minimatch minimum is 11.0.31 because a newer advisory also affects the 11.0.12 proposed in #258.
  - Verification: `npm update --package-lock-only --ignore-scripts --no-audit --no-fund ws cross-spawn semver minimatch` passed; `npm ls ws cross-spawn semver minimatch --package-lock-only` and the corresponding isolated installed-tree check showed the patched versions. `npm audit --package-lock-only` found zero vulnerabilities. The GitHub advisory check found no matching advisories for the six updated resolutions. `npm ci --prefix /home/codespace/.copilot/session-state/1941556a-1b97-4269-b602-32d27e3eb2b3/dependency-validation --no-audit --no-fund` passed in an isolated copy; `npm run lint --prefix /home/codespace/.copilot/session-state/1941556a-1b97-4269-b602-32d27e3eb2b3/dependency-validation` passed; focused database, Discord and game tests passed 59/59. The isolated `npm test --prefix /home/codespace/.copilot/session-state/1941556a-1b97-4269-b602-32d27e3eb2b3/dependency-validation` passed 638/639; the sole failure is the previously recorded counting-notice mismatch. `npm run review:guard` and `git diff --check` passed.
  - Result: The five existing GitHub Dependabot alerts were still open when checked; the local lockfile changes have not been merged to the default branch. Code and secret scanning returned no open alerts. PR #258 remains behind and proposes a version affected by newer advisory GHSA-p9q2-3w37-w9wr; no PRs were merged or alerts dismissed. The installed dependency test used Node 24; Node 20/22 validation remains open. Existing ESLint 10.15.0 requires Node ^20.19.0, ^22.13.0 or >=24 despite the repository's broader declared minimum.
  - Next step: Resolve the existing counting test in its planned slice, validate supported Node versions and review the remaining dependency PRs and their checks before any approved merges. Do not mark 1A or release gates complete until their outstanding checks are resolved.

- [x] Completed Phase 0 and reconfirmed quest notice
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Marked the Phase 0 inventory exit complete and retained the existing approved Seasonal Supper Rush notice after the maintainer reviewed its evidentiary limitation.
  - Behavior impact: Planning only; no gameplay, campaign, production data or approved wording changed. Ambiguous season occurrences are skipped as recorded below.
  - Verification: Reviewed the Phase 0 checklist, source inventory, restart boundaries and the maintainer's notice selection. Prior baseline results and the existing counting-notice test failure remain recorded; implementation and production checks were not run.
  - Result: The baseline and required planning decisions are recorded. Snapshot implementation, writer coordination, quest claim preservation, dependency fixes and release validation remain outstanding in later phases.
  - Next step: Begin Phase 1A in sequence; recheck current GitHub state before acting and retain each implementation and release gate.

- [x] Selected skip behavior and completed snapshot source inventory
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Replaced the hold-and-reconcile policy for ambiguous season occurrences with skipping them; recorded aggregate skip reporting, startup mutation ordering, canonical profile selection and remaining implementation test gates.
  - Behavior impact: Planning only. Assignments without reliable current-occurrence evidence receive no quest compensation; the News gift and its separate reconciliation rules are unchanged. No gameplay or production state changed.
  - Verification: Inspected startup ordering, `getPlayer`, quest instance creation, season rotation, the quest claim helper and profile-lock behavior. No production assignment population or implemented campaign was tested.
  - Result: The source inventories are complete; the snapshot, writer coordination and rotation-safe claim behavior remain implementation work. The approved quest notice still requires a decision because it describes individual missing bowls that assignment alone cannot establish.
  - Next step: Resolve the notice wording, then finish the Phase 0 exit review without marking implementation or production checks as complete.

- [x] Selected restart eligibility for the update gift
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Replaced the previous announcement-send eligibility cutoff with the maintainer-selected designated restart snapshot; retained the News claim and successful-announcement release gate. Specified a separate quest campaign snapshot at the same restart.
  - Behavior impact: Planning only. A profile created after the frozen restart snapshot is not eligible even if it exists by announcement time; no reward amounts, approved copy or existing player state changed.
  - Verification: Reconciled the decision across Contracts 1 and 2, Phase 0 findings and Phase 1D, including startup identity, legacy fallback, repeated restarts and send/snapshot ordering.
  - Result: The staff-hotfix pattern is selected without assuming its startup failure handling or that the historical helper exists on this branch. Current-season quest ambiguity remains on hold; implementation and tests are outstanding.
  - Next step: Validate the proposed snapshot identity and writer boundaries, then implement under the phase gates without silently changing the cutoff.

- [x] Completed source inventories and reviewed snapshot feasibility
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added quest-producer and response-route inventories, recorded lock-key differences, compared the staff hotfix snapshot, and clarified that approved Special item selections do not require reapproval.
  - Behavior impact: Planning and isolated local checks only; no gameplay, campaign, approved reward or production state changed.
  - Verification: Traced all 13 quest event types and registered command response families; inspected historical hotfix commit `28d4ba9`. The isolated social/board test command passed 4/4; additional mocks exercised the social response helper and installed Discord library's defer/delete methods.
  - Result: Single-item selling incorrectly advances general serve-coin quests; double-craft cook counting needs review. Startup snapshots are reusable but cannot alone prove an old season occurrence or a different announcement-time cutoff. Actual Discord failure recovery and future implementation tests remain open.
  - Next step: Resolve remaining assignment/gift cutoff evidence without changing approved claim behavior, then implement the recorded fixes and technical activation checks under the existing phase gates.

- [x] Consolidated plan and continued Phase 0 inventory
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Consolidated duplicate baseline notes, removed the retired backfill notice, reconciled approved-copy status, refreshed GitHub status and extended seasonal-eligibility and command-window traces.
  - Behavior impact: Planning and local read-only checks only; approved wording and deliveries remain unchanged, and no gameplay, dependency, GitHub or production state was changed.
  - Verification: Inspected season and quest-assignment code and response wrappers; a local season calculation confirmed that the same season label recurs after four 28-day periods. Rechecked open GitHub alerts and PR checks; existing baseline failures remain recorded.
  - Result: A matching season label alone cannot establish the current occurrence; the maintainer chose to hold ambiguous assignments for reconciliation. The upgrade wrapper has a deferred-response fallback requiring testing. Phase 0 inventories and eligibility/notice reconciliation remain open.
  - Next step: Complete the bot-wide response inventory and resolve provable assignment/campaign eligibility and related copy concerns before implementation; retain all release and activation gates.

- [x] Drafted shared-order release wording
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added concise News and expanded game-update wording for shared-order contributor details.
  - Behavior impact: Planning copy only; no live content or game behavior changed.
  - Verification: Reviewed the existing release-copy shapes and preserved the other approved wording.
  - Result: The new lines await approval and the complete News render remains subject to its existing Discord-limit check.
  - Next step: Approve the new wording and verify the full rendered News menu before release.

- [x] Added shared-order contributor details
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added current-order contributor/ingredient/quantity display and the maintainer's choice to show contributed Fishing ingredients to all party viewers.
  - Behavior impact: Planning only; no menu, contribution or skill behavior changed.
  - Verification: Traced existing contribution persistence, aggregate progress, current-order/refresh rendering and both contribution routes.
  - Result: Existing contribution rows support the display without a new ledger; layout review and implementation tests remain required.
  - Next step: Implement the display in Phase 2C, preserving existing gameplay and permission rules.

- [x] Added active-blessing and command-window investigation
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added active-recipient and cooldown cases to the blessing stage and expanded error-window handling to all bot commands at the maintainer's request.
  - Behavior impact: Planning only; no blessing rules or bot code changed. New player-facing error drafts require approval.
  - Verification: Traced `grantBlessing`, slash visit, modal/picker blessing paths and the shared social `errorReply`/`componentCommit` handlers.
  - Result: The current active-blessing rule rejects the action, and deferred-reply deletion is an identified investigation target, not a confirmed root cause for every report.
  - Next step: Complete the bot-wide callsite inventory, approve new copy, and implement/test the 1B and 1E contracts under their phase gates.

- [x] Selected assignment-based seasonal quest compensation
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added current-season assignment eligibility, administrative completion, normal full-reward claim, already-claimed exclusion and season-boundary/retry safeguards.
  - Behavior impact: Planning only; no quest state or rewards were changed. The separately approved update gift is unchanged.
  - Verification: Traced quest instance creation, completion bookkeeping, seasonal rotation and both existing quest claim paths.
  - Result: The compensation approach is selected; assignment capture, claim preservation and player-facing copy remain release gates. Historical serve credit is not reconstructed.
  - Next step: Review and approve the new notice and release-copy wording; implement and validate the contract only after remaining phase gates are met.

- [x] Removed historical quest backfill from release scope
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Replaced the backfill contract and implementation gates with the maintainer-requested exclusion; retained future quest-progression fixes.
  - Behavior impact: Planning only. A separate quest compensation approach remains undecided and is not merged into the approved update gift.
  - Verification: Reviewed quest instance creation, seasonal rotation, progress, and claim handling; inspected affected release-copy and phase references.
  - Result: The former retroactive notice is retired; News and game-update claims of restored credit are explicitly blocked pending revised approval. The maintainer reports no other database backups; no independent action-and-credit history has been established.
  - Next step: Assess saved assignment evidence and obtain any compensation and replacement-copy decisions; retain other Phase 0 and release gates.

- [x] Recorded aggregate profile evidence
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Reviewed the maintainer's count-only global/older-guild-profile comparison.
  - Behavior impact: Planning only; no individual player data or production files were shared or changed.
  - Verification: Compared the aggregate with the existing global-profile lookup and legacy fallback.
  - Result: Six potential overlaps warrant migration-aware handling; the counts do not prove migration or gift eligibility, and Phase 0 remains open.
  - Next step: Establish reliable successful-send snapshot and legacy fallback handling; continue seeking provable quest action-and-credit evidence.

- [x] Recorded production-backup schema metadata
  - Date: 2026-12-30
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Reviewed maintainer-provided table and column names for quest backfill and profile eligibility.
  - Behavior impact: Planning only; no production rows, credentials, or database files were shared or changed.
  - Verification: Compared the supplied schema metadata with checked-in quest, profile, shared-order, and idempotency storage.
  - Result: A durable individual serve-and-credit history and legacy migration lineage are not established by the schema; affected backfill remains blocked.
  - Next step: Assess any independent history and verify backup consistency and eligibility evidence without exposing player records.

- [x] Recorded production storage confirmation and isolated staff baseline
  - Timestamp: 2026-12-28T07:30:31Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded the maintainer's confirmation that production uses global player storage and that player data is accessible on PebbleHost; completed the local Courier source trace.
  - Behavior impact: Planning and read-only investigation only; no production data, game code or dependency state changed.
  - Verification: Additional Takeout/social/profile tests passed 57/57. The staff suite passed 23/23 using a temporary copy and isolated database; the earlier database-disabled invocation passed 22/23 and its wrapper failed for lack of a database.
  - Result: Production quest history and reliable creation evidence remain unverified; no backfill is authorized based on the local schema alone.
  - Next step: Establish a safe read-only way to inspect relevant production history or sanitized evidence; retain all implementation and release gates.

- [x] Clarified counting destination invariants
  - Timestamp: 2026-12-28T07:14:20Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Clarified the fixed counting campaign's production-wide once-only boundary, destination freeze and separate private-canary state.
  - Behavior impact: Planning only; no counting or delivery behavior changed.
  - Verification: Checked `resolveCountingSettings` and its canary/production channel selection against the approved one-time startup contract.
  - Result: A channel change or private canary cannot silently rearm or consume the production campaign.
  - Next step: Implement and test the invariant in 2G.

- [x] Confirmed Special stock attribution
  - Timestamp: 2026-12-28T07:14:20Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded the maintainer's choice to use event-eligible stock first when cooking from mixed stock.
  - Behavior impact: Planning only; no game inventory or scoring behavior changed.
  - Verification: Traced existing Kitchen batch collection and cooked-bowl aggregation; both require provenance to persist beyond their current boundaries.
  - Result: The cooking attribution choice is resolved; end-to-end inventory and serving attribution remains an activation gate.
  - Next step: Design and test the complete replay-safe provenance path in 2E.

- [x] Confirmed additional quest action credit
  - Timestamp: 2026-12-28T07:14:20Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded the maintainer's choices to count automated Takeout serves, qualifying shared-order servings for each contributor, and successful Prep Chef ingredient purchases toward applicable quests.
  - Behavior impact: Planning only; implementation must preserve quest windows, tier/NPC predicates, contributor identity and retry safety. Cooking alone remains excluded from serve quests.
  - Verification: Mapped the current Takeout catch-up, shared-order completion and Prep Chef mutation paths; no gameplay code or production data changed.
  - Result: The quest-action product decision is resolved; historical credit remains evidence-bounded.
  - Next step: Implement and verify the specified producer paths in 1B after Phase 0 exits.

- [x] Clarified global-profile gift eligibility
  - Timestamp: 2026-12-28T07:14:20Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded the maintainer's choice that an existing shared profile is eligible in global mode regardless of the server used to claim.
  - Behavior impact: Planning only; per-guild mode retains the existing approved rule and claims remain once per user/update.
  - Verification: Reconciled the decision with `getPlayerStorageServerId` and legacy-profile fallback; production mode and creation evidence still require verification.
  - Result: The global-mode product decision is resolved without assuming a migrated profile's creation timestamp.
  - Next step: Verify deployment configuration and implement/test the cutoff and legacy-profile handling in 1D.

- [~] Recorded Phase 0 baseline and source inventory
  - Timestamp: 2026-12-28T07:14:20Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded lint and focused-test results, GitHub/lockfile status, quest and profile-mode gaps, upgrade guards, Courier/counting persistence, and Special source/reward checks.
  - Behavior impact: Planning and read-only investigation only; no gameplay, dependencies, GitHub alerts/PRs or production data changed.
  - Verification: `npm run lint` passed; the targeted test command above returned 104 passed and 1 known counting-copy assertion failure. Current alert and PR checks were read-only.
  - Result: Phase 0 remains blocked on historical backfill evidence, profile eligibility and quest-action decisions; event feasibility/rendering and Courier verification remain explicit.
  - Next step: Resolve maintainer decisions, keep unprovable backfill writes disabled, and complete remaining applicable Phase 0 checks without bypassing later activation or production gates.

- [x] Consolidated implementation sequencing
  - Timestamp: 2026-12-28T07:07:06Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added a phase-ordered execution map with prerequisites and focused exits; combined rescue/blessing/sell routing into 1E and removed duplicate Courier notice instructions.
  - Behavior impact: Planning only; approved copy, settings, event configuration, backfill evidence requirements and release gates are unchanged.
  - Verification: Cross-checked the sequence against the repository change-plan template and existing feature contracts; no product code or production state changed.
  - Result: Shared work is grouped by touchpoint while retaining phase exits and blocked-write/activation safeguards.
  - Next step: Complete Phase 0 and implement each slice with its focused tests and change-log updates.

- [x] Resolved House reminder access check
  - Timestamp: 2026-12-28T06:58:17Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Specify an existing combined-access check before the approved vote-expiry DM and tests for paid access and suppression.
  - Behavior impact: Planning only; suppress a vote-expiry reminder when any House access remains rather than send it after paid access ends.
  - Verification: Checked the vote and subscription access helpers in `src/game/subscriptions.js`; no product code or production data changed.
  - Result: Approved wording is retained and the paid-access decision is recorded.
  - Next step: Implement and validate the reminder in Phase 2A.

- [x] Added per-notice delivery review
  - Timestamp: 2026-12-28T06:57:06Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded approval of the House-reminder and partial-claim wording; added delivery choices for notices and retained already-approved public-channel, thread, DM, notice-card and ephemeral destinations.
  - Behavior impact: Planning only; no product behavior changed. Delivery choices left unchecked require maintainer review.
  - Verification: Reviewed the copy packet and formatted delivery selections as Markdown task checkboxes; retained the maintainer's edited wording and existing destination requirements.
  - Result: Per-notice presentation remains selectable. The House reminder needs a paid-access wording/behavior check before release.
  - Next step: Select one delivery option per notice and resolve the paid-access case.

- [x] Reconciled approvals and completed Courier and settings contracts
  - Timestamp: 2026-12-28T06:49:03Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Recorded the maintainer's completed item/menu audit and approved Dockside bundle; added settings defaults, a separate House reminder at vote expiry, accepted-first Courier matching, durable retry/partial-failure handling, partial-capacity event claims, and the counting-test correction. Refreshed GitHub alert/PR status.
  - Behavior impact: Planning only; no product behavior or GitHub state changed. The new House-reminder and partial-claim copy remains unapproved.
  - Verification: Traced existing acceptance/serve, bowl choice, user-lock expiry and reminder paths; checked alert/PR status and affected dependency trees. `node --test --test-concurrency=1 test/counting-rewards.test.js`: 8 passed, 1 failed on the known stale expectation. `npm ls ws semver cross-spawn minimatch --all` reported an invalid installed ESLint version and a local/lockfile mismatch.
  - Result: Approved decisions are recorded; deployment, planned migrations, widget/canary checks, dependency remediation and the counting-test correction are not yet performed.
  - Next step: Approve the two new copy drafts; implement and validate the outlined slices without changing approved rewards or guessing backfill evidence.

- [x] Refined implementation gaps and added giveaway response requirement
  - Timestamp: 2026-12-28T00:45:48Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Clarified serve-only evidence and profile-scoped backfill markers; Courier acceptance/capacity parity; forage-only copy; one-time counting marker; gift campaign and proposed reward; temporary-skill upgrade locks; proposed leaderboard ties; and ephemeral VALOR fulfillment command.
  - Behavior impact: No product behavior change; documentation-only. Gift amounts, tie policy, and revised forage copy require review.
  - Verification: Inspected quest, order acceptance/serve, default vote reward, and VALOR handler/defer paths; checked updated plan references and draft approval gates.
  - Result: Historical missing-credit evidence remains unproven; existing VALOR response payloads request ephemeral but dev admins currently receive a public initial defer.
  - Next step: Approve or revise the proposed gift, tie policy and forage copy; perform Phase 0 evidence and runtime checks before implementation.

- [x] Shortened the News entry
  - Timestamp: 2026-12-25T07:41:49Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Condensed the News entry while retaining its topics, the maintainer's update-gift wording, and the longer game-update post.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Parsed the News entry as JSON and measured the draft text; full rendered-menu validation remains a release gate because dynamic content also contributes to the message.
  - Result: News copy is shorter and remains unapproved.
  - Next step: Review the copy and validate the complete News menu before release.

- [x] Polished the News draft and aligned release copy
  - Timestamp: 2026-12-25T07:35:41Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Polished the maintainer-edited News entry while retaining version `0.7.1`; drafted a replacement Upcoming Updates section and aligned the game-update post with the News wording.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Parsed both News JSON drafts and checked their shapes, the three unchecked approval markers, matching announcement wording, and game-update title/body lengths.
  - Result: Pass; all three drafts remain unapproved and release metadata remains subject to verification.
  - Next step: Review the copy and confirm the version, release date, and shipped features before publication.

- [x] News menu draft converted to the versioned news-file entry format
  - Timestamp: 2026-12-25T07:11:10Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Replaced the News title/body draft with the `sections[].entries[]` JSON shape, proposed version `0.7.0`, and left the release date explicitly TBD.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Parsed the drafted entry as JSON and confirmed its fields match the existing news-entry schema.
  - Result: Pass; version remains proposed and the entry is not marked live or approved.
  - Next step: Review the version/copy and set the release date before adding it to `content/news.json`.

- [x] Drafted in-game News and game-update announcement copy
  - Timestamp: 2026-12-25T07:08:46Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added two unapproved player-facing announcement drafts covering planned game changes; excluded internal health/security work and deferred release metadata until scheduling.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Confirmed both drafts remain unchecked for approval and follow the game-update title/body format; body length remains within the documented 3,500-character limit.
  - Result: Pass; copy is present for maintainer review and is not marked final or live.
  - Next step: Review both drafts, approve or edit the wording, and assign release metadata when ready.

- [x] Button icon-name table and Courier label behavior clarified
  - Timestamp: 2026-12-25T06:56:25Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Replaced grouped no-emoji lists with per-button rows and a blank icon-name column; specified the Courier button renders its icon before the unchanged `Courier` label.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Checked table row structure, blank icon-name cells, and Courier label references.
  - Result: Pass; icon selection remains for maintainer input and labels are explicitly preserved.
  - Next step: Fill icon names, then finish the full Phase 0 button callsite audit.

- [x] Courier button icon and emoji-audit requirements added
  - Timestamp: 2026-12-25T06:50:21Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Added the Courier button icon requirement, a source-scan list of buttons currently without emoji, and Phase 0/approval gates for a full audit and documented exceptions.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Static scan of legacy `ButtonBuilder` and Components V2 helper callsites; checked the updated plan references and checklist.
  - Result: Pass; initial gaps are listed, with the exhaustive inventory and icon mapping retained as a pre-implementation gate.
  - Next step: Complete the full button callsite audit and approve icon assignments/exceptions in Phase 0.

- [x] Plan structure and maintainer decisions consolidated
  - Timestamp: 2026-12-25T06:29:29Z
  - File(s): `docs/plans/2026-12-16-noodle-story-reliability-live-ops-security.md`
  - Checklist item(s): Removed the redundant worksheet, integrated reviewed answers into the implementation contracts, updated section references, and retained unresolved gates.
  - Behavior impact: No product behavior change; documentation-only.
  - Verification: Reviewed section headings and approval states; searched for stale worksheet, TBD, and DRAFT references.
  - Result: Pass; approved decisions are centralized and unresolved implementation/release gates remain unchecked.
  - Next step: Complete Phase 0 inventory before implementation.
