# Change Plan: Market Economy Hotfix and Upgrade Audit

This plan follows the section order and execution protocol in `docs/CHANGE_PLAN_TEMPLATE.md`. Task status is tracked in the session SQL database; execution and remaining release blockers are recorded below.

Operating rules: preserve authentication, player state, retry semantics and snapshots; reuse existing helpers; make only scoped changes; update this plan after each code change, record exact verification results, and stop on regressions. Do not advance to the next phase before its exit criteria are satisfied. If a change fails, revert only the change made for this hotfix, never pre-existing user work.

## Plan Metadata

- Title: Market economy hotfix and upgrade/staff balance audit.
- Branch: `hotfix/market-economy`, isolated worktree based on refreshed `origin/main` at `8955c61`.
- PR: #263, targeting `main`; the restart-based refund change requires fresh review.
- Owner: implementing engineer; release owner to be confirmed.
- Start date: 2026-12-20.
- Target merge date: not set.
- Scope summary: fix market purchase pricing and daily stock, rebalance the approved upgrade/staff effects, automatically refund affected staff owners, update displays and preserve the player-facing news entry.
- Non-goals summary: no player reset or unapproved effects; do not touch the December 16 work.

### Approved expanded balance scope

The approved expanded implementation plan is tracked in the session plan. Its confirmed targets supersede earlier audit-only restrictions below; previous Merchant terms and refund safeguards remain unchanged. The user-approved news copy below supersedes the earlier Merchant-only copy.

| Effect | Approved target |
| --- | --- |
| Master Chef | 0.05625 per level; 90% cap and maximum with 20 Manuals. |
| Host | 0.015625 per level; +50% at maximum with 20 Manuals. |
| Forage Manager | Shared cooldown reduction 0.05 per level, separate harvest reduction 0; forage, fishing and harvest reach 80% with maximum Manuals. |
| Gardener | Harvest seed chance 0.03125 per level, 50% maximum with 20 Manuals; preserve first-level auto-harvest. |
| Sommelier | Separate standard-cook failure reduction (0.003125 per level), minigame rescue (0.03125), and rare/epic quality (0.03125). |
| Combined quality rolls | Cap combined quality input including blessing at 0.9 for cooking rolls, not the direct serve multiplier. |
| Ambient Lighting, Art, Staff Quarters, Bait Mastery, Forager, Apprentice, Storyteller | Retain rates; assess interactions and clarify effective behavior and breakpoints. |

Fix same-day market-stock replenishment, preserving daily rollovers and explicit resets. Refund 50% of cumulative frozen pre-change costs for each owned level of affected Master Chef, Host, Forage Manager, Gardener and Sommelier, in addition to the existing Merchant entitlement. Refund 50% of cumulative Ambient Lighting upgrade costs as well. Combine the refund in the player's balance and player-facing copy without individually calling out each source; keep itemized entitlements in the internal ledger for audit and replay protection. Preserve replay protection if the Merchant campaign was already paid.

### Restart-based refund release

The user approved automatic payout on the first hotfix restart instead of relying on a host terminal or an admin command. Before importing command handlers, starting webhooks or jobs, or logging in to Discord, the bot freezes eligible profile levels, amounts, source identities and revisions in durable snapshot tables. It then atomically applies the frozen entitlements and records the existing payout ledger and campaign completion. Successful reboots do not pay twice; a failed payout leaves the snapshot in place, rolls back all credits and prevents the bot from starting. A changed source profile causes a visible revision conflict rather than recalculating the snapshot.

The snapshot is not a database backup. This startup gate cannot detect or stop old instances or other writers: the operator must establish the stopped-writer boundary and verify a restorable backup before the first hotfix restart. The ordinary delayed startup backup runs too late to protect this payout. If the hotfix has already run, the snapshot cannot reconstruct earlier levels.

### Confirmed behavior and acceptance contract

- Merchant: change the configured rate from 8% to **2.34375 percentage points per level**. At 20 Merchant and 20 Training Manuals, the raw Merchant discount is 75%; at 20 Merchant without Manuals it is 46.875%. Merchant 9 plus Manuals 12 gives 28.6875% before rounding. Existing purchased levels and future purchase costs remain unchanged; no levels are reset.
- Refund: automatically credit each eligible profile **50% of cumulative catalog cost** for each owned staff member whose benefits are reduced by an approved adjustment, including those named in the expanded scope above. No refund for staff that are unchanged or only improved, or for Training Manuals, which are an upgrade rather than staff. Use owned staff levels at the applicable pre-adjustment cutoff; later purchases are ineligible. Award once per eligible profile and affected staff member, preserving levels and excluding refunds from lifetime coins-earned and quest/achievement earnings.
- For each eligible staff member, calculate `floor(sum(calculateStaffCost(preChangeDefinition, level)) / 2)` for `level` from zero through owned level minus one. Freeze the pre-change cost definitions and per-profile cutoff levels as part of the rollout, not prices from a future catalog. This is a catalog-based estimate, not a claim about historical spend. Example at current rates: Merchant level 9 costs 38,361c cumulatively and receives 19,180c; level 20 costs 1,401,269c and receives 700,634c. Validate levels and amounts explicitly, and report exceptional records for resolution rather than silently inventing or discarding entitlements.
- Make refunds automatic for all eligible profiles, including inactive players, using an auditable, retry-safe rollout with a consistent pre-adjustment snapshot. Respect canonical global versus server-specific profile ownership, legacy-profile recovery, profile locks/revisions and caches; never grant once per guild when a user has one global profile. Capture the snapshot and apply the change under an explicitly coordinated maintenance/deployment boundary so old and new bot instances cannot alter eligible levels or overwrite balances during processing. If that boundary or canonical ownership cannot be guaranteed, block rollout rather than pay from an inconsistent snapshot.
- For a positive, valid regular unit price `R`, start with the better of `R` and any valid, currently active Market Help price; apply the Merchant discount and round upward to integer coins. The final price must be at least `ceil(R / 4)` and 1c, and no greater than `R`: the combined Market Help and Merchant discount cannot exceed 75% of the current regular price. Retain the market's existing integer price contract; explicitly handle missing, negative, nonfinite or otherwise invalid prices rather than treating missing content as a free purchase. If a genuinely free price is supported, it must be distinguishable from missing/invalid data.
- Market Help applies to single-item, multi-buy and Prep Chef purchases, and their previews must match the applicable purchase price for the same player, item and market state. Preserve its existing item/day eligibility, selection and expiry.
- Prevent same-price, same-player market-item buy/resell profit: the effective resale unit price is the lesser of the existing regular sell price and the player's lowest currently available buy price, including active Market Help and Merchant, using the same regular-price snapshot. Apply to sell picker and all market-item sale paths and account for resilience's sellability checks. Preserve independent fish sale pricing where fish are not market items. This does not guarantee protection against changes across days or actors without purchase-cost tracking; report residual cross-day, cross-player and stock/perk risks.
- Prep Chef commits actual purchased quantities even when a purchase is legitimately free, instead of using positive total cost as its success condition. Do not make absent/invalid-priced items free.
- Fix the direct purchase path's observed duplicate inventory addition: `addIngredientsToInventory` already mutates inventory, after which the path adds again. Add the purchased quantity exactly once, charge/decrement stock for that same quantity, and preserve intended capacity limits, quest progress, tutorial and transaction behavior.
- Other upgrade/staff effects: implement the approved expanded scope above; retain unlisted effects. An effect above 100% is not automatically wrong when it is a multiplier, additive bonus, weight, capacity or feature flag.

### APPROVED player-facing news copy

Add this short `player_update`  to `content/news.json` at the end of implementation keeping date and version naming consistent and green button behavior as it should be, after verifying the changed behavior and refund rollout design:

- **Balance:** Several staff benefits now progress more smoothly, with clearer limits and effect descriptions.
- **Refund:** Eligible shops will receive a 50% cost refund for affected staff levels and your levels stay the same.


## Pre-Implementation Checklist

- Pending — security/auth gates preserved; no production player data read, written or exported during tests.
- Pending — idempotency keys, retry semantics, profile locks and transaction boundaries preserved.
- Pending — refund eligibility and catalog costs frozen at the cutoff; each qualifying staff refund and player balance are committed atomically exactly once, including after restarts, concurrent attempts and partial failure.
- Pending — order-acceptance and order-board snapshots, capacity, inventory, stock, coins and player/server scope preserved.
- Pending — failures for unavailable or malformed prices, sold-out items, full storage and insufficient funds are explicit and leave state unchanged.
- Pending — runtime, staff/upgrade display, market previews, documentation and any approved release notes agree.

## Phase 0 - Baseline Safety and Inventory

Exit criteria: all items verified.

- Refresh `origin/main` after approval; inspect the exact base and confirm branch/worktree destination are unused. Create a new branch and separate worktree from that ref. Do not stash, switch, overwrite, move or commit the current worktree's pending changes or December 16 plan. Capture both worktree statuses and base commit.
- Once implementation is authorized and the isolated worktree exists, immediately copy this template-based plan into a new, distinct permanent `docs/plans/YYYY-MM-DD-market-economy-hotfix.md` file there, using the actual start date and a non-conflicting name. Maintain it after each edit, include it in the hotfix's deliverable/diff, and retain it after completion; do not overwrite or include the December 16 plan. The permanent document becomes the implementation source of truth; keep the session plan and SQL task state aligned. Do not create the repository file in plan mode or commit without authorization.
- Capture baseline command outcomes in the isolated worktree: `npm run lint` and `node --test --test-concurrency=1 test/upgrades.test.js test/staff.test.js test/effects-runtime-integration.test.js test/prepChefMessages.test.js test/components-v2.test.js test/resilience.test.js test/inventory.test.js`. If dependencies are missing, record the failure and install only then, using the project's existing package-manager conventions.
- Confirm the isolated worktree has its own empty `data/` directory, not a symlink or copy of the user's database. `openDb()` defaults to the worktree's `data/noodlestory.sqlite`, and importing the command module can open it; run tests only with an isolated synthetic database or `NOODLE_SKIP_DB=1` when database access is unnecessary. Never point tests at the original or production database.
- Trace player storage, global-profile and legacy recovery, database transactions, locks, caches, and existing migrations to specify a safe compensation run. Determine the authoritative profile identity and ensure offline profiles are included without crediting legacy duplicates. Confirm the deployment can establish the required maintenance boundary and recovery procedure; do not access production player data during investigation.
- Trace shared pricing and all callsites on the refreshed base, including `applyMarketDiscount`, Market Help, regular and unlimited stock, direct/bulk/Prep Chef buys, picker previews, direct/bulk sells, fish fallbacks, and resilience/deadlock detection. Record a callsite matrix including purchase pricing, sell pricing, state mutation and locking.
- Audit **every** `effects_per_level` entry and special-case staff/upgrade behavior from both content catalogs. For each, record source/max level, unit and type, Manuals amplification, unlock and staff-slot reachability, raw min/representative/max and relevant combinations, every runtime consumer and display, stacking, rounding, caps/floors, effective outcome, breakpoints/wasted levels, observed risk and recommended threshold or rationale for no change. Include `prep_chef`, gardener flags, manager's two cooldown keys, `u_manuals`, shared effects, quality, probabilities, weights, capacities, costs and economic feedback.
- Use synthetic player profiles and existing fixtures only; do not inspect the live SQLite database. Evaluate reachable max combinations rather than assuming all staff can be maxed simultaneously. Distinguish derived arithmetic from tested runtime outcomes.
- Document findings, effect-specific thresholds, trade-offs, expected compensation costs and limits here. Implement only the separately approved expanded scope above.
- Freeze banned patterns: nonfinite/negative or implicit free paid prices; unbounded combined discounts; free-purchase success based on cost; duplicate inventory addition; same-price profitable market resale; raw-price previews of effective-price purchases; new lock/idempotency bypasses.
- Implement pricing and the duplication/commit corrections before presentation cleanup; retain unrelated behavior and investigate any additional cross-system findings rather than silently expanding scope.

### Effect inventory and proposed follow-ups

The historical baseline below includes 20 Manuals (1.6x); maxed combinations require sufficient staff slots and unlocks. Approved changes and their intended endpoints are listed in the expanded scope above.

| Source | Maximum raw effect / runtime finding | Assessment |
| --- | --- | --- |
| Prep Station | +5 batch bowls, in steps of four levels | Capacity, not a probability; retain. |
| Stove Quality | 10% ingredient save; 42% combined with max Sous Chef and Manuals | Bounded for valid levels; retain. |
| Simmer Vats | +100 simultaneous slots | Capacity; retain. |
| Rapid Simmer | 50% reduction; runtime caps at 90% | Bounded; retain. |
| Premium Ladles | +20 bowls | Capacity; retain. |
| Pantry Expansion | +600 ingredient capacity | Capacity; evaluate progression costs separately. |
| Cold Cellar | 50% reduction; runtime caps at 95% for eligible fresh items | Bounded; retain. |
| Secure Crates | +600 bowl storage | Capacity; evaluate progression costs separately. |
| Seating | +400 daily orders; board hard cap 500 | Verify configured base; levels can be wasted if cap reached. |
| Hospitality | +20% REP; additive with Storyteller before multiplication | Reward multiplier, not probability; simulate combined rewards. |
| Ambient Lighting | +10% quality bonus; combines with Host and affects both quality weights and serve rewards | Assess combined high-end payout/quality. |
| Art | +50% variety input, multiplied by NPC rarity factors | Relative weight, not 50% chance; check player-facing explanation. |
| Staff Quarters | +10 slots, floored at each whole slot | Half-slot levels have no immediate effect; disclose breakpoint. |
| Training Manuals | +60% staff effects; affects flat, chance, weight and flag values | Major cross-system amplifier; audit with every staff effect. |
| Garden Beds | +20 plots | Capacity; retain. |
| Light Reels | 20% fishing cooldown reduction; runtime cap 80% | Bounded; retain. |
| Harbor Cold Storage | +200 protein capacity | Capacity; retain. |
| Bait Mastery | +10% relative rare catch weight, rounded to integer weights | Small levels may do nothing; clarify weight vs probability. |
| Prep Chef | 10 orders per accept; no `effects_per_level` and Manuals do not apply | Fix purchases in this hotfix; retain level cap. |
| Sous Chef | 32% ingredient save; 42% with Stove Quality | Bounded; retain. |
| Master Chef | 128% raw double-craft chance; effective 100% | Recommend a sub-100% cap or rescaled progression, pending approval. |
| Server | +32 flat REP per serve before multipliers | Not a probability; review combined REP economy. |
| Host | +160% quality bonus; +170% with Ambient Lighting | Quality weights and reward multiplier share this value; simulate and consider separate bounds. |
| Forage Manager | 160% forage and 320% combined harvest cooldown reduction; both runtime-capped at 80% | Upper levels/Manuals can be wasted; propose smooth progression. |
| Dishwasher | +64 bowl capacity | Capacity; retain. |
| Forager | +32 forage items, +32% seed chance | Seed chance capped at 50% including base; inspect breakpoints. |
| Gardener | auto-harvest flag active at first level; 80% raw harvest-seed chance capped at 50% | Later levels can be wasted; propose smoother seed progression. |
| Fisher Crew | +80 catches | Quantity, not probability; review stock/storage economy. |
| Merchant | 256% raw before hotfix; proposed 75% maximum with Manuals | Rebalance, positive price floor, resale control and refund in this hotfix. |
| Apprentice | +96% SXP | Reward multiplier; evaluate progression simulation, no automatic cap. |
| Storyteller | +192% REP; +212% combined with Hospitality | Reward multiplier; evaluate compounding with flat REP. |
| Sommelier | 80% raw rare/epic failure reduction and quality bonus | Standard cooking reaches 1% failure floor early; minigame uses reduction as rescue probability. Propose separate semantics and breakpoint review. |

Audit limitations: these are configured maxima and traced consumers, not a demonstrated long-term economic equilibrium. Costs, player behavior, event multipliers, discrete rounding and staff-slot availability require simulations and owner approval before non-market rebalancing.

### Expanded post-change balance assessment

The following are computed at maximum relevant staff level, with 0/10/20 Manuals respectively, no events or blessings, and required features unlocked. Effects are additive inputs unless described as final multipliers. Combined examples require sufficient staff slots; shop level 100 can hold the four maxed staff in the reward example below.

| Effect | 0 Manuals | 10 Manuals | 20 Manuals / interpretation |
| --- | --- | --- | --- |
| Master Chef double-craft chance | 56.25% | 73.125% | 90%; expected batch output is 1.9 times the ordinary batch before bowl-cap truncation. |
| Host quality/reward input | 31.25% | 40.625% | 50%; with max Lighting the direct serve multiplier is 1.6x before later modifiers. Cooking's combined quality input caps at 90%. |
| Forage Manager cooldown reduction | 50% | 65% | 80% for forage, fishing and harvest before the garden's 30-second floor. Max Light Reels stacks multiplicatively with Manager for 84% total fishing reduction, or 38.4 seconds from a 240-second base. |
| Gardener seed chance | 31.25% | 40.625% | 50% per eligible harvest, with the existing cap; first-level auto-harvest remains a flag. |
| Sommelier standard rare/epic failure reduction | 3.125 points | 4.0625 points | 5 points: rare 8%→3%, epic 9%→4%, before other effects and the 1% floor. |
| Sommelier minigame rescue / rare-epic quality input | 31.25% / 31.25% | 40.625% / 40.625% | 50% / 50%; rescue applies independently to each failed bowl. Quality can plateau at the combined 90% cap. |
| Forager items / seed chance | +20 / 25% | +26 / 31% | +32 / 37% with 5% base and no other seed bonus. Item counts and seed rolls have existing capacity, unlock and rounding constraints. |
| Apprentice SXP multiplier | 1.6x | 1.78x | 1.96x before bowl quality, events and rounding. |
| Storyteller with max Hospitality REP multiplier | 2.4x | 2.76x | 3.12x after the flat Server bonus and Host/Lighting multiplier; floors and other modifiers still apply. |

Lighting remains +10% quality input/serve reward at level 50, Art remains a relative input rather than a fixed spawn chance, Staff Quarters gives one usable slot per two levels, and Bait Mastery retains rounded relative weights. Illustrative normalized Art/Bait shares and fixed-seed common/rare/epic rewards are recorded in the change log. Quality multipliers and floors are subsequently applied to serve rewards, including SXP; finite inventory, unlocks, shop slots, daily supply, events and player behavior can materially change realized results. These synthetic calculations do not establish long-term economic equilibrium.

## Phase 1 - Core Implementation

Exit criteria: all items verified and targeted tests pass.

- Update Merchant content to the approved rate and meaningful description. Centralize effective price calculation using existing helpers where possible; preserve compatible existing helper contracts or explicitly sweep and update every dependent callsite.
- Implement the regular-price-based 75% total floor, upward integer rounding and 1c minimum for valid paid items; validate active Market Help and invalid/missing price handling. Use arithmetic and tests that avoid off-by-one errors at exact rounding boundaries.
- Fix direct buy to add `qtyToBuy` once, with matching cost, stock and progress updates. Guard against partial state mutation on rejection and ensure requested versus capacity-limited quantities are consistent.
- Fix Prep Chef commit on purchased quantities rather than `totalAutoCost > 0`, preserving all other order coverage, stock, inventory, currency and message invariants.
- Implement the approved resale cap against the same effective lowest buy price; preserve fish-only behavior and ensure the cap doesn't make deadlock recovery falsely report sellability.
- Implement the approved automatic staff refund using a durable payout ledger with a unique entitlement for the canonical profile, affected staff member and this adjustment campaign. Freeze eligible levels and pre-change catalog costs at cutoff. Snapshot and credit inactive as well as active profiles, atomically recording each payout with its balance change. Handle retries/restarts, concurrent payout attempts, global and per-server modes, legacy profile recovery, malformed records, integer overflow and cache invalidation explicitly; never mark an unpaid entitlement as paid. Do not alter staff levels, lifetime earned coins, quest progress or achievements.
- Apply the refund automatically during the first authorized hotfix startup after the operator stops all other writers and verifies a restorable backup. Creating implementation code does not itself authorize deployment or production access.
- Preserve the persistent `data/` directory when deploying; the bot snapshots and credits before Discord login, webhooks, command handlers and jobs. Surface any snapshot or payout failure and prevent gameplay from starting. Capture the logged aggregate payout for reconciliation.
- The optional offline runner still requires an explicitly verified absolute database path and matching storage mode. Startup uses the normal configured database and storage mode; verify those settings before deployment.
- Remove only dead code introduced by this slice; preserve existing player data, levels and owned items, with backward-compatible persistence changes limited to those required for the refund.

Verification for this phase:
- Run touched-file lint and targeted pricing, inventory, resilience and purchase regression tests.
- Verify exact expected prices for regular prices 1, 2, 3, 4, 7, 12 and 100 at zero discount, reported levels, maximum levels, Market Help and rounding boundaries.
- Exercise rejected/missing/nonfinite inputs and state invariants; demonstrate no same-snapshot positive coin gain through buy/resell, including unlimited-stock and active Market Help cases.
- With temporary synthetic databases, verify the level-9 and level-20 refund amounts, cutoff snapshots, offline profiles, unaffected staff, global and per-server ownership, legacy rows, duplicate attempts, interruptions, transaction rollback, stale revisions and cache visibility. Verify refund changes only coins and the durable payout record.

## Phase 2 - Secondary Modules / Callsite Sweep

Exit criteria: all items verified and targeted tests pass.

- Apply the shared quote consistently in direct buy, multi-buy, Prep Chef and their previews, with Market Help active across all three; check stock, capacity and costs per item. Ensure all selling paths, sell picker and sellability checks see the same effective resale unit price.
- Update Merchant staff picker and overview to display accurate precision and the effective cap, including Manuals and Market Help; distinguish advertised per-level values from effective current values. Verify that prices in the multi-buy picker represent the actual charge rather than the regular base price.
- Preserve existing interaction owner checks, component contracts, active-player locks, idempotency cache, progress and fallback behavior. Verify repeated accept and orders-board visits cannot double-buy covered ingredients.
- Review direct and bulk inventory helper semantics, including mixed success/failure, to prevent partial writes or discrepancies introduced by the change; limit fixes to the affected paths.
- Update only directly related player-facing descriptions/documentation, clearly explaining the 75% combined limit, Merchant rebalance, Market Help scope and any resale impact.
- Prepare detailed player-facing refund messaging stating eligibility, the 50% catalog-cost basis, automatic delivery, unchanged levels, exclusion of Manuals and the fact that refunds do not count as lifetime earnings. Add the short news copy in Phase 5, not during this phase; do not deploy or publish without authorization.

Verification for this phase:
- Run touched-file lint and module-specific tests, including `test/components-v2.test.js`, staff/upgrade tests, resilience tests and focused command-flow tests.
- Run acceptance, orders-board, buy/sell, preview and retry smoke/regression tests against synthetic data; check exact displayed unit prices and persisted inventory/coins/stock.

## Phase 3 - Shared Utility Cleanup

Exit criteria: all items verified and targeted tests pass.

- Remove only helper paths rendered dead by this hotfix; do not refactor unrelated systems. Keep exports no broader than required.
- Sweep every pricing, sellability and formatting callsite for old signatures, price bases, incorrect pity eligibility and duplicate mutations. Confirm no mismatch between preview, charge and resale.

Verification for this phase:
- Lint touched utility and command files; rerun pricing-contract and purchase integration tests.

## Phase 4 - Guardrails and Regression Net

Exit criteria: all items verified.

- Add focused behavioral tests in existing test files where appropriate, and new focused tests only where needed for real purchase/accept flows; test actual state and outcomes, not merely source strings or constant values.
- Enumerate all 21 x 21 Merchant/Manual level combinations with real content: confirm monotonic unrounded benefit, 75% combined bound, nonnegative finite prices, no discount-induced increase, and 1c minimum for positive regular prices. Because of integer rounding/caps, do not require every individual level to change every displayed price.
- Cover 9/20 + 12/20 reported state, max levels, no staff, existing profiles, Merchant and pity stacking, normal and unlimited stock, full storage, insufficient funds, optional ingredients, repeated order-board calls, and legitimate free versus invalid-price handling.
- Test direct and multi-buy quantities, stock and currency conservation, exact once inventory addition, purchase/accept retries, and sell cap across direct/bulk/picker and active pity; retain fish and resilience behavior.
- Test multiple independently eligible staff, per-staff rounding, affected-versus-unaffected staff, post-cutoff upgrades, global/legacy profile deduplication, per-server profiles, offline eligibility, repeat/concurrent processing, mid-run failure and restart, atomic ledger/balance writes, malformed and oversized data, and unchanged lifetime/quest/achievement state. Use synthetic fixtures only.
- Check display precision, picker prices, rounding equality, and user-facing cap text. Add guard scans only when proportionate; avoid new general-purpose tooling.

Verification for this phase:
- Run `npm run lint`, `npm run review:guard` and the focused new/changed test files; record exact commands and pass/fail results. Resolve regressions before proceeding.

## Phase 5 - Final Validation and Release Readiness

Exit criteria: all items verified or explicitly blocked with user-visible residual risk.

- Run `npm test` and `npm run review:all` for this release-facing change, recording every command and outcome; diagnose failures against the Phase 0 baseline. Never claim a skipped or failed check passed.
- At the end of implementation, add the draft hotfix copy to `content/news.json` using its existing `player_update` entry structure. Select an unused patch version greater than the latest player-visible version and the actual release date, add the appropriate month section, and update the pinned summary consistently. Recheck the latest `origin/main` content before choosing the version; do not invent a release date or claim payouts have completed. Do not alter or schedule `content/game-updates.md` unless separately requested.
- Update `test/game-updates.test.js` to identify the existing v0.6.0 news entry by version rather than assuming it is `sections[0].entries[0]`, preserving its original scheduled-update parity check when the new entry becomes latest. Validate JSON, latest-entry ordering, unread-version behavior and player-visible news rendering with the existing news tests and `node --test --test-concurrency=1 test/game-updates.test.js test/news-version-semantics.test.js`; rerun final checks after the news edit.
- Explicitly test the News button's green unread and neutral read states, including after opening the new entry, for profile V2, legacy profile and social stats paths. Verify the approved news copy is preserved verbatim in the entry and that its newer version makes the update unread for players who saw the prior version.
- Review branch diff, actual changed files and commit base; confirm the original worktree and December 16 pending work remain untouched and outside the hotfix diff.
- Perform a controlled synthetic/manual canary for order accept + Prep Chef, direct buy, multi-buy, Market Help and sale paths; use a separate test environment only. If unavailable, explicitly mark manual canary blocked and identify residual risk; never mutate production data.
- Prepare reviewer/release evidence with changed pricing examples, 75% overall cap, sale-price impact, refund formula and eligibility, aggregate payout totals from an authorized dry run, audit findings, cross-day arbitrage limitation and exact test outcomes. Define rollback separately for code and already-issued payouts: reverting code must not silently remove coins or allow a replayed payout; retain durable payout records and reconcile partial runs. Do not access production data, create a commit or PR, deploy, execute payouts or publish an announcement without user authorization.

## File Scope Checklist

- Pending — `content/staff.json`: Merchant rate and description.
- Pending — `src/game/upgrades.js`, `src/game/market.js`, `src/game/resilience.js` and existing relevant helpers as warranted: pricing, resale and recovery consistency.
- Pending — `src/commands/noodle.js`: buy/accept/sell flows and picker previews.
- Pending — `src/commands/noodleStaff.js` and `src/commands/noodleUpgrades.js`: accurate Merchant display where applicable.
- Pending — relevant database schema/migrations, compensation runner and tests: durable cutoff, canonical profile ownership, payout ledger and retry-safe automatic credit.
- Pending — `content/news.json`, `test/game-updates.test.js` and existing news tests as needed: player-visible hotfix entry, valid version ordering and preserved v0.6.0 parity.
- Pending — focused existing tests, potentially a new focused purchase integration test; add exact file names when work begins.
- Pending — permanent separate hotfix `docs/plans/` plan and directly relevant player-facing content/docs, only where needed.
- Pending — final scope review; no modifications to the existing December 16 plan or unrelated pending files.

## Change Log (update after every code change)

- Entry template: timestamp; file(s); updated checklist item(s); explicit gameplay behavior impact; verification command; result; next step.
- No implementation changes made in plan mode.
- Baseline: isolated `npm run lint` passed; isolated targeted tests passed (128 tests). Both initially failed for missing dependencies before `npm install --no-package-lock --no-audit --no-fund`. The first checks were mistakenly run in the original worktree and may have opened its ignored SQLite database; subsequent checks run in the isolated worktree.
- Pricing slice: `content/staff.json`, `src/game/upgrades.js`, `src/game/market.js`, `src/commands/noodle.js`; implements new Merchant rate, combined price floor, current resale cap, shared pity prices, and purchase quantity/commit corrections. `npx eslint src/game/upgrades.js src/game/market.js src/commands/noodle.js` and targeted pricing/components/resilience/Prep Chef tests passed (78 tests). Next: focused new regression tests, staff displays, refund.
- Display and bounds slice: updated staff/upgrade display precision and added exhaustive Merchant/Manual price-bound and resale tests. Touched-file lint and `node --test --test-concurrency=1 test/upgrades.test.js test/staff.test.js test/components-v2.test.js` passed (76 tests).
- Refund foundation: added a frozen-cost, transactional Merchant campaign and explicit offline runner. `npx eslint src/game/staffRefund.js scripts/refund-merchant.js test/staff-refund.test.js`, global-mode and server-mode refund tests passed (4 tests each). Further rollout safety and recovery coverage remains required.
- Refund dry run and legacy selection: transaction rollback dry run, global legacy deduplication and both storage modes passed (`node --test test/staff-refund.test.js`: 6 passed; `NOODLE_GLOBAL_PLAYER_DATA=0 node --test test/staff-refund.test.js`: 5 passed, 1 not applicable). Touched-file lint passed.
- Prep Chef behavior: isolated targeted tests reproduce the reported levels, confirm paid and zero-cost commits and no duplicate purchase on retry, and check balances/inventory/stock on failure. `npx eslint src/commands/noodle.js test/market-prep-chef.test.js` and `node --test test/market-prep-chef.test.js` passed (3 tests); an initial assertion incorrectly included existing vote-reward initialization and was narrowed to purchase state.
- Refund canonical-profile safeguard: transaction now verifies that runtime profile resolution sees the credited state and aborts the whole campaign if legacy fallback hides it. Touched-file lint and global/server refund tests passed (7 and 5 tests; 2 global-only cases skipped in server mode).
- News slice: added the approved two-line v0.6.1 copy and retained the v0.6.0 scheduled-update parity check by version. `npx eslint test/game-updates.test.js test/profile-flow-v2.test.js` and `node --test --test-concurrency=1 test/game-updates.test.js test/news-version-semantics.test.js test/profile-flow-v2.test.js` passed (28 tests), including unread/read button styles in all three views. The date is the implementation date and must be confirmed or updated for release.
- Direct purchase capacity and command-flow tests: cap the purchased quantity by both type and stack capacity. `node --test test/market-direct-purchase.test.js` passed: synthetic direct and multi-buy interactions verify Market Help pricing, exact inventory, stock and coin changes, duplicate interaction retries, stack-limited purchases and a fresh full-stack rejection.
- Market Help notice: `src/game/resilience.js` no longer presents the intermediate pity price as the final price; it directs players to the market quote. `node --test test/resilience.test.js test/market-direct-purchase.test.js` passed before the final test refinements; the final full suite also passed.
- Pre-existing stock issue: `rollPlayerMarketStock` overwrites daily stock for every market item whenever progression is prepared, including after a purchase or rejected command. This is present on the base commit and can replenish limited stock on later commands. It was not changed in this hotfix; stock limits and unchanged-stock-on-rejection are therefore not guaranteed across commands. Assess and fix separately before relying on market stock as an economy control.
- Expanded scope baseline: `node --test --test-concurrency=1 test/upgrades.test.js test/staff.test.js test/effects-runtime-integration.test.js test/cooking.test.js test/garden.test.js test/fishing.test.js test/market-direct-purchase.test.js test/market-prep-chef.test.js test/staff-refund.test.js` passed (59 tests). The stock issue above is now approved for this hotfix.
- Stock persistence: `src/game/market.js` retains valid same-day quantities, fills missing items without altering deterministic rolls, and rejects malformed same-day stock; new-day and explicit reset behavior remain. Updated direct-buy stock assertions and added stock regressions. `npx eslint src/game/market.js test/market-stock.test.js test/market-direct-purchase.test.js` and `node --test --test-concurrency=1 test/market-stock.test.js test/market-direct-purchase.test.js test/market-prep-chef.test.js` passed (6 tests). Further command-flow coverage remains.
- Follow-up stock checks: added sold-out and unlimited-stock command cases; `npx eslint test/market-direct-purchase.test.js` and the same three targeted test files passed (6 tests). Final `npm run review:all` passed (657 tests, lint and guard); the guard does not list untracked files.
- Balance assessment blocker: the proposed shared 0.9 quality-input cap reduces Ambient Lighting's effective quality benefit in some combinations, even though its configured rate and direct serve contribution remain unchanged. With max Host, Sommelier and Manuals, a deterministic 100,000-point standard epic-quality sweep gives 32.402% excellent without Lighting and 32.432% with max Lighting under old rules; proposed inputs of 1.0 and 1.1 both cap at 0.9, yielding 28% either way. The expanded plan requires a separate upgrade-compensation decision before implementing such a reduction. A 50% catalog-cost refund would be 75c at level 1, 2,148c at level 10, 48,816c at level 25 and 7,089,384c at level 50, per affected profile. No upgrade payout or expanded staff rebalance has been implemented.
- Preliminary synthetic reward comparison: one fixed-seed, no-event, no-NPC example at shop level 100 with maximum Host, Lighting, Storyteller, Hospitality, Server, Apprentice and Manuals gives common coins/REP/SXP of 64/124/39 before and 38/112/39 with the proposed Host rate; rare 164/156/88 versus 97/134/88; epic 596/224/176 versus 353/174/176. These are individual examples, not long-term averages or a completed economy simulation.
- Expanded balance implementation: the user approved 50% Ambient Lighting compensation and approved the revised news copy above. Updated staff rates, defensive double-craft cap, shared quality-roll cap and separate Sommelier minigame rescue effect; adapted existing tests for the intentionally changed contracts. Touched-file lint and `node --test --test-concurrency=1 test/staff.test.js test/upgrades.test.js test/effects-runtime-integration.test.js test/cook-flow-v2.test.js` passed (75 tests). Focused boundary tests, displays, refund runner and news remain.
- Combined compensation: the offline runner now credits affected staff and Ambient Lighting together while storing individually replay-protected internal entitlements, and skips a previously completed Merchant campaign. `node --test test/staff-refund.test.js` passed (11 tests); `NOODLE_GLOBAL_PLAYER_DATA=0 node --test test/staff-refund.test.js` passed (9 tests, 2 global-only skipped). Tests cover dry-run, combined credit, old Merchant completion and rollback on invalid Lighting levels. No production run occurred.
- Balance boundaries and displays: added deterministic curve, Sommelier, quality-cap and display tests; clarified Art/Bait relative weights, Staff Quarters breakpoints, Host rewards and Gardener seed chances. `node --test --test-concurrency=1 test/staff.test.js test/upgrades.test.js test/upgrade-balance.test.js test/effects-runtime-integration.test.js test/cook-flow-v2.test.js test/components-v2.test.js` passed (111 tests). Touched command files passed lint.
- Approved news: replaced the earlier Merchant-only copy with the exact revised user-approved two lines above, and updated the pinned summary. `node --test --test-concurrency=1 test/upgrade-balance.test.js test/game-updates.test.js test/news-version-semantics.test.js test/profile-flow-v2.test.js` passed (32 tests).
- Bait Mastery synthetic breakdown: current fishing-table rare share is 15.758% at levels 0–10; integer-weight breakpoints produce 16.097% at 14, 16.433% at 17, 16.600% at 21 and 17.262% at 50. These are normalized per-draw shares, not percentage-point bonuses.
- Art illustrative breakdown: assuming all 43 nonseasonal NPCs are eligible, default rarity weights, and no blessing, normalized bonus-NPC weight share is 28.529% at Art 0, 30.917% at 25 and 33.150% at 50. Actual shares depend on recipe eligibility, NPC pool and settings.
- Final expanded validation: `npm run review:all` passed (lint, 664 tests, guard); `git diff --check` passed. `git ls-remote --heads origin main` matched the existing `origin/main` base. The original worktree retained its pre-existing pending changes. Nonproduction Discord canary and production refund reconciliation remain unauthorized/not run.
- News date: the user confirmed that the existing `2026-12-20` date is correct; no news date change is needed.
- Restart refund change: added durable pre-payout snapshots, an atomic payout from frozen entitlements, and a fail-closed startup gate before command imports and Discord connectivity. Global-mode `node --test test/staff-refund.test.js` passed (17 tests); server-mode `NOODLE_GLOBAL_PLAYER_DATA=0 node --test test/staff-refund.test.js` passed (15 tests, 2 global-only skipped). Tests use synthetic databases and include actual isolated startup, interrupted payout, revision conflicts and retry. A fresh PR review and production release checks remain required.

### Refund operator runbook (requires separate release authorization)

1. Stop every bot process and other database writer; prevent automatic starts until the reviewed code is deployed. Take a consistent backup of the actual database, including WAL state where applicable, and verify restoration separately. The normal delayed startup backup is not a substitute for this pre-payout backup.
2. Verify the production `data/noodlestory.sqlite` location and the live `NOODLE_GLOBAL_PLAYER_DATA` setting. Deploy the reviewed code without overwriting the persistent `data/` directory. Only one bot instance may start, and all other writers must remain stopped; the application cannot verify this boundary.
3. With release and payout authorization, start the bot normally. Before Discord login, the bot freezes eligible levels and amounts, then applies the snapshot and records its payout ledger atomically. No shell command or admin action is needed. A completed campaign is not paid again.
4. Record the aggregate `[startup] Refund campaign completed: ...` profile count and coins from the PebbleHost console. If startup reports `Refund failed`, leave other writers stopped and investigate. A committed snapshot remains frozen for retry; no partial payout is committed. A changed profile revision requires reconciliation, not resnapshotting.
5. After successful startup, reconcile the console totals against the snapshot and payout ledger, and check market and Prep Chef behavior. If rolling back code after a payout, retain campaign records and credited coins; do not restore an older database or replay payouts without an explicit reconciliation plan. Never print profile contents or personal identifiers in rollout logs.

The refund credits the profile selected by normal global/legacy resolution in place, preserving its activity timestamp and unrelated gameplay data. The snapshot and campaign ledger use the canonical storage identity, while the saved source identity and revision prevent replaying a snapshot against a changed profile.

## Risk Controls

- Require an additional controlled interaction check if routing/edit/defer paths change.
- Sweep all callsites before committing any shared helper signature change.
- Test intentional gameplay changes explicitly and preserve all unrelated behavior.
- Block merge if an in-scope frozen banned pattern or unexplained regression remains.
- Reject any approach that reads/writes real player records or uses a production bot for testing without separate authorization.
- Require a verified backup, release authorization and stopped-writer maintenance boundary before automatic startup refunds. An optional offline dry run remains available but is not needed to trigger the authorized restart payout. Preserve snapshot and payout records across rollback and re-deployment; reconcile aggregate totals without logging sensitive player data.
- Existing inventory is not cost-basis tracked; the approved same-snapshot sell cap does not prevent profits from daily price changes, cross-player transfers, or other acquisition channels. Report these as limitations and propose separate solutions if needed.

## Non-Goals

- No rebalance outside the approved expanded scope; no compensation for unaffected staff or Training Manuals.
- No unrelated refactors, profile resets, deployments, production payout runs, announcements, or changes to pending December 16 work. Only refund-related persistence changes are in scope.
- No promise that every level changes every low-priced integer quote.

## Final Self-Audit

- Security and auth: no intended changes to Discord authorization; refund runner requires an explicit database path and stopped-writer confirmation.
- Data integrity and idempotency: synthetic refund and duplicate-interaction tests pass; production rollout remains unauthorized and requires the runbook boundary.
- Behavior regressions and runtime safety: automated validation passes; the former same-day stock replenishment is fixed, subject to the remaining expanded-scope checks.
- Test coverage gaps: no live Discord/production canary and no production payout reconciliation; both require separate authorization.
- Docs-runtime parity: Market Help notice no longer quotes its intermediate price. The user confirmed the news date; verify the version remains unused against current release state before publication.

## Validation Commands and Outcomes

- Baseline targeted tests: passed (128 tests).
- Changed-flow targeted tests and synthetic command checks: passed; see change log.
- `npm run lint`: passed, including as part of final `npm run review:all`.
- `npm test`: passed, including in final `npm run review:all` (664 tests).
- `npm run review:guard`: passed, including in final `npm run review:all`. The guard lists tracked changed files only; untracked hotfix files were covered by lint and tests.
- `npm run review:all`: passed after expanded changes (lint, 664 tests, guard).
- Expanded-scope stock fix: earlier `npm run review:all` passed (lint, 657 tests, guard).
- `node --test test/staff-refund.test.js`: passed after the restart change (17 tests).
- `NOODLE_GLOBAL_PLAYER_DATA=0 node --test test/staff-refund.test.js`: passed after the restart change (15 tests, 2 global-only tests skipped).
- `npm run review:all`: passed after the restart change (lint, 671 tests, review guard).
- Intentionally skipped: live Discord canary, production data access, production refund dry-run/application, deployment and announcement; none was authorized.
