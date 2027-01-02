# Noodle Story Reliability, Settings, Live-Ops, and Security

Goal: deliver the scoped reliability, feature, live-ops, health, dependency, and security work in isolated, verified slices without broad refactors or unapproved player-facing copy.

## Plan Metadata

- Title: Noodle Story issue and feature list
- Branch: `feature/phase-1-core-integrity` (Phase 1); one branch per later release
- PR: see the Phase 1 entry in §11
- Owner: Repository maintainer
- Start date: 2026-12-15
- Target merge date: per release; see "Plan review — 2026-12-31" (the original single date of 2026-12-31 is superseded)
- Scope: quest/progression integrity, Discord response fixes, rescue/sell/blessing flows, settings, counters/widget, menus, giveaways, Specials, compensation, runtime health, Dependabot alerts/PRs, security alerts, alphabetized pickers, page-scoped bulk order acceptance, Rare Noodle Courier staff, clearing the daily order board menu, and native containers in the social commands.
- Non-goals: unrelated refactors, unreviewed copy/configuration, broad economy rebalance, guessed backfills, or production writes/merges without plan gates.
- Template: follows [CHANGE_PLAN_TEMPLATE.md](../CHANGE_PLAN_TEMPLATE.md).

Progress: `[ ]` not started, `[~]` in progress, `[x]` complete, `[!]` blocked.

Execution protocol:
1. Complete and exit-check one slice before starting the next.
2. After every code change, update this plan, add one Change Log entry, run targeted checks, and record the result.
3. Stop on regressions; revert only the faulty local change and record the blocker.
4. Preserve existing helpers/contracts, auth gates, idempotency, routing, payload shapes, and snapshot behavior.

## 0. Plan Review — 2026-12-31

This section records what changed after checking every phase against the current code. Where it differs from older text, the revised slice or contract below it is authoritative. Approved copy, rewards, costs, dates and rotation are unchanged.

### Release sequence

**Target, confirmed by the maintainer on 2026-12-31:** the first Special, Moonlit Night Market, goes live on its approved date, Saturday 2027-01-02 08:00 UTC (moved from 00:00 UTC on 2027-01-01 at the maintainer's request), and the rest of the plan is finished by then where possible. Work is ordered so that Moonlit does not wait for anything it does not need.

| Release | Contents | Why here |
|---|---|---|
| A | Phase 1 (1A–1F), no player announcement | Fixes a live crash: `noodleSocial.js` on `main` calls `isWebhookTokenUnavailableError` without defining it. Saved telemetry has 36 `ReferenceError` failures in the social command up to 2026-12-14, 35 of them in the recent-player picker. The undefined call runs when a message edit fails, so it is the most likely cause; the telemetry does not record the error text. Deploy with `NOODLE_RELEASE_RESTART_UPDATE_ID` unset, so no payout or gift snapshot runs yet. |
| B | 2E-1: Specials framework and Moonlit Night Market | Fixed deadline: deployed and checked before 2027-01-02 08:00 UTC. Depends only on Phase 1. |
| C | 2G, 2B, 2D, 2I, 2J | Next, confirmed by the maintainer on 2027-01-01, ahead of Forager's Moon. Small and independent. 2J comes before 2C because both edit the shared-order current-order code. |
| D | 2A (with the emoji audit), 2C, 2H | 2A sets the button policy that 2C and Courier use. |
| E | 2E-2: the remaining Specials | Each is needed by its own approved date, starting with Forager's Moon on January 9. |

The `v0-7-1` post announces Specials, Courier, counting and settings. Maintainer decision 2027-01-01: it goes out when the plan is implemented, without waiting for each Special's first weekend. The deployment of #280 completes the announced features, so that restart is the designated release restart, and the post is scheduled right after it. The latest possible date is mid-February 2027: the compensation is tied to the winter season, which ends with February. If release D is not finished by January 2, Moonlit still starts on time and the post follows later.

### What changed and why

| Area | Previous approach | Revised approach | Evidence |
|---|---|---|---|
| 1F writers | Harden each partially coordinated subcommand | One lease recheck inside one transaction in `commitState`, then the few writers that bypass it | `commitState` saves player and server in two separate transactions |
| 2A renderers | Full and essential-only parity on V1 and V2 | V2 only (decision 3) | Saved telemetry shows production on V2, and the social commands already render V2 regardless of the switch |
| 2A row policy | Thread the setting through every menu builder | One filter where payloads are sent, driven by an allowlist of optional navigation IDs and per-menu exceptions | About 254 `ButtonBuilder` uses in `noodle.js` and `noodleSocial.js` |
| 2A vote-expiry reminder | New delivery table | Last handled expiry and its state on the profile | Only the current expiry ever matters |
| Emoji audit | No owning slice | Done in 2A, in the same sweep | — |
| 2B member count | Refresh from Discord REST | Same, but read `approximateMemberCount` | The forced fetch does not update `memberCount`, and the bot has no member intent, so today's number changes only on reconnect |
| 2B forwarding | Deploy a separate probe first | Build the route directly | `/public/noodle-stats` already returns the bot's own 404 body through the proxy |
| 2C order pickers | Two accept pickers | Keep the V2 picker, remove the older one | The V2 picker loads all orders before paging, so it can sort the whole list by name |
| 2D winner thread | Persisted state to prevent duplicate threads | Start the thread from the winner message | Discord allows one thread per message and gives it the message's ID, so a duplicate is not possible |
| 2E provenance | Track each purchase through to the served bowl | Event-eligible counts beside existing stacks | Selling and spoilage then need no separate handling |
| 2E order | All eight Specials together | Framework and Moonlit first, the others by their own dates | Moonlit has the first approved date |
| 2G failures | Trace all failure counts | Fix two causes of false failures, trace the rest | See 2G |
| 2H Courier | Up to 500 separate commits, a renewable lease and partial-result recovery | One transaction for the whole action | Board lookup regenerates the board each time: 1,867 ms for 500 lookups against 3.6 ms to generate it once |
| Phases 3 and 4 | Separate cleanup and test phases | Done inside each slice, plus one regression pass per release | Phase 4 repeated the slices' own tests |

### Maintainer decisions — 2026-12-31

1. [x] **Phase 1:** commit on its own feature branch and open a PR to `main`.
2. [x] **Releases:** Phase 1 first, without a player announcement. January 2 remains the date for the first Special.
3. [x] **V1 (embed) menus:** closed 2027-01-01 without removing anything: no slice needed V1 code removed, so it stays and the safety check is only needed if that changes. Decision: support may end if it is safe and containers are used instead. 2A must first show that every menu renders as a container on every path, including fallbacks, before the switch or any V1 code is removed.
4. [x] **Clear Menu:** always allowed and does not use the daily change. Button and message copy approved (§3).
5. [x] **Specials ranking:** one global ranking per event. The community goal stays per server, as its approved copy says "Your server".
6. [x] **Partial harvests:** a plot counts once for harvest quests. Implemented in 1F: it counts on the harvest that empties it.
7. [x] **Uncovered reward ingredients:** closed 2027-01-01: every bundle now grants year-round recipes for all its items, and content validation rejects a bundle that does not. The recipes chosen per event are listed under 2E-2. add recipes. Checked 2027-01-01: nearly all already have a year-round recipe, so the bundles can grant that one (to confirm per event): `braised_tofu_miso` (Dew Greens), `hearty_noodle_stew` (Root Vegetables), `moonlit_miso` (Hand-Pulled Noodles), `charred_pork_noodles` (Roasted Pork), `grilled_chicken_ramen` (Grilled Chicken), `ginger_soft_noodles` (Sesame Oil), `shrimp_miso_udon` (Shrimp, needs Fishing). Brothmaker's `broth_seabass_butter` and `broth_oyster_shio` are used only by `seabass_butter_bowl` and `oyster_shio_ramen`. Players below level 65 can cook both without the fish, so these recipes can cover the broths. Maintainer decision 2027-01-01: keep both broths and grant these two recipes with them. Earlier note: the recipes themselves still need to be drafted and approved. Moonlit is not one of the five affected Specials, so this does not block January 2; Forager's Moon needs it by January 9.
8. [x] **Rescue and Simple Broth:** revised by the maintainer on 2026-12-31: players always have Simple Broth during rescue, and it is not available outside rescue. This replaces the 24-hour rescue cooldown and the separate wording for players who already knew the recipe; every rescued player now sees the approved prompt. Implemented in 1F. Fail-streak relief stays silent, as before.

## 1. Confirmed Decisions

- Seasonal Supper Rush counts seasonal bowls **served**, not cooked. Do not reconstruct historical serve credit. As separate compensation, complete the saved current-season quest for eligible profiles and leave its full saved reward claimable in Quests; do not pay an already-claimed quest twice.
- `/noodle-social visit` is the blessing command in scope.
- An existing active blessing prevents a second blessing under the current rules. Check and explain that outcome without awarding quest/achievement credit for a rejected attempt or losing the player's window.
- Audit command-window error handling across the bot; failures must provide appropriate feedback and retain a usable player window or recovery route wherever Discord permits.
- An update gift campaign is required for this planned release; gifts for later releases remain optional. Freeze eligible profiles on the designated update restart; each gift is configured before scheduling, globally claimable once per Discord user/update by eligible profiles, and credited to the profile used to claim.
- Rescue is deferred when no immediate usable recovery path exists.
- Blessing remains one recipient per interaction.
- Player Settings is reachable from Customize; shared-order member creation defaults off and only the party leader can change it. A member can also cancel an order they started (maintainer, 2027-01-01); only the leader can complete one.
- Shared-order current-order details show which party members contributed each ingredient and how much, including Fishing ingredients for viewers without Fishing; this display does not grant Fishing access.
- Navigation-buttons-off hides optional navigation only; required actions and fallbacks remain.
- Official/public counts use existing definitions and cached public snapshots.
- Giveaway winner VALOR confirmations go in a contest-associated thread.
- Noodle Story Specials: 48-hour weekly UTC events; 72-hour Community Cook-Off every 6–8 weeks. Seasonal events remain separate.
- Seasonal copy belongs in `/noodle season`; active Specials and schedules belong in `/noodle event`.
- All picker menus use alphabetical display-name ordering, including the Kitchen broth picker.
- The order-acceptance menu can select and accept all currently actionable orders on the current page, subject to existing capacity and validation rules.
- Successful manual and auto-harvest actions both count toward the applicable daily quest; retries must not double-count.
- Qualifying automated Takeout serves count toward serve quests during the quest window; each shared-order contributor receives serve-quest credit for qualifying servings; successful Prep Chef ingredient purchases count toward buy quests. Cooking alone still does not count as serving.
- Noodle Courier is a Rare, high-value staff member with expensive hiring and level-up costs. Level 1 unlocks the `Courier` button in the Takeout button location; when Takeout is visible, Courier appears immediately to its right.
- Render the dedicated Courier emoji before the unchanged `Courier` button label (`(icon) Courier`); never make it icon-only.
- Delivery serves every cooked bowl in the player's inventory that can be matched to an eligible order currently available on the order board, using the normal manual-serving reward path.
- Courier levels increase how many matching orders one Courier action can automatically serve; the approved per-level batch size is recorded in §6.
- The Courier button uses its green/success style whenever at least one cooked bowl matches an order on the current menu; do not print a remaining-match count or prompt.
- In normal cooking flow, the Serve button uses green/success style whenever at least one accepted order has a cooked bowl ready to serve.
- Event rewards use the confirmed amount table below. None can be claimed while the event runs: the five-point, community and rank rewards become claimable together when it ends, and stay claimable until claimed (changed by the maintainer 2027-01-01). Cards shown during the event tell progress only.
- The daily order board menu can be cleared, which returns the order board to every discovered recipe (requested 2026-12-31; rules and copy in 2I and §3).
- Social commands build containers directly instead of building an embed and converting it (requested 2026-12-31; 2J).
- Counting overview posts once on the next startup after this feature's deployment, then is not posted again on later startups or deployments. Reconcile or retry a failed or uncertain initial delivery only under Contract 3.

### PebbleHost rollout baseline

- The maintainer confirms the active production database is `data/noodlestory.sqlite` and that backups exist and are being written. This does not independently verify restoration.
- Do not run or ask the maintainer to run Node.js commands on PebbleHost. Design self-service maintenance and rollouts without downtime; avoid dry runs unless a specific risk makes one necessary.
- The bot has full Administrator access in the official server (confirmed by the maintainer on 2027-01-01). Features there need no separate permission grants; permission checks in code stay, and Administrator passes them.
- For applicable payout campaigns, consider the market-economy hotfix's durable snapshot and replay-protected payout pattern, validating eligibility, atomicity, retries and writer coordination for this plan's distinct claim-based compensation.
- No historical quest-credit backfill or corresponding candidate-review/dry-run process is planned for this release. If independently verifiable evidence is discovered later, require a separately reviewed plan before any historical writes.

## 2. Pre-Implementation Checklist

- [x] Phase 0 baseline and inventory are complete; the historical backfill limitation, remaining inputs, and repository/GitHub state are recorded.
- [x] Approved maintainer decisions are consolidated in §6; unresolved technical and release gates remain explicit in the relevant contracts and supporting sections.
- [x] Approve remaining draft player copy and verify all configuration, IDs, permissions, assets and rendered payloads before release.
- [x] Verify approved notice deliveries, visibility, interaction/defer behavior, queued delivery and preserved container controls; approve any remaining proposed delivery.
- [x] Persistence/migration, retry/idempotency, rollback, and fresh/existing database behavior are defined for touched features.
- [x] Feature-specific gates are met: Specials 2E requires its frozen activation table; menu 2A requires reviewed actual-row tables; counting 2G requires its release-marker/send/pin contract.
- [x] Tests, routing/fallback checks, and production canary/readiness evidence are recorded before release; recheck GitHub PRs/alerts immediately before action.
- Review note — 2026-12-30: the boxes above are left as the maintainer set them. Phase 1 work produced isolated-copy test evidence only; rendered-payload review, private canary, backup restoration and production readiness evidence for the items on the two "before release" lines are not recorded yet and belong to Phase 5.

## 3. Player-Facing Copy Review Packet

Implementation may use only approved copy and approved delivery selections. Every additional player-facing state discovered during implementation must be added here and approved before shipping.

**Delivery review:** For each notice, select exactly one delivery checkbox: **notice card**, **ephemeral notice**, or **edit current player container**. Wording approval and delivery approval are separate. Existing explicitly approved delivery requirements are checked; other choices are left open for the maintainer. A notice card may be queued for the next eligible player interaction; an ephemeral response requires a valid interaction, so an asynchronous event must wait for one rather than attempt a standalone ephemeral message. Editing the current container must preserve its required controls and recovery path. Public channel/thread posts and DMs retain their explicitly approved destinations and are marked separately.

### Noodle Courier

- Staff description: `Carries prepared bowls from your kitchen to hungry regulars, automatically fulfilling matching orders.`
  - [x] Approved — description supplied by maintainer
- Button label: `Courier`
  - [x] Approved — button label
- **Successful delivery summary** (changed by the maintainer on 2027-01-01: the serve banner and layout of a normal serve instead of a `Courier Complete` title)
  ```text
  {Orders Served banner}
  Noodle Courier Served bowls to {served_count} regulars.

  Rewards total: **+{total_coins}c**, **+{total_sxp} SXP**, **+{total_rep} REP**.
  {discovery_unlock_level_up_and_other_reward_notices}
  ```
  - Aggregate the currency rewards from all successful serves. Preserve normal discovery, unlock, level-up, and other reward notices.
  - One serve reads `Noodle Courier Served a bowl to 1 regular.`
  - Do not show per-order or per-recipe details or a remaining-matches message; the green Courier button indicates that more eligible orders are available.
  - [x] Approved — successful reward summary and reward notices
  - Delivery:
    - [ ] Notice card
    - [ ] Ephemeral notice
    - [x] Edit current player container (serve menu the way a normal serve would display serve rewards)
- **No matching orders (draft)**
  ```text
  ## No Deliveries Ready
  No cooked bowls in your inventory match an available order.
  ```
  - [x] Approved — no-match message
  - Delivery:
    - [ ] Notice card
    - [x] Ephemeral notice
    - [ ] Edit current player container
- **Acceptance capacity reached (draft)**
  ```text
  ## Order Slots Full
  Your Courier can't accept more orders while your active order slots are full. Serve or cancel an accepted order first.
  ```
  - Use only when no matching accepted order can be served and matching available orders cannot be accepted because capacity is full; do not describe an existing match as absent.
  - [x] Review and approve before shipping.
  - Delivery:
    - [ ] Notice card
    - [x] Ephemeral notice
    - [ ] Edit current player container
- **Unconfirmed/partial result (draft)**
  ```text
  ## Delivery Could Not Be Confirmed
  Some delivery results could not be confirmed. Check the order board and your bowl inventory before trying again.
  ```
  - [x] Approved — uncertain/partial-result message
  - Delivery:
    - [ ] Notice card
    - [x] Ephemeral notice
    - [ ] Edit current player container
- Keep all normal manual-serving rewards, progression, discoveries, level-ups, and existing notices. Preserve the normal Serve response behavior and fit it within Discord payload limits without dropping reward or unlock notices.

### Quest, upgrade, and compensation copy

- **Shared-order contribution details (illustrative draft)**
  ```text
  Ingredients
  Wheat Noodles [3/5]
    @Player A: 2, @Player B: 1
  ```
  - [x] Review the rendered layout and player-facing labels before shipping; player and ingredient names above are examples only.
  - [x] Delivery: Edit current player container using the existing Shared Order menu.

- **Recipient already has a blessing (draft)**
  ```text
  This chef already has an active blessing. Try blessing another chef!
  ```
  - [x] Review and approve wording before shipping.
  - Delivery:
    - [ ] Notice card
    - [x] Ephemeral notice (proposed)
    - [ ] Edit current player container
- **Command-window recovery (draft, for unexpected errors)**
  ```text
  Something went wrong. Please try again or return to the menu.
  ```
  - [x] Review and approve wording and contextual recovery controls before shipping; use existing specific error messages where available.
  - Delivery:
    - [ ] Notice card
    - [ ] Ephemeral notice
    - [x] Edit current player container (proposed), where the interaction can safely update it; otherwise use a private error and a working recovery route.

- **Seasonal Supper Rush compensation notice**
  ```text
  ## Seasonal Supper Rush
  Your Seasonal Supper Rush quest has been completed as compensation for missing bowls during the season. Your full reward is ready to claim in Quests!
  ```
  - [x] Review and approve wording before shipping.
  - Delivery:
    - [x] Notice card
    - [ ] Ephemeral notice
    - [ ] Edit current player container

- **Insufficient-coins ephemeral response**
  ```text
  Not enough coins!
  This upgrade costs **{cost}c**, but you have **{balance}c**. You need **{shortfall}c** more to buy it.
  ```
  - [x] Approved
  - [x] Delivery: Ephemeral notice

- **Update compensation**
  ```text
  ## Update Gift Available
  A thank you gift from the developer for the latest update is ready to claim!

  **Your gift:** {reward_summary}
  ```
  - [x] Approved — News card body
  - [x] Delivery: Notice card in News
  - Button: `Claim Gift`
    - [x] Approved
  - Success: `Your update gift has been claimed!`
    - [x] Approved
    - Delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
  - Already claimed: `This update gift has already been claimed.`
    - [x] Approved
    - Delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
  - Not eligible: `This update gift is not available.`
    - [x] Approved
    - Delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
  - Error: `We couldn't claim this update gift right now. Please try again later.`
    - [x] Approved
    - Delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container

### Giveaway copy

- **VALOR winner thread**
  ```text
  Congratulations, {winner_mention}! You won {prize_summary}.
  ```
  - [x] Approved
  - [x] Delivery: Public giveaway winner thread
- **Sunday 18:00 UTC reminder**
  ```text
  <@&{giveaway_announcement_role_id}> Reminder: this week’s Noodle Story giveaways are still open! Enter before {closes_at_utc}: {giveaway_link}. Good luck!
  ```
  - [x] Approved — rendered role mention, link, close time, and destination
  - [x] Delivery: Public giveaway announcements channel
- **VALOR fulfillment admin command response**
  - [x] Delivery: Ephemeral notice for every outcome; the separate winner confirmation remains in the public thread.

### Counting copy

- **Rules and milestones startup overview**
  ```text
  ## Counting
  Count together in this channel, starting with 1.

  **How it works**
  • The next number must be posted in sequence.
  • **The same person cannot count twice in a row,** it does not advance or reset the count.
  • Valid counts advance the count and receive a **success reaction.**
  • If the next number is **wrong**, the count resets to 1 and a reset notice will be posted.
  • Only whole positive numbers are valid counting entries. Other messages are automatically removed.
  • **Noodle Count Milestones** can be discovered by advancing the count and rewards are sent to the **Noodle Shops** who discover them!

  Happy Counting, Noodle Legends!
  ```
  - [x] Approved — rules overview, milestone list, rendered payload, and milestone/fallback wording
  - [x] Delivery: Public counting channel; pin the overview
- Startup behavior:
  - Post and pin only on the next bot startup after deployment; persist completion to prevent later reposting.
    - [x] Approved
  - Persist a release/startup completion marker after confirmed send/pin/recovery.
    - [x] Approved
- Counting notices replace the `## Counting` title with `scene_banner_counting` once configured.
  - [x] Approved — placeholder and behavior
  - [x] Milestone/reset notice delivery: Public counting channel

### Noodle Story Specials copy

- Category name and description:
  - `Noodle Story Specials`
    - [x] Approved
  - `Rotating player and community goals with themed rewards throughout the year.`
    - [x] Approved

Event names, taglines, descriptions:
- Moonlit Night Market:
  - Tagline: “Lanterns glow over the midnight market.”
    - [x] Approved
  - Description: “Pick up eligible ingredients from the market and use them in your bowls served before the weekend ends.”
    - [x] Approved
- Forager’s Moon:
  - Tagline: “The moon is high, and the fields are full of hidden flora.”
    - [x] Approved
  - Description: "Forage eligible ingredients, each successful find counts, including repeat finds.”
    - [x] Review revised forage-only description before activation.
- Community Cook-Off:
  - Tagline: “Every bowl brings your community closer to the table.”
    - [x] Approved
  - Description: “Serve bowls from your shop to fill your community's shared goal. Shop owners with at least five qualifying actions are eligible for a community reward.”
    - [x] Approved
- Golden Ladle Rush:
  - Tagline: “Fast hands, fine bowls, happy regulars.”
    - [x] Approved
  - Description: “Serve accepted orders under quality and speed rules. Successful serves count while failed attempts do not.”
    - [x] Approved
- Garden Bloom Festival:
  - Tagline: “Plant for tomorrow. Harvest for a brighter table.”
    - [x] Approved
  - Description: “Harvest eligible garden plots during the event. Harvests count toward progress while planting alone does not.”
    - [x] Approved
- Brothmaker’s Weekend:
  - Tagline: “Bring your broths to a simmer and let the bowls tell your story.”
    - [x] Approved
  - Description: Simmer special broth batches and use them in successfully served bowls to earn points.”
    - [x] Approved
- Shared Table Relay:
  - Tagline: “A party’s best recipe is teamwork.”
    - [x] Approved
  - Description: “Complete shared orders with at least two distinct contributors. Existing leader completion rules still apply.”
    - [x] Approved
- Dockside Derby:
  - Tagline: “Cast off and discover the catch of the day.”
    - [x] Approved
  - Description: “Catch eligible fish and seafood during the event weekend to add to your score.”
    - [x] Approved

- **Active menu and states**
  - Heading: `Live Story Special: {event_name}`
    - [x] Approved
  - Active intro: `✨ **{event_name} is live!**  
*{tagline}*  
{description}  
Ends {ends_at}.` (`{ends_at}` is a Discord timestamp, like the season dates; changed 2026-12-31 at the maintainer's request)
    - [x] Approved
  - Scoring block: `**Scoring rules:** {scoring_rule}` and `**Points eligible:** {eligible_item_or_action_list}` (labels bold since 2027-01-01).
    - [x] Approved
  - No-active state: `No Story Special is live right now.`
    - [x] Approved
  - Next event: `Next up: {event_name} begins {starts_at}.` (`{starts_at}` is a Discord timestamp)
    - [x] Approved
  - Schedule heading/empty: `Upcoming Story Specials`; `No Story Specials are scheduled yet. Check back soon!`
    - [x] Approved
  - Buttons: Specials Schedule, Leaderboard, conditional Claim Rewards, Claim Reward, Previous, Next, Back.
    - [x] Approved individually before implementation

- **Event notices and claims**
  - Five-point: `**{event_name} participation milestone reached!** Your event progress is currently {score}/{next_milestone}.`
    - [x] Approved; the reward and claim text was removed at the maintainer's request on 2027-01-01
    - Delivery:
      - [x] Notice card
      - [ ] Ephemeral notice
      - [ ] Edit current player container
  - Fifteen-/thirty-point: `**{event_name} progress milestone reached!** You have {score} event points. Keep going! The next milestone is {next_milestone}.`
    - [x] Approved
    - Fifteen-point delivery:
      - [x] Notice card
      - [ ] Ephemeral notice
      - [ ] Edit current player container
    - Thirty-point delivery:
      - [x] Notice card
      - [ ] Ephemeral notice
      - [ ] Edit current player container
  - Community: `**{event_name} goal reached!** Your server reached {guild_score}/{guild_target}.`
    - [x] Approved; the reward and claim text was removed at the maintainer's request on 2027-01-01
    - Delivery:
      - [x] Notice card
      - [ ] Ephemeral notice
      - [ ] Edit current player container
  - Combined end-of-event results/rewards card:
    ```text
    ## {event_name} has ended!
    You finished {rank_text} with {score} {score_name}.

    Rewards: {event_reward_summary}
    {normal_unlock_status_text}
    ```
    - [x] Approved
    - [x] Delivery: Notice card
  - Claim states: success, already claimed, not eligible, error, claimable result, no reward.
    - [x] Approved individually
    - Success delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
    - Already-claimed delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
    - Not-eligible delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
    - Error delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
    - Claimable-result delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container
    - No-reward delivery:
      - [ ] Notice card
      - [x] Ephemeral notice
      - [ ] Edit current player container

### Rare bundle and temporary skill copy

- **Rare-event-bundle recipe notice**
  ```text
  ## Event Bundle Recipes Discovered
  Your rewarded **{event_name} bundle** included ingredients you did not previously have access to!

  These recipes are now available in your recipe book: {recipe_list}
  ```
  - [x] Approved — notice card body and dynamic rendering
  - [x] Delivery: Notice card
- Recipe-list line: `These recipes are now available in your recipe book: {recipe_list}`
  - [x] Approved
  - Delivery: same card as the rare-event-bundle recipe notice.
- Fallback: `You have discovered all available recipes! {fallback_reward_summary} was granted instead.`
  - [x] Approved
  - Delivery:
    - [x] Notice card
    - [ ] Ephemeral notice
    - [ ] Edit current player container

- **Temporary skill access start**
  ```text
  ## {event_name} — {skill_name}
  This weekend's Story Special temporarily unlocks {skill_name} for you for the duration of the event!
  ```
  - [x] Approved — notice card body and dynamic rendering
  - [x] Delivery: Notice card
- Temporary skill conversion rewards are included in the normal combined event rewards line; do not add a separate trial/rewards subsection or separate rollover notice.

### Rescue, sell, and settings copy

- Rescue: `Recovery mode is active, recovery mode is here to get your shop back to profitable! {available_action_prompt}`
  - The prompt for players who already knew `simple_broth` was withdrawn on 2026-12-31 (decision 8): the recipe is available only during rescue, so the approved prompt applies to everyone.
  - Delivery:
    - [ ] Notice card
    - [ ] Ephemeral notice
    - [x] Edit current player container
- Deferred rescue: `No recovery action is available right now. Come back after the daily order board refresh to serve new regulars and exit recovery mode.`
  - Delivery:
    - [ ] Notice card
    - [x] Ephemeral notice
    - [ ] Edit current player container
- Empty sell: `You don't have any items to sell right now.`
  - Delivery:
    - [ ] Notice card
    - [x] Ephemeral notice
    - [ ] Edit current player container
- Player Settings labels: party shared orders, daily reminders, additional buttons, 24/7 House reminder.
- [x] All rescue/sell/settings text approved in rendered context.
- **Separate 24/7 House vote-expiry DM**
  ```text
  ## 24/7 House Vote Reminder
  Your 24/7 House time has ended. Vote again using `/noodle quests_vote` to get more time!
  ```
  - [x] Approved
  - [x] Delivery: Separate DM
  - [x] Send only if the player no longer has 24/7 House access; suppress the reminder when paid access remains active.
- **Partial event-reward claim**
  ```text
  Some of your rewards are waiting for room in your pantry. Free up space, then claim the rest.
  ```
  - [x] Approved
  - Delivery:
    - [x] Notice card, as part of the claimed card (2027-01-01)
    - [x] Ephemeral notice, when nothing fitted
    - [ ] Edit current player container

### Daily order board menu copy

Copy for 2I, approved 2026-12-31.

- Button: `Clear Menu` (icon `cancel`), beside `Save Menu` and `Cancel Draft`
  - [x] Approved
- After clearing: `Your shop's menu has been cleared! Your order board now offers any recipe you've discovered.`
  - [x] Approved
  - Delivery:
    - [ ] Notice card
    - [ ] Ephemeral notice
    - [x] Edit current player container (recommended; matches saving a menu)

### Release announcement copy

The News entry, Upcoming section and game-update post below are approved; preserve their wording. The News entry and Upcoming section follow the shapes in `content/news.json`. The draft retains the maintainer's version `0.7.1`, written without the `v` prefix to match the file; confirm the version against actual release history and set the date before release. The game-update draft supplies title and body only; assign its release ID and rollout metadata when the release is ready. Ensure each announced feature has actually shipped before publishing.

#### In-game News menu

- **News entry (`sections[].entries[]`):**
  ```json
  {
    "version": "0.7.1",
    "date": "2027-01-01",
    "classification": "player_update",
    "changes": [
      "**Noodle Story Specials** bring eight themed weekend events with goals and rewards: Moonlit Night Market, Forager’s Moon, Community Cook-Off, Golden Ladle Rush, Garden Bloom Festival, Brothmaker’s Weekend, Shared Table Relay, and Dockside Derby. Visit **Events** for more!",
      "**Noodle Courier** is a rare staff member who serves cooked bowls matching available orders for your usual rewards. Level up your Courier to serve more orders per trip!",
      "**Community Counting Channel** brings the Official Server together for milestones rewarding coins, REP, SXP, and recipe clues.",
      "**Quest progress** is getting extra care! Missing seasonal quest credit will be compensated to eligible shops. Slash-command blessings count toward related quests and achievements, manual and automatic harvests count toward daily harvest quests.",
      "**Upgrade and recovery flows** now explain when coins are short and offer clearer rescue and sell guidance.",
      "**Cooking menus** show active-order ingredients in Forage and Fishing, a broths section has been added to Recipes, drop-downs are all alphabetized, and select all actionable orders on a page up to your order limit.",
      "**Shared order menu** can now display who has contributed each ingredient for your party's success.",
      "**Player Settings** let you manage reminders and optional buttons, party leaders can also allow members to start shared orders.",
      "**Update gifts** - When Noodle Story receives a massive update like this one, expect a gift from the developer to claim in the **News** menu!"
    ]
  }
  ```
- Before release, set the actual date, place the entry under the matching month in `sections`, and update the top-level `pinned` version/date/summary to match. Verify the complete rendered News menu, including dynamic seasonal text and controls, against Discord limits.
- [x] Replace and reapprove the News entry's historical quest-restoration wording before release; preserve other approved wording and confirm the version.
- [x] Approve the new Shared Orders News line before release.
- [x] Delivery: In-game News menu.

#### Upcoming Updates section

Replace the existing Upcoming Updates section with this draft when the News entry is released. Counting and Player Settings are removed because they appear in the release entry; the other existing upcoming topics are retained.

```json
{
  "title": "Upcoming Updates",
  "items": [
    "**Recipe Creation** - design your own recipes and share them with your party.",
    "**Weekday Events & Minigames** - participate in limited-time events with unique recipes, bonuses, and challenges.",
    "**Deeper Shop Customization** - more details to come!",
    "**Shop Pets** - more details to come!"
  ]
}
```

- [x] Review and approve the Upcoming Updates section before release.
- [x] Delivery: In-game News menu.

#### Game update post

- **Title:** Noodle Story Update: More Ways to Cook, Grow, and Play
- **Body:**

**A fresh batch of improvements is being served!**

• **Introducing Noodle Story Specials!** 
> Eight themed weekend events bring fresh goals and rewards to your shop: **Moonlit Night Market, Forager’s Moon, Community Cook-Off, Golden Ladle Rush, Garden Bloom Festival, Brothmaker’s Weekend, Shared Table Relay, and Dockside Derby.** Visit the **Events** menu to learn more!

• **Noodle Courier** 
> A new rare staff member is ready to help with the dinner rush! Send your Courier to serve cooked bowls that match available orders and earn your usual serving rewards. Level up your Courier to serve more orders per trip.

• **Community Counting Channel** 
> Count together in the Official Server and reach milestones for coins, REP, SXP, and recipe clues for your shop.

• **Quest progress** 
> Missing seasonal quest credit will be compensated to eligible shops. Blessing visits through slash commands count toward related quests and achievements, and both manual and automatic harvests count toward daily harvest quests.

• **Upgrade and recovery flows** 
> Upgrade purchases tell you when you are short on coins, and rescue and sell menus offer more helpful guidance.

• **Cooking menus** make planning easier! 
> Forage and fishing menus show ingredients needed for active orders, just like your market shopping list. Find broths in the Recipes menu, browse alphabetized dropdowns, and select all actionable orders on the current order-board page, up to your order limit.

• **Shared orders**
> You can now see which party members contributed each ingredient and how much in your current shared order details.

• **Player Settings** 
> Set your in-game preferences from Customize, including reminders, optional menu buttons, and whether party members can start shared orders.

• **Update gifts** 
> When Noodle Story receives a massive update like this one, expect a gift from the developer to claim in the **News** menu.

Let's keep cooking! <:slurp:1490910776863621230>

- [x] Replace and reapprove the game-update body's historical quest-restoration wording before adding release metadata or scheduling; preserve the approved title and other wording.
- [x] Approve the new Shared Orders game-update wording before scheduling.
- [x] Delivery: Configured game-update announcement destination.

## 4. Menu Button-Row, Emoji Audit, and Hide-Buttons Setting

The setting is named “Hide additional buttons.” Default behavior remains full. Essential-only removes optional navigation/additional rows while preserving every control required to complete or safely exit the current menu. Select menus, confirmations, required action buttons, pagination needed to access content, and recovery controls are not optional merely because they are buttons.

### Player settings defaults and persistence

| Setting | Default | Scope and behavior |
|---|---|---|
| Party members may start shared orders | Off | Party-scoped; only a party leader can see or change this setting. Recheck active membership, party and leader authority at mutation time. Existing parties retain leader-only creation until enabled. The member who started an order can cancel it, also after the setting is turned off. |
| Daily reward reminder | On | Preserve the existing profile-level `notifications.dm_reminders_opt_out` value and existing DM toggle; never overwrite a player's opt-out. Reuse the current latest-profile selection and daily eligibility/deduplication behavior. |
| Hide additional buttons | Off | Profile-scoped; full menus remain the default. Apply the audited essential/additional rules to legacy and Components V2 menus without hiding required actions or exits. |
| 24/7 House vote-expiry reminder | On | A separate profile-level DM from the daily reminder, sent when vote-based 24/7 House access expires only if the player has no remaining House access. The two reminder settings are independent; turning daily reminders off does not disable this reminder. |

For the separate House reminder, use the existing vote-based expiry and latest-profile selection, not an assumed voting-site cooldown. Schedule one reminder for each new vote-expiry value; immediately before sending, under the profile lock reload and recheck the setting, the currently stored expiry, whether it is due, and current House access using `hasUnlimitedMarketStock(player, now)` in `src/game/subscriptions.js`, which includes both vote and paid access. An extension invalidates the prior scheduled reminder. If any House access remains, suppress that expiry's reminder and record it as suppressed; do not send it later when paid access ends. A new vote expiry is a new occurrence. Keep that state scoped to the profile and expiry, and coordinate concurrent workers; a confirmed delivery or suppression is not repeated, and an unknown delivery is reconciled rather than blindly resent. Avoid sending old reminders merely because the feature is deployed or a setting is enabled; use the existing reminder activity cutoff and emit observable failures. Store the last handled expiry and its state (`sending`, `sent`, `suppressed`, `unknown`) on the profile through `mutatePlayerWithLock`; no new table is needed because only the current expiry matters. Save `sending` before the DM, so a crash is reconciled instead of resent. Reuse the daily reminder job's DM helpers on a separate short interval, since an expiry can fall at any time. Use the approved copy above without alteration. Test on/off independence, expiry extensions, restart/catch-up, paid access active and expired, suppression after paid access later ends, new vote-expiry occurrences, concurrent runs and uncertain delivery. Discord delivery is external, so an entitlement change after the final check cannot be made atomic with the DM; minimize that interval and do not claim otherwise.

### Shared row conventions

| Row | Purpose | Full view | Essential-only view |
|---|---|---|---|
| Context actions | Complete the menu’s primary action | Shown | Shown |
| Confirm/cancel | Confirm destructive or consequential action | Shown | Shown |
| Pagination | Access additional content | Shown | Shown |
| Main navigation | Orders, Buy, Pantry, Profile | Shown | Hidden |
| Secondary navigation | Quests and other optional hubs | Shown | Hidden; retain on a menu only if a slash fallback/Back route is not sufficient to reach it and is classified Essential in that menu’s actual-row table |
| Back/up | Return to a parent screen | Shown | Hidden only for rows with a documented slash fallback or retained Main Menu/Back route; otherwise Essential |
| Menu-specific shortcuts | Additional shortcuts to related features | Shown | Hidden unless classified Essential for the menu/state in the actual-row table |

Unity rules:
- Reuse shared main/secondary/back rows instead of creating menu-local duplicates.
- Apply the setting only after each menu’s required/context action rows are identified.
- Keep owner/auth/scope checks unchanged; hiding a control must not hide state or remove an authorization route.
- Essential-only must have a slash-command/fallback route or visible Back/Main Menu control for any destination whose button is hidden. Back is hidden only when a usable slash/fallback route is documented; otherwise Back is Essential.
- Required recoveries (rescue, insufficient-funds exit, empty sell routes, confirmation/cancel) never disappear.
- Multi-row screens retain row order and fill; do not shift required controls into inaccessible overflow.
- Full and essential-only snapshots must be reviewed for every listed menu and state.

### Menu audit matrix

Before implementation begins, Phase 0 must append an actual-row table for every listed menu/state with exact labels and custom IDs, and classify each row Essential, Additional, or State-required. No implementation may begin for a menu until that menu’s actual-row table is complete and reviewed.

| Menu | Essential/context rows | Additional rows eligible to hide | State-specific notes |
|---|---|---|---|
| Start/Tutorial | required tutorial step/action, continue/confirm | normal main navigation, optional help/hubs | tutorial controls remain authoritative during the tutorial |
| Help | required page/content controls, support link | main nav | required support/access controls remain |
| Main/Menu | primary menu entry points needed for current state | additional nav/hubs/quests/news shortcuts | full row and essential-only classifications completed in the actual-row table |
| Orders Board | Accept/Cook/Serve/Cancel, Select All for current-page actionable orders, Courier when Courier is level 1+, and Serve Ready where eligible | Buy/Pantry/Profile/Main/Quests/Takeout shortcuts; exact hide set in actual-row table | Serve is green/success when at least one accepted order has a cooked bowl ready in the normal flow. Courier occupies the Takeout action location and appears to its right when Takeout is visible; render its dedicated icon before the unchanged `Courier` label, and use green/success whenever a cooked bowl matches an order currently available on the menu, with no remaining-count message; keep it required in essential-only mode. Select All is page-scoped and follows existing capacity/validation rules; tutorial replacement stays authoritative |
| Daily Order Board Menu | recipe select; required pagination; Save Menu and Cancel Draft while a draft exists; Clear Menu while a menu or draft exists | normal main navigation | Corrected 2026-12-31: Save Menu and Cancel Draft already ship. Clear Menu is added by 2I |
| Buy/Market | buy/confirm, required quantity/select actions | Back/Main/related-feature shortcuts | insufficient-funds route remains |
| Pantry | required inventory/action controls | navigation shortcuts | stale inventory must refresh |
| Sell | sell/confirm where applicable | Buy/Market, Forage, Main Menu | empty-state routes may be essential in empty state |
| Forage | primary forage/action, garden/fishing/kitchen state controls | optional cross-feature navigation | locked-feature info remains accessible |
| Fishing | cast/action/confirm, fishing-required controls | optional cross-feature navigation | locked normal feature may use Special trial controls |
| Garden | page/plant/harvest/compost-required controls | optional cross-feature navigation | required actions remain in empty/error states |
| Kitchen/Broths | select/start/collect/cancel-required controls | recipe/menu navigation | active-batch and empty states remain usable |
| Recipes | category/select/detail/action-required controls | optional navigation and related-feature shortcuts | known/craftable/broth sections must remain accessible |
| Cook/Serve flow | required step, confirm/cancel, retry/recover | unrelated navigation | stale-view recovery remains |
| Profile | required profile view/edit action | edit/navigation/store/badges/social shortcuts | required edit/confirm controls remain |
| Customize/Settings | setting controls/confirm; required back/exit | optional navigation/additional feature shortcuts | setting rows remain usable |
| Badges | equip/unequip/confirm and required pagination | main/other feature navigation | only earned/eligible controls remain |
| Collections | required collection/detail/pagination | Achievements/Badges/other navigation | hidden-item rules remain |
| Achievements | required claim/page/filter controls | optional hub navigation | ready-to-claim actions remain |
| Quests | required quest/claim/page controls | optional navigation | claimable controls remain |
| Party | required create/join/leave/manage/contribution controls | optional social navigation | leader-only controls remain authorized |
| Social Stats/Visit/Bless | required social action/confirm/error recovery | optional navigation | blessing sequential-window controls remain |
| Leaderboard | required page/filter/back | optional navigation | pagination remains when needed |
| News/Updates | required detail/claim | optional navigation | compensation claim remains |
| Season | required season/detail/schedule/Back | optional event/hub navigation | seasonal route remains distinct |
| `/noodle event` and Specials | active/schedule/eligible/scoring/claim/leaderboard controls required for state | optional navigation | unclaimed claims remain reachable; no active state must retain normal Event banner |
| Giveaways | enter/status/winner-required controls | optional navigation | uncertain delivery/confirmation states remain non-duplicative |
| Rescue | required recovery action(s), confirm/exit/fallback | optional navigation | never hide required route in rescue |
| Takeout/Counter | required open/start/collect/manage controls | optional navigation | active/inactive and empty states remain usable |
| Store/Upgrades/Specializations/Decor/Staff | required purchase/edit/equip/confirm/pagination; Noodle Courier hire and level-up controls | optional navigation | insufficient funds/error/owned/locked states remain usable; Courier is unlocked at staff level 1 |
| Daily reward/Vote rewards | required claim/confirm/detail | optional navigation | claimable controls remain |
| Notifications/News/health staff surfaces | required acknowledge/reconcile controls where applicable | optional navigation | staff channel no-buttons surfaces remain no-navigation by definition |

### Button emoji audit

Owned by slice 2A. Extract one shared builder for the four copies of the `x1`–`x5` quantity row in `noodle.js` before changing its labels.

Audit every user-facing button in legacy `ButtonBuilder` flows, Components V2 helpers/raw components, dynamic state variants, and link buttons. Use `src/ui/icons.js` (`getButtonEmoji`/`applyButtonEmoji`) and `content/icons.json`; reuse semantic keys where possible, add only missing icon keys, and never use a banner URL as a button emoji.

Initial source scan found these current buttons without an assigned emoji (repeated identical labels are grouped by surface); the planned Courier button is also listed because it requires its own icon. Enter an icon key in the last column for each row. Render the chosen emoji before its label, e.g. `(icon) Courier`, unless it's listed as an icon-only button.

| Button label (keep unchanged) | Surface/callsite | Icon name to use |
|---|---|---|
| `Join Support Server` | `src/commands/noodle.js` (support links) | (no icon)|
| `Open Channel` | `src/commands/noodle.js`, `src/jobs/dailyRewardReminders.js` | (no icon)|
| `Enable reminders` | `src/commands/noodle.js`, `src/jobs/dailyRewardReminders.js` | status_complete|
| `Disable reminders` | `src/commands/noodle.js`, `src/jobs/dailyRewardReminders.js` | cancel|
| `Plots` | `src/commands/noodle.js` (Garden tabs) | planted|
| `Seeds / Compost` | `src/commands/noodle.js` (Garden tabs) | seeds|
| `Select Specialization` | `src/commands/noodle.js` | sparkle|
| `Sell 1 each` | `src/commands/noodle.js` (Sell) - retain the text label after the emoji      | x1|
| `Sell 5 each` | `src/commands/noodle.js` (Sell) - retain the text label after the emoji | x5|
| `Sell 10 each` | `src/commands/noodle.js` (Sell) - retain the text label after the emoji | x10|
| `Clear` | `src/commands/noodle.js` (Sell) | cancel|
| `Accept Selected ({count})` | `src/commands/noodle.js` (order acceptance) | orders|
| `Clear Selection` | `src/commands/noodle.js` (order acceptance) | cancel|
| `Cancel Selected ({count})` | `src/commands/noodle.js` (order cancellation) | cancel|
| `Clear Selection` | `src/commands/noodle.js` (order cancellation) | cancel|
| `x1` | `src/commands/noodle.js` (quantity pickers) - Replace the text label with the emoji | x1|
| `x2` | `src/commands/noodle.js` (quantity pickers) - Replace the text label with the emoji | x2|
| `x3` | `src/commands/noodle.js` (quantity pickers) - Replace the text label with the emoji | x3|
| `x4` | `src/commands/noodle.js` (quantity pickers) - Replace the text label with the emoji | x4|
| `x5` | `src/commands/noodle.js` (quantity pickers) - Replace the text label with the emoji | x5|
| `Buy 1 each` | `src/commands/noodle.js` (Multi-Buy) - retain the text label after the emoji | x1|
| `Buy Needed` | `src/commands/noodle.js` (Multi-Buy) | (no icon)|
| `Buy 5 each` | `src/commands/noodle.js` (Multi-Buy) - retain the text label after the emoji | x5|
| `Buy 10 each` | `src/commands/noodle.js` (Multi-Buy) - retain the text label after the emoji | x10|
| `Clear` | `src/commands/noodle.js` (Multi-Buy) | cancel|
| `Servers` | `src/commands/noodle.js` (dev dashboard) | group|
| `Status` | `src/commands/noodle.js` (dev dashboard) | stats|
| `Prev` | `src/commands/noodle.js` (dev dashboard) | back|
| `Next` | `src/commands/noodle.js` (dev dashboard) | next|
| `Daily` | `src/commands/noodle.js` (quest filter) | (no icon)|
| `Weekly/Monthly` | `src/commands/noodle.js` (quest filter) | (no icon)|
| `Story/Seasonal` | `src/commands/noodle.js` (quest filter) | (no icon)|
| `Vote platform link ({platform})` | `src/commands/noodle.js` (dynamic link buttons) | (no icon)|
| `Add 5` | `src/commands/noodle.js` (Garden compost quantities; surface corrected 2026-12-31) - Replace the text label with the emoji | plus5|
| `Add 10` | `src/commands/noodle.js` (Garden compost quantities; surface corrected 2026-12-31) - Replace the text label with the emoji | plus10|
| `Confirm` | `src/commands/noodle.js` (confirm flow) | status_complete|
| `Cancel` | `src/commands/noodle.js` (cancel flow) | cancel|
| `Back` | `src/commands/noodle.js` (navigation) | back|
| `Bowls Served` | `src/commands/noodleSocial.js` (leaderboard filters) | bowl|
| `Top Coin` | `src/commands/noodleSocial.js` (leaderboard filters) | coins|
| `Top Rep` | `src/commands/noodleSocial.js` (leaderboard filters) | rep|
| `Shop Level` | `src/commands/noodleSocial.js` (leaderboard filters) | level_up|
| `Prev` | `src/commands/noodleSocial.js` (pagination) | back|
| `Next` | `src/commands/noodleSocial.js` (pagination) | next|
| `Back` | `src/commands/noodleSocial.js` (navigation) | back|
| `News` | `src/commands/noodleSocial.js` (navigation) | new|
| `Keep Order` | `src/commands/noodleSocial.js` (shared-order action) | status_complete|
| `x{quantity}` | `src/commands/noodleSocial.js` (quantity picker) | (no icon)|
| `Accept` | `src/ui/acceptFlowV2.js` (per-order action) | orders|
| `Select` | `src/ui/acceptFlowV2.js` (per-order action) | status_complete|
| `Selected` | `src/ui/acceptFlowV2.js` (per-order action) | status_complete|
| `Accept Selected` / `Select Orders First` | `src/ui/acceptFlowV2.js` | orders|
| `Confirm` | `src/ui/acceptFlowV2.js` | status_complete|
| `Cancel` | `src/ui/acceptFlowV2.js` | cancel|
| `Back` | `src/ui/acceptFlowV2.js` | back|
| `Orders` | `src/ui/acceptFlowV2.js` | orders|
| `Cook` | `src/ui/acceptFlowV2.js` | cook|
| `Select` / `Selected` | `src/ui/serveFlowV2.js` (per-order action) | status_complete|
| `Serve Selected` / `Select Orders First` | `src/ui/serveFlowV2.js` | serve|
| `Serve All` | `src/ui/serveFlowV2.js` | serve|
| `Back` | `src/ui/serveFlowV2.js` | back|
| `Orders` | `src/ui/serveFlowV2.js` | orders|
| `Cook` | `src/ui/serveFlowV2.js` | cook|
| `Serve More` | `src/ui/serveFlowV2.js` | serve|
| `Select` / `Selected` | `src/ui/cancelFlowV2.js` (per-order action) | status_complete|
| `Cancel Selected` / `Select Orders First` | `src/ui/cancelFlowV2.js` | cancel|
| `Back` | `src/ui/cancelFlowV2.js` | back|
| `Orders` | `src/ui/cancelFlowV2.js` | orders|
| `-5` | `src/ui/cookFlowV2.js` (quantity adjustment) - Replace the text label with the emoji | minus5|
| `-1` | `src/ui/cookFlowV2.js` (quantity adjustment) - Replace the text label with the emoji | minus1|
| `+1` | `src/ui/cookFlowV2.js` (quantity adjustment) - Replace the text label with the emoji | plus1|
| `+5` | `src/ui/cookFlowV2.js` (quantity adjustment) - Replace the text label with the emoji | plus5|
| `Cook` / `Select Recipe First` | `src/ui/cookFlowV2.js` | cook|
| `Cook All` | `src/ui/cookFlowV2.js` | cook|
| `Back` | `src/ui/cookFlowV2.js` | back|
| `Prep` | `src/ui/cookFlowV2.js` (minigame action) | minigame_prep|
| `Heat` | `src/ui/cookFlowV2.js` (minigame action) | minigame_heat|
| `Plate` | `src/ui/cookFlowV2.js` (minigame action) | minigame_plate|
| `Serve` | `src/ui/cookFlowV2.js` (minigame action) | minigame_serve|
| `Orders` | `src/ui/cookFlowV2.js` | orders|
| `Cook Again` | `src/ui/cookFlowV2.js` | cook|
| `Confirm` | `src/ui/profileFlowV2.js` (specialization confirmation) | status_complete|
| `Cancel` | `src/ui/profileFlowV2.js` (specialization cancellation) | cancel|
| `Save Menu` | `src/ui/dailyMenuV2.js` (added 2026-12-31) | status_complete|
| `Cancel Draft` | `src/ui/dailyMenuV2.js` (added 2026-12-31) | cancel|
| `Clear Menu` | `src/ui/dailyMenuV2.js` (added 2026-12-31) | cancel|
| `Back` | `src/ui/dailyMenuV2.js` (added 2026-12-31) | back|
| `Courier` |  Noodle Courier action button; retain the text label after the emoji | staff_noodle_courier|

This is a baseline, not the completed audit: Phase 0 must sweep all button callsites and dynamic variants, including the quick-action inputs to `src/ui/ordersBoardV2.js`. Every action, navigation, tab/filter, toggle, and feature button must receive an appropriate icon or a documented no-icon exception. Numeric-only quantity controls may remain text-only only when the audit confirms the labels are unambiguous; record each exception. Add missing artwork/keys to the art checklist above and verify each icon renders in both legacy and Components V2 buttons.

**Audit result, 2027-01-01.** Every button definition in `src/` was listed with its icon and compared with the table: all rows match. Three groups were not in the table. Approved 2027-01-01:
- [x] `Refresh` on the developer status page (`src/commands/noodle.js`). Icon `refresh`, which the staff menu's `Refresh` already uses. Added.
- [x] `Claimed ({n})` and `In Progress ({n})` in Achievements (`src/ui/achievementsV2.js`). No icon, like the quest tabs.
- [x] Category tabs in Badges (`src/ui/profileBadgesV2.js`). No icon, for the same reason.

Later, outside this plan: the maintainer will make an icon for every quantity from `x1` to `x20`. The shared-order `x{quantity}` buttons can then replace their text with those icons; until then they stay text only.

The reminder buttons were listed twice with different icons. The rows naming both files (`status_complete` and `cancel`) are kept, so both surfaces match.

### Implementation rules

- Inventory and classify every row in the touched menu callsites before changing shared navigation; do not infer essentialness solely from label.
- Required action, confirm/cancel, owner/scope, recovery, and pagination-needed-to-access-content controls remain.
- Optional navigation and cross-feature shortcuts are the first hide candidates.
- The setting must not remove a menu’s only valid exit or slash-command fallback.
- Use one shared setting predicate/helper for row inclusion; avoid per-menu duplicated toggles.
- Components V2 is the only renderer to build and test, once decision 3 in §0 is satisfied.
- Add full/essential-only snapshots and interaction tests for every listed menu plus rescue/sell/locked-state edge cases.
- Keep button labels and icon meanings consistent across duplicate flows; do not encode a required action only in its emoji.

## 5. Confirmed Noodle Story Special Configuration

- Cadence: one 48-hour standard Special each weekend UTC; 72-hour Cook-Off replaces a regular slot about every 6–8 weeks.
- Current themes: Moonlit Night Market, Forager’s Moon, Community Cook-Off, Golden Ladle Rush, Garden Bloom Festival, Brothmaker’s Weekend, Shared Table Relay, Dockside Derby.
- Scoring: only successful committed actions; stable action/id dedupe; 5/15/30 point framework; 15/30 are progress notices unless per-event approval says otherwise.
- Participation: five qualifying actions; 750 coins + 1,500 SXP + small themed bundle.
- Rank 1: 5,000 coins + 7,500 SXP + 500 REP + the event's own badge + the same bundle as rank 2, in every Special. A winner who already owns that badge receives a recipe clue instead of the badge (maintainer decisions 2026-12-31 and 2027-01-01).
- Rank 2: 3,000 coins + 5,000 SXP + 300 REP + bundle.
- Rank 3: 1,500 coins + 2,500 SXP + 100 REP + bundle.
- Rank 4: 1,500 coins + 1,500 SXP + 75 REP + bundle.
- Rank 5: 1,250 coins + 1,000 SXP + 50 REP + bundle.
- Ranks 6–10: 1,000 coins + 750 SXP + 25 REP + small bundle.
- Community: 2,000 coins + 3,000 SXP + 200 REP + large themed bundle for qualifying participants if the guild target is reached.
- Community target: snapshot active players and use `max(configured floor, active_players × configured per-player goal)`.
- Rewards stack only where eligibility conditions are met.

### Leaderboard ties — approved

- Rank each event instance by final score, highest first. Equal scores share a dense rank: for example, `1, 2, 2, 3, 4`; the next rank does not skip the occupied positions.
- Award every tied player the full reward for their shared rank, including ties spanning the tenth-place boundary. Participation and community rewards remain governed by their separate eligibility rules; no rewards are divided or randomly assigned.
- Order tied names by stable player ID for display only, never to change rank or rewards. Freeze scores and ranks at event close, persist the result, and make retries/claims use that same result.
- [x] Approve tie ranking, boundary behavior, and reward implications before implementing or activating leaderboards.

Calendar, cadence, fixed sequence, revised Forager description, and dense leaderboard ties are approved. Before activation, freeze exact per-event scoring and eligible content, community values, rewards/bundles, temporary-skill values, uploaded assets, and any remaining row-level details.

### Candidate mechanics

- Moonlit: featured market ingredients bought during the event and used in distinct served bowls.
- Forager’s Moon: each successful gather yielding a featured forage item, including repeat finds.
- Cook-Off: committed bowls served toward guild target.
- Golden Ladle: timed orders served under existing quality/speed rules.
- Garden Bloom: eligible plot harvest cycles.
- Brothmaker: distinct broth batches used in successfully served bowls.
- Shared Table: completed shared orders with at least two distinct contributors.
- Dockside: distinct eligible fish/seafood catches, including repeat catches.

For Moonlit and Brothmaker, when eligible and ineligible ingredient or broth stock is mixed, use event-eligible stock first when cooking. Keep an event-eligible count per ingredient, tagged with the event instance, beside the existing stock, and carry it onto the bowl stack when cooking (revised 2026-12-31). After any stock change, cap the eligible count at the remaining stock, so sales and spoilage remove ordinary stock first without separate handling. A Kitchen batch makes one broth, so Brothmaker needs no separate batch ID: counting event broths counts distinct batches (revised 2027-01-01). Define and verify deterministic handling of sales, spoilage, other inventory mutations, stacked bowls and serving selection without inventing credit or changing ordinary consumption quantities; do not activate until the full attribution path is safe.

### Maintainer-filled activation table (row-level gates remain)

The calendar, cadence, and eight-week sequence are approved. This table is not an activation schedule and no event may activate until its row's remaining scoring/content, reward, asset, and temporary-skill gates are resolved. Starts and ends are at 08:00 UTC (moved from 00:00 UTC on 2027-01-01 at the maintainer's request), which is midnight in Pacific standard time, so the approved date reads the same from there to Tokyo. Standard window: Saturday 08:00 through Monday 08:00 UTC. Community Cook-Off window: Saturday 08:00 through Tuesday 08:00 UTC and replaces every eighth standard slot. Approved cadence:
- First standard Special: January 2, 2027 (1/2/27).
- Standard weekly sequence dates: January 2, January 9, January 23, January 30, February 6, February 13, and February 20, 2027; January 16 is occupied by Community Cook-Off.
- Community Cook-Off first date: January 16, 2027 (1/16/27), then every eighth weekend / 56 days (March 13, 2027; etc.).
- The full sequence repeats continuously: Moonlit, Forager’s Moon, Community Cook-Off, Golden Ladle Rush, Garden Bloom Festival, Brothmaker’s Weekend, Shared Table Relay, Dockside Derby.
- “Every event happens every eight weeks” means each theme returns after 56 days: January 2 → February 27 Moonlit; January 9 → March 6 Forager’s Moon; January 16 → March 13 Cook-Off; and likewise for the remaining themes.
- Subsequent 2027 occurrences:
  - February 27 Moonlit Night Market
  - March 6 Forager’s Moon
  - March 13 Community Cook-Off
  - March 20 Golden Ladle Rush
  - March 27 Garden Bloom Festival
  - April 3 Brothmaker’s Weekend
  - April 10 Shared Table Relay
  - April 17 Dockside Derby
- Schedule-instance records must use absolute UTC start/end timestamps; no month/day-only recurrence rule may shift the sequence.
- The Specials Schedule page lists the events that start in the next 31 days. All eight events are in `instances` in `content/specials.json`. An event that is planned but not built can be listed in `announced`: it is shown, but cannot go live or award points. If an event will miss its date, change or remove its entry first, because the page promises it to players.

Where the table differs from the notes under 2E-1 and 2E-2, those notes are newer.

| Special | UTC instance/window | Eligible IDs/actions | Score/dedupe rule | Community target | Reward/bundle/recipe grant | Temporary skill/formula | Assets/copy/status |
|---|---|---|---|---|---|---|---|
| Moonlit Night Market | Sat 08:00-Mon 08:00 UTC; first date January 2, 2027 | The full existing Market pool is eligible; each occurrence features five items spanning at least three categories, each used by a year-round recipe, with at least one used by the starter recipe (revised by the maintainer 2026-12-31; replaces the sorted rotation, which featured only broths). January 2: `noodles_wheat`, `noodles_ramen`, `broth_rich_stock`, `topping_grilled_chicken`, `spice_sesame_oil`. February 27: `broth_soy`, `noodles_udon`, `noodles_thin`, `topping_braised_tofu`, `spice_chili_oil` | One point per distinct committed served bowl using an eligible featured ingredient bought during event; stable bowl/order ID dedupe; no repeat points per bowl | No guild community target; personal milestones only | Small: two rare items; standard: four; large: six, rarity-first, ten units each; proposed bundle pool is drawn from the full rare Market pool, not a fixed six-item subset; cover with approved non-event recipes | No locked skill proposed | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Forager’s Moon | Sat 08:00-Mon 08:00 UTC; first date January 9, 2027 | The full existing Forage pool is eligible; each occurrence rotates/selects a 5-item eligible subset according to the approved pool policy; validate against `src/game/forage.js` `FORAGE_TABLE` | One point per successfully completed gather that yields an eligible featured item; gathering the same ID in separate actions scores each time; stable find/action ID dedupe prevents retries from scoring twice; no rarity weighting | No guild community target; personal milestones only | Small/standard/large 2/4/all 6 items ten units each from `night_herbs`, `ember_peppers`, `dew_greens`, `petal_garnish`, `black_garlic`, `star_anise`; proposed recipe grants: `herb_hill_udon`, `hot_pepper_ramen`, `mushroom_miso`, `spicy_black_garlic_ramen`, and the event-exclusive `starfall_grove_noodles` for recipients of `star_anise` | No temporary skill proposed | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Community Cook-Off | Sat 08:00-Tue 08:00 UTC; first date January 16, 2027; repeats every eighth standard slot / 56 days | Qualifying action: successfully committed bowl serve; no item ID list | One guild point per committed bowl serve; stable serve/order/action ID dedupe; player participation/eligibility minimum five actions |  `floor=25`, `per_player=5`, active player = at least five qualifying actions in prior 14 days, target `max(25, active_players × 5)` | Cook-Off bundle, ten units each: `broth_herbal`, `broth_chicken`, `noodles_wheat`, `topping_braised_tofu`, `topping_roasted_pork`, `spice_sesame_oil`; no additional rare-item recipe grants proposed because the proposed bundle contains no rare-tier item | No temporary skill proposed | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Golden Ladle Rush | Sat 08:00-Mon 08:00 UTC; first date January 23, 2027 | Qualifying action: accepted orders successfully served under existing quality/speed acceptance rules; failed attempts/clicks no score | One point per qualifying committed serve; stable serve/order/action ID dedupe | No guild community target; personal milestones only | Rarity-first bundle, ten units each:`topping_brisket`, `noodles_hand_pulled`, `broth_beef`, `topping_roasted_pork`, `topping_grilled_chicken`, `spice_sesame_oil`; proposed recipe grants `beef_broth_ramen`, `brisket_rich_ramen` | No locked skill proposed | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Garden Bloom Festival | Sat 08:00-Mon 08:00 UTC; first date January 30, 2027 | The full Garden harvest-yield pool eligible by approved Garden seed/yield mapping; each occurrence selects five distinct yields from that full pool per occurrence, using the rotation policy below | One point per eligible completed plot harvest/crop cycle; stable harvest/plot/action ID dedupe; planting alone no score | No guild community target; personal milestones only | Rarity-first bundle, ten units each: `night_herbs`, `ember_peppers`, `black_garlic`, `dew_greens`, `petal_garnish`, `root_vegetables`; proposed recipe grants `hot_pepper_ramen`, `mushroom_miso`, `herb_hill_udon` | Locked Garden temporary access; normal unlock 25; conversion 1 common/uncommon/rare/epic trial batch =25/50/100/200c combined event rewards, inventory removed once at end | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Brothmaker’s Weekend | Sat 08:00-Mon 08:00 UTC; first date February 6, 2027 | The full repository broth pool is eligible; each occurrence selects a five item featured subset with distinct broth IDs from that full pool per occurrence, using the rotation policy below; verify each selection can be obtained and served under existing rules | One point per distinct eligible broth batch used in a successfully served bowl; stable batch/serve/action ID dedupe; crafting alone no score | No guild community target; personal milestones only | Rarity-first bundle, ten units each: `broth_black_garlic`, `broth_glowing_miso`, `broth_seabass_butter`, `broth_oyster_shio`, `noodles_hand_pulled`, `topping_brisket`; proposed recipe grants `spicy_black_garlic_ramen`, `moonlit_miso`, `ember_spice_ramen`, `brisket_rich_ramen` | Locked Kitchen temporary access; normal unlock 45; conversion 1 common/uncommon/rare/epic trial batch =25/50/100/200c combined event rewards, inventory removed once at end | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Shared Table Relay | Sat 08:00-Mon 08:00 UTC; first date February 13, 2027 | Qualifying action: completed shared order with at least two distinct contributors; no item ID list | One point per qualifying completed shared order; stable order/action/contributor-set dedupe; leader authority rules unchanged | No guild community target; personal milestones only | Rarity-first bundle, ten units each: `noodles_hand_pulled`, `topping_brisket`, `broth_seafood_hearty`, `topping_roasted_pork`, `clams`, `shrimp`; proposed recipe grants `brisket_rich_ramen`, `harbor_crab_ramen` | No locked skill proposed | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |
| Dockside Derby | Sat 08:00-Mon 08:00 UTC; first date February 20, 2027 | The full existing Fishing pool is eligible; each occurrence rotates five distinct species from that full pool per occurrence, using the rotation policy below; validate against `src/game/fishing.js` `FISHING_TABLE` | One point per successfully completed catch that yields an eligible featured species; catching the same species in separate actions scores each time; stable catch/action ID dedupe prevents retries from scoring twice | No guild community target; personal milestones only | Permanently unlocked Fishing: rarity-first bundle, ten units each: `grouper`, `salmon`, `tuna`, `eel`, `crab`, `seabass`; proposed recipe grants `grouper_miso_bowl`, `salmon_ocean_udon`, `tuna_eel_deluxe`, `harbor_crab_ramen`, `oyster_shio_ramen`. Temporary Fishing: replace both fish and Fishing recipe rewards with the approved non-Fishing bundle below; validate implementation and economy | Locked Fishing temporary access; normal unlock 65; conversion 1 common/uncommon/rare/epic trial batch =25/50/100/200c per successfully caught trial unit, combined in normal event rewards | Copy approved in §3; banner key and icon key specified; artwork uploaded; built (see 2E) |

**New Forager recipe — approved:** Keep `star_anise` in the bundle and add a nonseasonal, event-reward-exclusive recipe rather than substituting a lower-tier reward. Approved content: `starfall_grove_noodles`, “Starfall Grove Noodles,” rare tier, `season: null`, with one each of `broth_ginger` (common), `noodles_fine` (common), `forest_mushrooms` (common), `topping_roasted_pork` (uncommon), and `star_anise` (rare). Each replacement appears in one existing recipe and retains the tier of the corresponding original ingredient; `star_anise` is retained to cover the reward. Only a Special reward that actually grants the recipient `star_anise` can grant this recipe; permanently retain and allow normal cooking after it is earned, including after the event. Exclude it from normal discovery, clues, scrolls, temporary/rescue recipe grants, and other noneligible award paths; catalog inclusion alone must not make it discoverable. Acquisition exclusivity must be independent of existing seasonal `event_id` gating, which must not make an earned recipe unusable after the event. Trace every recipe source and ensure an unearned recipe is not generated as an order or otherwise granted. Add the approved definition to the bundle and test eligible and ineligible awards, repeated claims, discovery exclusions, cooking, and use after the event.

**Dockside temporary-Fishing replacement — approved:** For a player without permanent Fishing at reward determination, replace the fish bundle and Fishing recipes with ten each of `night_herbs`, `ember_peppers`, `black_garlic`, `topping_brisket`, `noodles_hand_pulled` (all rare), and `petal_garnish` (uncommon). Approved non-Fishing recipe grants are `herb_hill_udon`, `hot_pepper_ramen`, `mushroom_miso`, `brisket_rich_ramen`, and `moonlit_miso`; collectively these cover all six items and use no Fishing ingredients. This matches the fish bundle's item counts and rarity distribution; economic equivalence has not been established. Validate availability, usability, and reward value during implementation without changing the approved selections. Snapshot the selected bundle and permanent-unlock state at reward determination so retries cannot change rewards. A player who permanently unlocks Fishing before that determination follows the normal Fishing bundle; trial catch conversion remains separate from the bundle and follows the existing combined end-card rule.

APPROVED rotation policy for the applicable rows above, except Moonlit Night Market (see its row): sort the validated full source pool by ID, select five consecutive distinct IDs, and advance by five for the next occurrence, wrapping as needed. Freeze each selection for the entire occurrence; do not activate if fewer than five valid IDs are available. Preserve existing availability restrictions and validate that the selected actions are achievable before activation.
Activation gate: calendar, cadence, fixed sequence, full-pool rotation policy, revised Forager’s Moon description, dense leaderboard ties, Starfall Grove recipe, and the Dockside replacement bundle are approved. The maintainer reports the eligible-item work complete; verify the frozen configuration against live source pools and actual achievement paths during implementation without reopening approved selections. Confirm scoring provenance, recipe coverage, temporary-skill conversion units and asset rendering before activation; no approved value is silently substituted. Any new player-facing copy discovered during implementation must be reviewed before activation.

### Bundle policy

- Prefer rarer items within each category when rarity metadata exists; no common-only dilution solely to fill a pool.
- Re-rank candidate pools using repository rarity/tier/acquisition/scarcity metadata.
- If insufficient rare coverage exists, use approved lower-tier coverage; do not invent or duplicate IDs or reward less.
- If a bundle gives rare ingredients a player did not previously access, grant enough recipes usable outside the event to cover every newly accessible rewarded bundle item. `starfall_grove_noodles` is an explicit event-reward-exclusive acquisition exception, not an ordinary discovery reward. Prefer deterministic minimal covering sets and dedupe recipe grants.
- If an ingredient stack is full, grant what fits and keep the remainder claimable. Compute the actually deliverable quantity using the applicable stack and category capacity rules rather than assuming the existing all-or-nothing default will partially grant an item. Persist the ungranted quantity per reward item and profile; currencies, recipes, and previously delivered quantities must not be paid twice. Record each partial delivery and its ledger update atomically, grant the exclusive Starfall Grove recipe only when at least one `star_anise` is actually delivered, and retain the claim until all components are delivered. Add pending/partial-claim copy to §3 for approval and test full stacks, mixed capacity, retries, concurrent claims and restart recovery.
- Temporary locked skill access:
  - Normal permanent unlocks remain Garden 25, Kitchen 45, and Fishing 65.
  - Locked users receive temporary instance-bounded access only for the active Special’s required skill actions.
  - Temporary access never grants the permanent unlock or permission to buy related upgrades. For each skill, inventory every related upgrade and enforce its permanent unlock requirement in both UI and authoritative purchase handling; reject stale controls/direct requests without spending coins. If the player reaches the normal permanent unlock during the event, apply the ordinary unlock and purchase rules.
  - While a player has temporary Fishing without the permanent unlock, do not newly unlock Fishing recipes through trial catches, discovery, scrolls, rewards, or stale/direct attempts; gate both presentation and authoritative grants. Do not remove recipes already owned or alter normal independent unlock behavior outside the trial. A player who reaches permanent Fishing during the event follows ordinary permanent-unlock and subsequent catch rules.
  - For a player without permanent Fishing at Dockside reward determination, replace both the fish items and Fishing recipe awards with the approved non-Fishing bundle; do not silently grant or defer Fishing recipes. Keep reward selection deterministic and replay-safe.
  - Phase 0 must map exact Garden/Kitchen/Fishing upgrade IDs, current unlock guards, and existing locked-state messaging before implementing the guard; add any new player-facing text to §3 for approval.
  - Temporary-skill gathers are event-instance state; at event end, convert once to approved rewards, remove trial-only inventory, and combine those rewards into the normal event rewards line on the combined end-of-event card. Do not label or present trial conversion as a separate rewards category.
  - Normal-unlocked players use normal skill state.

### Assets and indicators

- Eligible items show `{item_name} {event_icon} Event`; pickers unable to render icons use `{item_name} ★ Event`.
  - A drop-down list marks an item only while using that list scores: the Market in Moonlit Night Market, Forage in Forager's Moon, Garden seeds and ready plots in Garden Bloom Festival, the Kitchen in Brothmaker's Weekend, and Fishing in Dockside Derby.
  - Exception, decided by the maintainer 2027-01-02: in Brothmaker's Weekend the Market, its shopping list and bought broths have no marker, because only simmered broths score. The Kitchen's broth list marks eligible broths with `{item_name} ★ Event`, and the Pantry marks simmered broths with their number: `{item_name} {event_icon} Event ({count})`.
- Art assets to create and register in `content/icons.json`:
  - [x] Counting banner — `scene_banner_counting`.
  - [x] Work-ping banner — `scene_banner_work_ping`.
  - [x] One icon for each Special:
    - [x] `event_moonlit_night_market`
    - [x] `event_foragers_moon`
    - [x] `event_community_cook_off`
    - [x] `event_golden_ladle_rush`
    - [x] `event_garden_bloom_festival`
    - [x] `event_brothmakers_weekend`
    - [x] `event_shared_table_relay` 
    - [x] `event_dockside_derby`
  - [x] Matching `scene_banner_*` artwork/key for all eight Specials:
    - [x] `scene_banner_event_moonlit_night_market`
    - [x] `scene_banner_event_foragers_moon`
    - [x] `scene_banner_event_community_cook_off`
    - [x] `scene_banner_event_golden_ladle_rush`
    - [x] `scene_banner_event_garden_bloom_festival`
    - [x] `scene_banner_event_brothmakers_weekend`
    - [x] `scene_banner_event_shared_table_relay` 
    - [x] `scene_banner_event_dockside_derby`
  - [x] Noodle Courier icon — register a dedicated staff icon key and render it on the `Courier` action button.
- Active `/noodle event` uses the active Special banner; no active Special uses `scene_banner_event`.
- Missing assets use approved text/fallback behavior; no placeholder strings or broken URLs.

## 6. Implementation Contracts and Readiness Gates

Approved decisions are the implementation contract. Unchecked bullets identify remaining pre-implementation, technical, or release gates; do not treat them as defaults.

### Contract 1 - Quest integrity and historical compensation

- Seasonal Supper Rush (`seasonal_shared_table`) counts committed **serve** actions for seasonal recipe bowls while the quest is active; cooking alone never counts. Preserve every quest's own action and eligibility predicate.
- Historical serve-credit reconstruction is removed from this release: the available evidence does not establish qualifying serves and their overlap with already credited actions. Do not infer missed serves or describe the compensation below as restored action credit. Discovery of additional evidence does not authorize a separate historical backfill without a new reviewed plan.
- Current saved quest assignments may establish that a profile had an instance, but not that it missed credit. Seasonal rotation can remove active instances, so absence from current state does not establish that a player never had the quest. Verify any assignment-based population and backup consistency before relying on it.
- **Approved compensation:** target profiles with a saved `seasonal_shared_table` quest instance assigned for the current season, regardless of whether a missed serve is provable. Complete an incomplete eligible instance administratively and make its entire saved `quest.reward` claimable in Quests. A completed but unclaimed instance keeps its existing full reward; an already-claimed instance receives nothing extra. Do not issue an additional separate payout or alter Contract 2's update gift.
- On the designated update restart, snapshot the campaign's season occurrence and saved profile/quest-instance identities before progression or season rotation can remove them; use a separate quest campaign marker even if the snapshot shares a startup pass with the update gift. The existing season key is only a repeating season label, not a unique occurrence; matching that label alone is insufficient to identify this season. Resolve assignment timing, configured seasons and event overrides against reliable occurrence evidence. Per the maintainer's decision, skip assignments whose season occurrence remains ambiguous; do not hold them for individual reconciliation or assume they are current. Record aggregate skip counts and reasons without exposing player data. Use the existing global-profile and legacy-fallback rules without creating, merging, or duplicating profiles; distinguish profiles from quest instance IDs. Do not create a quest just to qualify a player. Other unresolvable profile or saved-reward errors remain reported and excluded pending reconciliation. **Occurrence evidence — corrected 2026-12-30:** the maintainer confirms production has never overridden the season settings, so it runs the settings-catalog default `SEASON_MODE: fixed_dates`; the earlier assumption of 28-day rolling seasons applied only to a bare settings object and was wrong for production. The campaign occurrence is therefore the calendar season containing the capture time (for this release `fixed:winter:2026-12-01`, 2026-12-01T00:00Z up to 2027-03-01T00:00Z). An assignment belongs to it when its instance ID and saved season key carry that label and its `assigned_at` lies from the occurrence start up to the capture time. The same label assigned before the occurrence start is a previous year's instance and is skipped; an assignment saved under an event-relabelled season is skipped as a label mismatch. An occurrence is ambiguous only where a saved server row carries its own season settings that resolve to a different occurrence; with shared profiles any such row makes every candidate ambiguous, because a shared profile cannot be tied to one server. The assignments actually present in production are still unverified until the designated restart logs its aggregate capture summary.
- Use a durable campaign record and profile-and-instance-scoped idempotency marker that includes the frozen occurrence and assignment identity; the existing repeating instance ID alone is insufficient. Under the established profile mutation coordination, atomically recheck the assignment and claimed state, mark an incomplete quest complete at its target, apply the same completion bookkeeping exactly once, and save the marker and a durable claimable reward. Coordinate the campaign with live quest completion, normal claiming, season resets and all profile writers; an expired lease alone is not a fence. Already-completed, already-claimed, retry, crash and conflict outcomes must be explicitly classified and never create another reward.
- Preserve the entire saved reward and normal Quests claim experience, including currency, SXP/level-up, REP and lifetime effects. Because seasonal rotation currently removes active quests, retain any compensation-related unclaimed entitlement across rotation and integrate it with **both** quest claim paths so either can claim it exactly once; claiming before and after rotation must share the same durable identity. Do not duplicate an existing completed-but-unclaimed quest's reward or accidentally pay unrelated quests. Test and review any additional player-facing UI or notice copy before release.
- Queue the approved §3 compensation notice after successful administrative completion. The maintainer reconfirmed its existing wording knowing that individual missed credit is unproven; do not silently change approved copy. Record pending notices with the same profile/instance identity; retry without duplicate notices or reward grants. Existing completed/claimed quests must not receive a misleading completion notice.
- Implement bounded processing with durable progress, transaction-safe reruns, explicit errors and no downtime; validate fresh/existing databases and coordinate with all active writers before enabling. Verify a consistent recoverable backup, migration/rollback, season boundary, and authorized production readiness; do not rely on the unverified backup or claim successful coverage without reconciling failures.
- Future quest-credit fixes and replay-safe processing remain in Phase 1B; unprovable historical catch-up credit must not be invented.

Pre-implementation approval:
- [x] Approve current-season assignment-based completion, full saved reward via Quests, and no additional payment for already-claimed instances.
- [x] Approve the §3 compensation notice and notice-card delivery.
- [x] Verify assignment capture and season/global-profile identity and safely preserve claimability across rotation before release.
  - Status — 2026-12-30: capture, occurrence identity, shared-profile/legacy resolution and rotation-safe claiming are implemented and pass isolated tests (Change Log). Production capture is verified only when the designated restart reports its aggregate summary; check that summary before announcing the compensation.

### Contract 2 - Update compensation

Approved contract:
- No update-compensation campaign persistence/claim ledger exists in the checked-in schema; this requires a migration and should not reuse scheduled game-update delivery state as the claim ledger.
- Freeze the eligible-profile snapshot at the designated update restart, using the staff-hotfix's durable snapshot and replay-protected ledger pattern. Bind the snapshot to an explicitly designated `update_id`; a later restart must reuse it, not reset eligibility. Queued/scheduled content separately snapshots its reward object so later content edits cannot change payout.
- The global claim key is `(update_id, Discord user_id)`. Credit only the active profile used to claim; do not merge profiles. In per-guild mode a second guild profile receives the approved already-claimed response and is not credited.
- In global-player mode, a player is eligible if their shared profile existed at the restart snapshot, regardless of the server used to claim. In per-guild mode retain the approved claiming-guild-profile eligibility. Enumerate canonical eligible identities at that cutoff, including legacy fallback, rather than trying to infer original creation from a later global row. Capture before this process can mutate player profiles or rotate quests, bypass stale caches, and coordinate other active writers. Profiles first created after the frozen snapshot are not eligible for that campaign, even if they precede the announcement. Trace and test legacy fallback and restart boundaries before enabling claims; hold unresolved identities for reconciliation, never guess.
- The snapshot and announcement are separate gates: enable News claims only after both the correct durable restart snapshot and successful production update delivery are confirmed, in either order. If snapshot capture fails or is incomplete, report the failure and keep this campaign disabled without silently substituting a later restart's population; preserve normal gameplay where safe. If an old process or other writer prevents a trustworthy cutoff, keep claims disabled pending reconciliation rather than assuming the startup snapshot is isolated.
- Campaign reward schema: `update_id`, release snapshot, eligibility predicate, and reward object containing coins, SXP, REP, item IDs/quantities, and recipe IDs. No expiry unless explicitly configured; premium perks are excluded.
- Claim retries use one transaction and ledger insert/claim lock; duplicate/parallel claims return an idempotent already-claimed result.
- Never publish/enable the campaign before successful update delivery. Disable claims via feature/content gate on publish/claim failure; keep the ledger immutable, reconcile only known grants, and do not automatically reverse rewards already granted.
- Configure and validate rewards for this release before scheduling its announcement. Designate the matching release `update_id` before its restart, whether the announcement is scheduled before or after that restart; a mismatch must not activate claims. For each later gift, the developer may adjust the new campaign's amounts and allowed item/recipe IDs before scheduling. Freeze the reward object at scheduling and eligibility at the designated restart; later edits must not change the queued reward or existing claims.
- Developer configuration: maintain an update-ID-keyed `content/update-gifts.json` alongside `content/game-updates.md`; an entry specifies the proposed coins, SXP, REP, item IDs/quantities and recipe IDs. Omit an entry for a future update without a gift. Validate IDs, integer quantities, nonnegative amounts and duplicate update IDs; invalid configured gifts block scheduling with a clear dev-only error. Extend the existing game-update preview to show the matching gift and scheduling to snapshot it with the post. Keep existing no-gift updates and the Markdown parser compatible. Document the edit/preview/schedule workflow and exercise both normal and reconciled successful delivery; do not activate a gift for private canary delivery.

#### This release's approved gift

| Reward | Proposed amount |
|---|---:|
| Coins | 5,000c |
| Shop XP | 1,500 SXP |
| Reputation | 250 REP |
| Items / recipes | None |

This approved release gift equals five standard vote rewards (`src/game/voteRewards.js`: 1,000c, 300 SXP, 50 REP each); it is not a mandatory default for future updates.

- [x] Approve or revise this release's reward amounts before scheduling the gift campaign.

Pre-implementation approval:
- [x] **Approved designated-update-restart snapshot and eligibility based on the active storage mode, including an existing shared profile in global mode.**
- [x] **Approved global `(update_id, Discord user_id)` dedupe and credit to the active claiming profile.**
- [x] **Approved reward schema, no expiry unless configured, premium exclusion, and disable/reconcile behavior.**

### Contract 3 - Counting startup overview

Approved contract:
- Counting delivery uses `src/index.js`, `src/ui/countingNotices.js`, and the SQLite DB; existing `scheduled_message_state` is job-oriented and should not be overloaded.
- Add a dedicated narrow SQLite table keyed by a fixed one-time campaign ID for this overview and `channel_id`, not the current git/build/deployment ID. Record post id, send/pin/completion status, timestamps, and attempt metadata. Keep the campaign ID unchanged across later deployments; ordinary releases do not rearm the campaign.
- Enforce a single production occurrence for the fixed campaign across channel changes, even if the table also stores or keys by `channel_id`. Freeze the attempted destination before sending; a changed channel must not silently create a second occurrence or bypass reconciliation of an unknown send. Keep private-canary state separate so a canary cannot consume or rearm the production occurrence. Reuse `resolveCountingSettings` for the configured official/canary destination and its existing readiness gates.
- States: `pending`, `sent`, `pin_confirmed`, `complete`, `failed`, `unknown`; complete only after a send returns a post id and pin is confirmed.
- Initiate once on the next startup after this feature's deployment; ready/reconnect callbacks dedupe in-process. After confirmed completion never post again on later starts or deployments. If initial send/pin fails or is unknown, reconcile on a later startup; require operator action if channel/post/pin state cannot be proven. Confirmed failures are diagnostic and retry at most once per startup; never blindly duplicate a send or pin.
- Require View Channel, Send Messages, and pin permission (verify the installed discord.js v13-era permission); missing capability emits a startup diagnostic and is reconciled manually without blocking counting readiness.
- An environment-variable disable switch suppresses send/retry. Reset the marker only after channel/post/pin reconciliation. Remove/unpin only bot-owned overview posts, never community pins or posts with uncertain ownership.

Pre-implementation approval:
- [x] **Approved dedicated fixed campaign/channel table, states, and completion condition; deployment changes never rearm it.**
- [x] **Approved next-startup reconciliation, one retry per startup for confirmed failure, and disable/reset policy.**
- [x] **Approved permission diagnostic and bot-owned post cleanup boundaries.**

### Contract 4 - Public widget

Approved contract:
- Existing HTTP listener is gated by `NOODLE_WEBHOOK_PORT`; the public route should not share authenticated webhook route prefixes or require secrets for aggregate public counts.
- Public source definitions should reuse bot/server count, active noodle shop count, and official member count derivations already used by counter sync; a cached snapshot is required rather than per-request database/Discord queries.
- CORS cannot authenticate public access; it limits browser origins. Response contains aggregate counts and timestamp only.
- Approved route is `/public/noodle-stats`; desired public URL is `https://webhook.noodlestory.lol/public/noodle-stats`. Proxy/base URL forwarding still requires external confirmation with PebbleHost.
- Refresh from the official stats reconciliation interval (minimum currently 60 seconds); cache for the same or a modestly longer interval. Allow browser origin `https://noodlestory.lol`; return aggregate server/shop/member counts and `updated_at` as ISO 8601 UTC.
- Existing Discord, Stripe, and vote paths on `webhook.noodlestory.lol` provide evidence that the proxy/hostname can reach a shared listener/port and can support multiple application paths. This does not prove PebbleHost forwards arbitrary additional paths; path forwarding may be hostname-wide, fixed-location, allowlisted, or separately configured.
- Update — 2026-12-31: GET requests to `/public/noodle-stats` and `/` both returned `404`, `text/plain`, body `not found`, which matches the bot's own unmatched-route response. The proxy most likely forwards every path. Build the route directly; a request to the live route is the final confirmation.
- Safest default: before requesting a second port or second reverse proxy, implement/test `/public/noodle-stats` on the existing listener and existing hostname; treat it as a shared hostname-to-port proxy unless PebbleHost documentation/panel behavior proves otherwise.
- External forwarding test: request the public route and classify the result:
  - correct JSON: proxy reaches listener and path forwarding works;
  - application 404/other bot response: proxy reaches listener, but route/method/path handling needs review;
  - platform/TLS/gateway/upstream/connection error: proxy, DNS, destination port, or host configuration needs investigation.
- The existing routes prove the listener/topology is shared, not that every proxy panel configuration is capable of arbitrary additional paths. If the public route fails, ask PebbleHost specifically whether the existing hostname proxy forwards arbitrary additional paths or requires fixed/allowlisted paths, and check DNS/TLS/destination port.
- An environment feature switch disables the route or returns 503. Rollback restores the prior HTTP route; never expose private fields. Keep the public response limited to aggregate counts and timestamp.

Pre-implementation approval:
- [x] **Externally confirm proxy forwarding for the approved public URL with PebbleHost.** Confirmed 2027-01-01: the public address returns the JSON.
- [x] **Approved refresh interval, cache policy, CORS origin, aggregate payload/timestamp, and disable/rollback behavior.**
- [x] The desktop/mobile mock with its loading, error and stale states was approved on 2027-01-01, and the maintainer confirmed the widget on the live website the same day. **Review the desktop/mobile mock and live preview, including loading/error/stale states, before production.**

### Contract 5 - Giveaways

Approved contract:
- Current giveaway week and prize selection live in `src/game/giveaways.js` and `content/giveaways.json`; pools use the existing four reward types and validators.
- Post the reminder Sunday at 18:00 UTC, within the Wednesday-to-next-Wednesday window, to the existing announcements destination and role. Use the approved copy/mention in §3 and existing deployment IDs.
- Revised 2026-12-31: start the thread from the giveaway message with `message.startThread`. Discord allows one thread per message and gives it the message's ID, so an uncertain or repeated create resolves by fetching that ID (`160004` means it already exists). Only the confirmation message inside the thread needs a saved claim and `unknown` state; reuse `scheduledDelivery.js`.
- Create VALOR winner confirmation thread from the giveaway message, then send confirmation there rather than in the giveaways channel. Persist attempted giveaway/thread IDs and outcomes; reconcile Discord first. Unknown create/send requires operator/manual state; never create a duplicate thread blindly.
- `/noodle-dev admin giveaway_valor_fulfilled` must acknowledge and return **ephemerally** for every authorized/unauthorized, success, failure, already-confirmed and uncertain outcome. Existing handler replies request `ephemeral: true`, but `runNoodle` currently defers publicly for dev admins; include this subcommand in the ephemeral initial-defer policy and verify actual deferred/edit/follow-up behavior. The separate winner-facing thread confirmation remains visible in its thread; it is not the command response. Preserve fulfiller authorization and official-guild checks.
- The current validators still use 5,000-coin and 50-VALOR steps; change them to the approved 1,000 and 5.
- Existing `content/giveaways.json` pools are the baseline; randomize prize amounts within those pools. Approved validators/ranges: coins 5k–50k in 1k increments; VALOR 100–500 in 5 increments.

Pre-implementation approval:
- [x] **Approved reminder schedule/destination/role policy and copy packet.**
- [x] **Approved prize pool basis, randomized amounts, ranges, and increments.**
- [x] **Approved thread reconciliation and no-blind-duplicate behavior.**
- [x] **VALOR fulfillment command response must be ephemeral; winner thread confirmation remains separate.**

### Contract 6 - Noodle Story Specials

Approved schedule and repository constraints:
- Seasonal events come from `content/events.json` and `/noodle season`; Specials need a separate schedule/instance overlay and must not overwrite `server.active_event_id`.
- 2E is blocked until one frozen activation table exists per event: UTC start/end, eligible source IDs/actions, point/dedupe rule, community target, reward/bundle/recipe grant, temporary-skill rule/formula, assets, and approved copy.
- Exact eligible lists and formulas must come from validated content/config and not be inferred from candidate bundles.
- Approved calendar, cadence, exact instances, and full-pool rotation policy are defined in §5, which is the single source of truth.
- Event names, banner/icon behavior, normal no-active fallback, combined end-of-event reward presentation, and revised Forager copy are approved in §§3 and 5. Verify uploaded artwork URLs and the exact temporary-skill conversion values and units before activation; do not reopen approved values without a demonstrated issue. Normal Garden/Kitchen/Fishing unlock levels remain repository constants unless separately changed.

Pre-implementation approval:
- [x] **Approved calendar, cadence, eight-week sequence, exact UTC instances, and full-pool rotation policy.**
- [x] **Freeze each event's remaining eligible-ID/action, scoring/dedupe, community target, reward/bundle/recipe, and temporary-skill values before activation.**
- [x] **Approved revised forage-only description and dense leaderboard ties.**
- [x] **Approved banner/indicator behavior and normal/no-active fallback; upload and verify all artwork URLs before activation.**

### Contract 7 - Menus

The menu policy and audited matrix in §4 are the source of truth for row classifications, fallback behavior, and legacy/Components V2 parity. Verify exact labels/custom IDs for each touched menu/state against that audit as implementation proceeds. The same inventory also covers alphabetical picker ordering and the page-scoped order Select All action.

The maintainer reports the menu matrix audit complete. Reuse that audit rather than requesting another; while implementing each touched menu, verify its actual generated rows/custom IDs and dynamic locked, empty, stale, tutorial, pagination and recovery states against it, including Discord row/component limits and full/essential-only rendering. Record and resolve any mismatch without changing approved classifications silently.

Pre-implementation approval:
- [x] **Approved setting label: “Hide additional buttons.”**
- [x] **Approved shared rules for required actions, confirmations, pagination, exits/fallbacks, and recovery controls.**
- [x] **Complete and approve actual-row classifications and menu/state exceptions from repository labels/custom IDs.**
- [x] **Complete the button emoji audit: assign an icon or documented exception to every button in the §4 baseline and full callsite sweep.**
- [x] **Approve full vs essential-only rendered snapshots for legacy and Components V2.**

### Contract 8 - Noodle Courier

Repository-derived contract:
- Staff roster/configuration is in `content/staff.json`; hiring and level-up costs use `base_cost`/`cost_scaling` in `src/game/staff.js`, and each staff level consumes staff capacity.
- Display name and description are `Noodle Courier` and `Carries prepared bowls from your kitchen to hungry regulars, automatically fulfilling matching orders.`
- Level 1 is the Courier feature unlock. The `Courier` button is placed in the Takeout action location; if Takeout is visible, Courier is immediately to its right. Render the dedicated Noodle Courier emoji before the unchanged text label `Courier` (`(icon) Courier`), never as an icon-only button. Whenever a cooked bowl matches an order currently available on the menu, Courier uses green/success style; do not show remaining counts. The button is unavailable before level 1.
- Courier must handle acceptance, capacity, and rewards exactly as a player's normal acceptance and serve would. Already accepted matching orders use their existing acceptance snapshot and expiry; newly accepted matches must use the normal acceptance validation, current capacity, timestamps/expiry, state transitions and applicable side effects before the normal serving path. Do not bypass a full acceptance limit or modify unrelated accepted orders. Recheck capacity after each committed serve so available slots can be reused without exceeding the normal concurrent limit.
- Reuse normal serve eligibility, order completion, inventory consumption, rewards/progression, and response composition; do not separately calculate or approximate manual-serve rewards. Respect normal restrictions, including active Takeout shifts and tutorial behavior.
- Phase 0 must verify both accepted and available-board matching, canonical order selection, acceptance side effects, stale/expired orders and state boundaries against the deterministic contract below. Resolve any conflict or newly exposed behavior needing a product choice before implementation. Stop safely when no normally eligible match can be accepted or served.
- Aggregate currency rewards across the batch and preserve discovery, recipe/item unlock, level-up, and other normal reward notices. Do not display individual orders or a remaining-match count; the Courier button's green/success state indicates more eligible work.
- The batch must not serve a bowl or fulfill an order twice on retries. Inventory bowls without a currently eligible order are not delivered; exact matching follows the reviewed manual-serve contract, and a failure rolls back the whole action.

#### Deterministic execution and recovery

Revised 2026-12-31. The previous version used one commit per order, a renewable lease and partial-result recovery.

- **One transaction.** Take the user lock and run the whole action in one immediate transaction with no `await` inside: recheck the lease, read the profile fresh, process every order in memory, then save the player, the server and one ledger row. A failure rolls back everything, so there are no partial results to reconcile. A retry of the same interaction returns the stored result.
- **Generate the board once** and look orders up in a map. Do not call `findOrderByToken` per order; it regenerates the board each time.
- **Order of work.** Accepted matches first, by earliest expiry, then oldest acceptance, then full order ID; accepted orders without an expiry come last. Then board matches by `order_index`, then full order ID. Do not add candidates that appear because of recipe unlocks during the action. The level cap limits successful serves, not orders inspected.
- **Per order.** Revalidate expiry, Takeout and tutorial restrictions, board membership and accept capacity against the in-memory state, and skip what no longer qualifies without consuming a bowl. Serve accepted orders even when slots are full. For a new order, apply the normal acceptance transition, including Prep Chef and tutorial advancement, before serving it. Each serve frees its slot for the next order. Choose bowls with the existing `getBestBowlEntry` rule, and keep the per-action discovery limit.
- **Same rules as manual serving.** The serve logic sits inside the `serve` branch of `noodle.js`. Extract the per-order part once and use it for both paths; do not copy it.
- **Measure before building further.** A scratch run with a padded profile of about 20 KB took 3.6 ms to generate a 500-order board, but did not include serve rewards or Prep Chef. Measure a real 500-order action in an isolated fixture first. If it blocks the process for more than one second, split it into transactions of 50 under the same lock, each with its lease recheck, and record progress in the ledger row.
- **Responses.** Send to Discord after the commit. If the response is lost, the retry shows the stored result; the approved uncertain-result copy covers a failed send. Notices beyond Discord's limits go through the existing pending notice cards.

#### Approved coin-cost/effect table

Pricing basis: existing staff use `floor(base_cost × cost_scaling^current_level)`. Current highest-cost Epic staff (Gardener/Fisher Crew) use 3,200c base and 1.55 scaling for 10 levels; this proposal keeps that scaling, doubles the starting cost, and caps Courier at 10 levels. Each level uses one staff-capacity slot under existing rules.

Approved: `base_cost=6,500`, `cost_scaling=1.55`, `max_level=10`; each level increases the maximum orders served by one Courier button use by 50. Level 1 unlocks Courier and serves up to 50 matching orders per use; level 10 serves up to 500. Repeated uses can serve remaining eligible matches. Total cost from level 0 through level 10 is 934,128c, approximately twice the existing 10-level Epic staff total.

| Upgrade | Cost | Max orders served per Courier use after upgrade |
|---|---:|---:|
| Hire (level 0 → 1) | 6,500c | 50 |
| Level 1 → 2 | 10,075c | 100 |
| Level 2 → 3 | 15,616c | 150 |
| Level 3 → 4 | 24,205c | 200 |
| Level 4 → 5 | 37,518c | 250 |
| Level 5 → 6 | 58,152c | 300 |
| Level 6 → 7 | 90,137c | 350 |
| Level 7 → 8 | 139,712c | 400 |
| Level 8 → 9 | 216,554c | 450 |
| Level 9 → 10 | 335,659c | 500 |

Pre-implementation approval:
- [x] **Approved: 6,500c base / 1.55 scaling / 10-level cost table and +50 served orders per level.**
- [x] **Approved matching against current orders, manual eligibility, once-only serving, and unmatched-bowl retention.**
- [x] **Phase 0: trace the specified match order and manual acceptance/serve capacity, side-effect, idempotency, error, and partial-result contract against current code.** Implementation and concurrency/parity tests remain outstanding.
- [x] **Approved Takeout placement and green-state behavior; exact row classification remains part of the §4 audit.**
- [x] **Approved Courier success, no-match, and uncertain/partial-result copy in §3.**

## 7. Implementation Phases

### Consolidated execution map

Release order is in §0; within a release, follow the order there. Follow the template's phase order and exit criteria. Within each phase, complete the slices in the order below; a slice owns its code, focused tests, documentation and callsite sweep together. The detailed contracts in §§3–6 remain authoritative, including approved copy and delivery choices; this map does not replace or reapprove them. Update the phase checklist and change log after each code change, record exact verification results, and stop on regressions.

| Order | Slice and shared touchpoints | Prerequisite and focused exit |
|---|---|---|
| 0 | Baseline, current GitHub state, migration/lock inventory, quest evidence, Courier and temporary-skill traces | Record known failures and the excluded historical backfill; confirm remaining inputs per contract and retain activation/production gates. |
| 1A | Dependencies and security: manifests, lockfile, PRs and alerts | Recheck current state; make compatible fixes, validate affected paths and record unresolved alerts before progressing. |
| 1B | Quest producers, committed serves, harvest and blessing progression; assignment-based quest compensation | Establish normal action/credit behavior without reconstructing historical serves; implement and verify Contract 1's separate completion and claim flow. |
| 1C | Upgrade response and harvest regression | Reuse existing validation and the 1B harvest behavior; verify insufficient funds leave state unchanged. Special-skill purchase guards remain in 2E. |
| 1D | Update gift configuration, scheduling, persistence and claims | Contract 2 determines migration, snapshot and transaction boundaries; test fresh/existing databases and duplicate claims. |
| 1E | Rescue, blessing interaction, sell recovery and command-window error handling | Build on 1B progression; audit all command error paths and preserve usable windows or recovery across shared response helpers. |
| 2A | Player Settings, party permission, reminders and shared row policy | Preserve existing opt-outs; establish defaults and row policy before applying them in 2C and 2H. |
| 2B | Official counts and widget | Reuse one refreshed count snapshot; validate proxy forwarding and mock/live previews before production enablement, per Contract 4. |
| 2C | Ingredient/broth menus, shared-order contribution details, picker ordering, Select All and Serve state | Apply 2A row policy and the approved audit; reuse persisted contributions and existing ingredient and order rules. |
| 2D | Giveaway prize selection, reminder, VALOR thread and ephemeral admin response | Verify separate public and private delivery paths, persistence and uncertain outcomes together. |
| 2E | Specials, scoring provenance, rewards, trial skills and recipe grants | Contract 6 and §5 activation-table gates apply; verify producer hooks after 1B and permanent-upgrade guards alongside 1C without changing approved event values. |
| 2I | Clear the daily order board menu | Decision 4; no dependency on other slices. |
| 2J | Native containers in the social commands | Do before 2C's shared-order details, which edit the same code. |
| 2F | Consolidated into 1E | No second implementation slice; retain this identifier for existing references. |
| 2G | Runtime health, failure investigation and counting overview | Investigate before changing causes; fix the known counting-test mismatch and implement Contract 3's fixed startup marker. |
| 2H | Courier staff and normal acceptance/serve integration | Use 1B progression, 2A/2C menu behavior and Contract 8's ordering and single transaction; test manual parity and rollback. |
| 1F | Close-out of Phase 1 | Shared save path, error text and the open decisions; then release A. |
| 4–5 | One regression pass, release and canary, repeated for each release | Sweep shared callsites once, run combined targeted and full checks, and retain every migration, activation, evidence and production approval gate. |

Phase exits remain mandatory. Historical backfill is out of this release; do not invent data or silently expand scope. Document Special activation blockers and keep the affected activation disabled. Do not treat an unrun canary, forwarding check, migration check or production approval as complete.

### Phase 0 - Baseline and Inventory

Exit: baseline recorded; active callsites/evidence/config/assets identified; no implementation slice starts with unresolved required inputs.

- [x] Capture lint and targeted test baseline; failures are recorded below and are not represented as fixes.
- [x] Inventory quest producers, persisted evidence, event consumers, menu payloads, migrations, and active callsites; record the source-level inventory and identified implementation risks below. Behavioral fixes and their regression tests remain in the implementation phases.
- [x] Inventory and classify bot-wide slash, component and modal response/defer/delete/edit/follow-up paths; record source findings and isolated mock results below. Actual Discord failure recovery and preservation of each affected window remain explicit 1E tests; the inventory does not claim those failures are fixed.
- [x] Maintainer completed the menu matrix and button-icon audit; reuse the §4 classifications and documented exceptions.
- [x] Confirm GitHub PR/alert baseline and exact lockfile resolutions.
- [x] Record that missing seasonal quest credit cannot be established from the available evidence and remove historical backfill from this release.
- [x] Inventory current-season assignment capture, profile identity and season rotation under Contract 1; skip assignments with ambiguous season occurrences. Implementation and claim-preservation tests remain in 1B.
- [x] The maintainer reconfirmed the existing approved quest notice despite the limitation that individual missed credit cannot be established from assignment alone.
- [x] Maintainer reports the event eligible-item selections complete and the Dockside replacement bundle approved.
- [x] Record the maintainer-approved eligible-item selections and source-pool findings; no further approval of those selections is requested. Validate implementation availability, attribution, reward usability and asset rendering before the affected Special activates; do not silently change approved IDs.
- [x] Verify and record Contract 3's planned fixed campaign/channel marker, persistence, states (`pending/sent/pin_confirmed/failed/unknown/complete`), send/pin unknown handling, retry/reconciliation rules, bot-owned post identifier, and rollback/reset procedure. Implementation and migration tests remain outstanding.
- [x] Trace staff cost/capacity rules, cooked-bowl inventory, order matching, manual acceptance and serving. The execution/recovery contract is specified in Contract 8; implementation and concurrency tests remain outstanding.
- [x] Inventory Garden/Kitchen/Fishing upgrade IDs and permanent-unlock purchase guards for temporary Special skills; authoritative guards and their tests remain implementation work.
- [x] Inventory the proposed startup boundary and canonical profile-resolution rules, including legacy-only profiles, caches and writer coordination. Production uses global player storage and the maintainer selected the update-restart cutoff. Implement and validate the actual snapshot, including writer coordination, in 1B/1D; do not infer eligibility from a migrated row's timestamp alone.
- [x] Decide whether automated Takeout catch-up serves, party shared-order servings, and Prep Chef purchases count toward their applicable quests; the maintainer approved counting them as specified in 1B.

#### Phase 0 source and baseline findings — 2026-12-28

- **Quality baseline:** `npm run lint` passed using the currently installed packages. `node --test --test-concurrency=1 test/quests.test.js test/orders-board.test.js test/orders-board-v2.test.js test/orders-board-menu-dispatch-v2.test.js test/serve-flow-v2.test.js test/serve-failure-buttons.test.js test/upgrades.test.js test/counting.test.js test/counting-rewards.test.js test/giveaways.test.js test/db-migrations.test.js test/forage-fishing-cooldown-pity.test.js test/garden-kitchen-achievement-metrics.test.js test/noodle-dev-admin.test.js` finished with **104 passed, 1 failed**. The pre-existing failure is `test/counting-rewards.test.js:58`, whose expected notice differs from the maintainer's current wording. Node was v24.20.0 and npm 11.19.0; installed ESLint 10.13.0 does not satisfy the manifest's `^10.15.0`, and installed minimatch 11.0.4 differs from the lockfile's 11.0.9. Do not treat this as a clean-lockfile baseline. No dependencies or source were changed.
- **Additional baseline:** `node --test --test-concurrency=1 test/takeout.test.js test/takeout-menu-season-guard.test.js test/social.test.js test/db-player-schema.test.js test/dev-profile-safety.test.js` passed **57/57**. `NOODLE_SKIP_DB=1 node --test --test-concurrency=1 test/staff.test.js` passed **22/23**; its command-wrapper test failed because it attempts a database read while that invocation deliberately disables the database. Re-running `node --test --test-concurrency=1 test/staff.test.js` against a temporary copy with an isolated database passed **23/23**; the temporary copy was removed.
- **Quest producers:** `content/quests.json` currently uses 13 event types: `bless_player`, `broth_collect`, `buy`, `cook`, `earn_coins`, `fishing_catch`, `forage`, `garden_compost`, `garden_harvest`, `garden_plant`, `serve`, `shared_order_complete`, and `tip_player`. `applyQuestProgress` callsites are in `src/commands/noodle.js` and `src/commands/noodleSocial.js` (plus simulation). Manual board serving and the manual Takeout serve route pass seasonal counts; the slash `/noodle-social visit` path does not call quest progress or persist its modified visitor, unlike the two component blessing paths. Manual harvest reports `harvestedPlots`, while the six auto-harvest callsites do not forward those results to quest progress. Prep Chef purchases consume coins/stock and add ingredients but do not emit a `buy` quest event. Audit all producers and retries in 1B rather than infer parity from event-type presence.
- **Quest producer inventory — 2026-12-30:** `quests.js` assigns and rotates instances, filters progress by action plus optional NPC/tier, caps progress, records completion and saves the reward in the player JSON. The two claim paths are the main `noodle.js` `quests_claim` flow and `/noodle-quests claim`; the main path prepares/rotates quests first. Existing producers and review targets are:

  | Action type | Production source and counted unit | Identified gap or boundary |
  |---|---|---|
  | `serve` | `noodle.js` manual board and manual Takeout serve, successful bowls; board includes NPC counts and both include seasonal counts | Automated Takeout and shared-order servings lack this event; do not invent NPC attributes. |
  | `earn_coins` | `noodle.js` board/Takeout serve rewards and single-item sell | Current general coin-quest descriptions specify serving customers, but a single-item sale also advances them; multi-sell does not. Seasonal coin credit uses seasonal serve amounts. Test and correct the single-sale mismatch without granting unrelated income credit. |
  | `cook` | `noodle.js` cook, base `batchOutput`, with recipe tier | Double-crafted extra bowls are added to inventory but are not included in this quest amount; verify intended bowl-count semantics including salvage and test the result. |
  | `forage`, `fishing_catch` | `noodle.js` successful retained forage action / retained fish quantity | Full-pantry or zero-retained actions do not emit credit; preserve the action-specific units and test partial capacity. |
  | `broth_collect` | `noodle.js` accepted collected-broth quantity | Preserve accepted quantities and retry behavior. |
  | `garden_compost`, `garden_plant`, `garden_harvest` | `noodle.js` made bags, successful planting, and manual harvested plots | Auto-harvest callsites omit quest progress; partial harvest and retries require tests. |
  | `buy` | `noodle.js` successful direct/bulk purchased quantity | Prep Chef purchases omit quest progress. |
  | `tip_player`, `bless_player` | `noodleSocial.js` successful tips and modal/picker blessings | Slash visit omits giver persistence and quest progress; rejected active blessings must not count. |
  | `shared_order_complete` | `noodleSocial.js` one event per contributing profile on completion | Contributor rewards are saved before the order completion marker; partial failures/retries require replay-safe coordination. |

  Existing earn/cook amounts and all other event mappings are source findings, not proof every gameplay path is correct. The simulation has separate non-production producer calls. `quests.completed`/`claimed` and instance fields are aggregate state, not a per-action ledger.
- **Other inventory boundaries — 2026-12-30:** `eventSync.js` derives and persists active event IDs; `dailyReset.js`, `gameUpdates.js`, and `noodle.js` consume the season/event context and effects. The new Specials scoring/claim ledger is not present and remains 2E work. Menu generation and routes are mapped in §§4 and 8; response ownership and visibility are classified below. `schema.sql` owns existing player, server, lock, idempotency, social, counting and scheduled-delivery tables; `openDb` runs it and `ensureRuntimeSchemaColumns` applies additive runtime columns transactionally. New campaign/event/notice persistence and its fresh/existing-database tests remain implementation work. The standalone quest, staff and upgrade commands use `user:{id}` locks, whereas main/social paths use `lock:user:{id}`; these keys do not coordinate with each other, and the eight-second leases are not fencing. Claim and payout designs must coordinate all writers rather than assume either lock protects the other.
- **Active-blessing and error-window trace:** `grantBlessing` rejects a recipient's unexpired blessing with `BLESSING_ACTIVE`, then separately checks that recipient's cooldown. `/noodle-social visit` and both modal/recent-picker blessing paths translate active/cooldown errors; the slash success path separately lacks the giver persistence/quest call above. `handleVisit` publicly defers before calling `errorReply`; that helper deletes the non-component deferred reply before an ephemeral follow-up. `componentCommit` also has delete/reply and target-message fallback paths used by other social interactions. These are concrete audit targets, not proof of the cause of every reported disappearing window. Trace initial/deferred visibility, source vs temporary reply and each shared caller before changing them.
- **Command response inventory — 2026-12-30:** the six registered commands route through `commands/index.js`; `noodleDecor.js` renders payloads rather than independently acknowledging interactions. The following classifies their shared response families; concrete exception/error cases, Discord permissions and legacy/V2 behavior remain test obligations in 1E.

  | Route or helper | Current response behavior | Window/recovery boundary |
  |---|---|---|
  | `index.js` central component and slash catch | Many buttons/selects receive `deferUpdate`; the error helper deletes an acknowledged `@original` then sends a private follow-up. Stale/unknown/already-acknowledged cases can return without a user-facing response. | A component-deferred original can be the source window; never assume this deletion only removes a temporary slash reply. Preserve/log safe recovery and private visibility. |
  | `noodle.js` `componentCommit` | Ephemeral replies use reply/follow-up; public components edit the original, with raw V2 and other fallbacks. Modal target-edit branch deletes its modal reply before attempting the edit. | Verify deferred source ownership and the pre-edit deletion/failure path; keep original controls and expose recovery if the target edit fails. |
  | `noodle.js` slash/override commit | Public slash defer is deleted before a private follow-up; an override target edit deletes the modal reply after a successful edit. | Slash/modal cleanup is intended for its own interaction reply, not the separate target; verify visibility and that failure never strands the target. |
  | `noodleSocial.js` `errorReply`/`componentCommit` | Private error on acknowledged non-components deletes their reply, then follows up; component errors follow up without that deletion. Target-edit success cleans up a non-component reply after editing; target-edit failure deletes that reply before its reopen notice. | Distinguish temporary interaction replies and original component messages, including modal submissions with a source message. Test failed follow-up and target edit as well as success. |
  | `noodleSocial.js` party target-edit and `sendSocialPayload` | Party target-edit success deletes the acknowledged interaction reply; V2 send uses deferred raw edit and reply fallback. | Verify party route is not deleting a component source and that a successful defer followed by failed raw edit cannot strand its response. |
  | `noodleQuests.js`, `noodleStaff.js`, `noodleUpgrades.js` | Slash send wrappers use reply/edit or V2 raw-original edits; no explicit `deleteReply`. Quest/staff recheck acknowledgement after a failed initial defer/raw edit, but upgrades tries a fresh reply in that catch. | Verify upgrade failure after a successful defer and preserve private/public state; also test V2-invalid-type fallbacks and command error propagation. |
  | `index.js` staff/upgrade component dispatch | Routes returned ephemeral payloads through follow-up/reply; non-ephemeral payloads use update/edit with raw V2 fallback. Staff components are excluded from the central early defer. | Test insufficient funds and other error payloads, unacknowledged versus deferred states, and source-window preservation. |
  | `noodleDev.js`, `ui/componentsV2.js` | Dev owner mismatch tries to edit the existing deferred reply then privately follows up; shared V2 reply helper edits acknowledged originals and otherwise replies. | Test V2/source content preservation on denied controls and failed edits. Shared helper errors propagate; do not assume recovery succeeded. |

  Isolated checks: `NOODLE_SKIP_DB=1 node --test --test-concurrency=1 test/social-ephemeral-v2-reply.test.js test/orders-board-menu-dispatch-v2.test.js` passed 4/4. Mocks of the actual social helper confirmed deferred component errors and target-fetch failures follow up without deletion, while the corresponding deferred non-component paths delete then follow up; the target failure sends a private reopen notice. A mock of the installed Discord library confirmed `deferUpdate` uses callback type 6 and `deleteReply` defaults to `@original`. These checks do not prove live Discord deletion, all failure branches or the underlying cause of every disappearing window; reproduce those in 1E without exposing private data.
- **Shared-order contribution display:** `shared_order_contributions` already stores cumulative quantities by order, user and ingredient; `getSharedOrderContributions` reads them. The current-order and leader-refresh views in `noodleSocial.js` show aggregate ingredient progress but not contributor details; both consume `buildSharedOrderUiProgress`, which hides Fishing ingredients for viewers without that skill. The modal and quantity contribution routes re-read contributions after commit but currently render contribution-success views rather than the current-order details. Reuse the persisted records without assuming every open window updates automatically.
- **Other quest paths:** `processTakeoutCatchup` in `src/game/takeout.js` processes elapsed shift demand from covered ingredients and increments lifetime served totals, but emits no quest event; it is called in both Takeout and general progression paths. Party shared-order completion increments each contributor's lifetime served totals by its servings, but emits only `shared_order_complete`, not `serve`. The maintainer approved quest credit for qualifying Takeout serves, each shared-order contributor's qualifying servings, and actual Prep Chef purchases. Apply the quest window, recipe predicates and replay-safety rules in 1B; do not infer missing historical credit.
- **Backfill evidence:** `players.data_json` contains aggregate quest progress and assignment timestamps, and lifetime serve totals are aggregate; manual/Takeout seasonal counts are constructed in memory. The checked-in schema does not establish a per-serve/per-quest credited-action ledger. The maintainer confirms player data is accessible on PebbleHost; this session has not inspected that production database or established whether a qualifying history exists. Inability to distinguish already-credited from missing credit blocks each unprovable candidate, not permission to estimate or write.
- **Production-backup schema metadata — 2026-12-30:** the maintainer supplied table and column names only, not database rows. No dedicated per-serve or quest-credit history table is apparent. `shared_orders` records completion and servings and `shared_order_contributions` records contributors, but the listed columns do not establish seasonal recipe identity or already-applied quest credit; `idempotency` has expiry and is not established as a durable quest-credit ledger. `players` contains `created_at` and `data_json`, but the schema alone does not establish legacy migration lineage or the contents of JSON fields. This is not a full data or external-log inspection, and WAL inclusion in the backup remains unverified. Historical backfill is removed from this release; investigate reliable gift-eligibility snapshots separately.
- **Production-backup profile aggregates — 2026-12-30:** the maintainer reports 757 global profile rows, of which six have at least one guild profile row for the same user with an earlier `created_at`. This identifies potential legacy overlap, not confirmed migrations, and neither those six nor the other 751 establish individual gift eligibility or complete historical lineage. The backup reflects its capture time, not the future update-restart cutoff; verify snapshot/fallback handling and backup consistency without relying on these counts as a release eligibility list.
- **Quest compensation season boundary — 2026-12-30:** `runNoodle` supplies the effective `s.season` label as the quest season key, and the label can also reflect an event override; `computeActiveSeason` repeats season labels. A local `computeActiveSeason` check with a bare settings object, which falls back to 28-day rolling seasons, returned `spring` for both 2026-01-01 and 2026-04-23. Thus matching `seasonal_key` or instance ID alone cannot establish the current occurrence. **Correction — 2026-12-30:** that check did not represent production. Rolling days is only the code fallback when `SEASON_MODE` is absent; production resolves settings through the catalog, whose default is `fixed_dates`, and the maintainer confirms it was never overridden. Labels still repeat every year, so a label alone remains insufficient, but the occurrence is the calendar season (winter runs 1 December to the end of February) and `assigned_at` places an assignment inside or outside it. Contract 1 records the resulting rule. Quest instances contain an `assigned_at` timestamp, but its reliability with historical configuration and overrides needs assessment; it cannot by itself establish the effective occurrence. `ensureQuests` deletes active seasonal instances on a key change, and the main `quests_claim` path calls progression preparation before claiming, so capture and durable claim preservation must precede that deletion. Assess assignment timing, effective season context and legacy fallback under Contract 1; skip assignments with ambiguous occurrences. No production assignment coverage was verified.
- **Startup snapshot and profile-resolution inventory — 2026-12-30:** `openDb` applies the base schema and runtime migrations. `src/index.js` then loads content and runs `grantPendingCountingMilestoneRewards`, which can mutate player state, before starting the webhook server, Discord login and ready-time schedulers. Capture both campaigns after required schema setup but before that recovery and any other player mutation; coordinate external/older writers separately. In global mode, `getPlayer` checks caches first, then the global row; it falls back to the highest-scoring legacy row if the global row is absent, or selects a stronger legacy row when the global row is weak. Enumerate distinct users from persisted rows and reproduce the applicable canonical selection without cache or profile creation, including source identity and revision. A global row's creation timestamp is not an account-creation cutoff. Profile resolution, corrupt data, competing writers, crash recovery and both claim paths still require implementation tests; source inspection alone does not establish a safe production snapshot.
- **Profile-mode eligibility:** `src/db/index.js` defaults `NOODLE_GLOBAL_PLAYER_DATA` to enabled and maps requested guild profiles to the `__global__` row. The maintainer confirms production uses global storage and chose shared-profile eligibility across servers; Contract 2 retains the original claiming-guild rule in per-guild mode. Legacy guild rows may remain, and the global-row creation time can reflect a later copy from a legacy row. A canonical identity snapshot at the selected restart avoids depending on that timestamp, subject to reliable legacy resolution and writer coordination; do not guess or create/merge profiles to establish eligibility. Apply the same active-storage identity review to settings and other profile-scoped ledgers.
- **Staff-hotfix snapshot comparison — 2026-12-30:** historical merge commit `28d4ba9` ran its staff-refund snapshot before command/job startup and Discord login, then applied frozen level-based coin entitlements with a payout ledger, source revision checks and transaction rollback. Its startup failure prevented the bot from starting, and its own plan required a coordinated writer boundary; that does not establish zero downtime. The hotfix commit is not an ancestor of this checkout, so its helper cannot be assumed present here. The maintainer selected a restart eligibility snapshot for the update gift while retaining the News claim; this supersedes the earlier announcement-send cutoff. The snapshot can freeze existing profiles without inferring original creation dates. A separate snapshot of saved seasonal assignments cannot prove a repeating season label belongs to the current occurrence and cannot restore an assignment already removed by rotation; skip assignments with ambiguous season occurrences. (Corrected 2026-12-30: with production's fixed-date seasons the label together with an `assigned_at` inside the calendar occurrence does establish it; see Contract 1. An assignment already removed by rotation still cannot be restored.)
- **Skill guards:** `content/upgrades.json` currently has Garden `u_garden_plots`; Kitchen broth `u_kitchen_simmer`, `u_kitchen_simmer_speed`; and Fishing `u_fishing_cooldown`, `u_fishing_protein_storage`, `u_fishing_rare`. `src/commands/noodleUpgrades.js` hides Garden/Fishing categories and Kitchen broth entries based on permanent unlock, but `src/game/upgrades.js` `purchaseUpgrade` checks level, REP and funds rather than those skill unlocks. Its production callsite is the upgrade component handler; simulation also calls it. `src/game/staff.js` separately gates Garden-related `manager`, `forager`, `gardener` effects and Fishing `fisher_crew` effects through permanent unlock rules. Preserve those existing staff rules; add authoritative purchase guards for the six upgrades and stale/direct requests in 2E.
- **Courier and persistence:** staff costs use `floor(base_cost × cost_scaling^current_level)` and each staff level consumes one slot. Manual board lookup regenerates the currently eligible order stream and checks full or short IDs; acceptance checks the Takeout shift, board membership, available active-order slots, snapshots/expiry, Prep Chef and tutorial advancement. Manual serving selects highest-quality, then newest cooked bowl, consumes the matching bowl/order, applies normal rewards/progression and limits discoveries per action. Existing player and server upserts in `commitState` are separate transactions; the user lock is an expiring eight-second lease and generic cached results are skipped for component interactions. Contract 8's bounded, fenced/revision-safe, transactional action ledger remains required; no implementation or concurrency result is claimed. `src/db/schema.sql` contains player/server, locks and idempotency tables plus counting state and reward ledger, but no fixed startup-overview campaign table; `src/db/migrations.js` uses an idempotent transaction for runtime column additions. Contract 3 specifies the new dedicated campaign/channel table and unknown-send/pin reconciliation; it is not implemented.
- **Special pools and reward coverage:** checked-in Market, Forage, Fishing and Kitchen broth pools contain 51, 14, 15 and 31 IDs respectively; every ID exists in the bundle and appears in at least one current recipe, and every Market ID has a base price. The first sorted five are Market/Broth `broth_basa_light`, `broth_beef`, `broth_black_garlic`, `broth_butter`, `broth_chicken`; Forage `black_garlic`, `carrots`, `citrus_peels`, `citrus_slices`, `dew_greens`; Fishing `basa`, `catfish`, `clams`, `crab`, `eel`. These are source checks, not proof every selection is obtainable or usable for every player: forage access depends on known recipe ingredients, Fishing has its own unlock, and `petal_garnish`, `star_anise`, `night_spices` have seasonal-only forage weighting. Existing ingredients are aggregated without purchase/batch provenance; Moonlit and Brothmaker need a replay-safe attribution design before activation.
- **Attribution decision:** the maintainer chose event-eligible stock first when cooking from mixed stock. Kitchen batches already have IDs while active, but collection aggregates them by broth ID and removes the batch records; cooked bowls are also grouped by recipe/quality. Preserve the necessary batch/purchase-to-bowl provenance across these boundaries, inventory mutations and serving, without changing ordinary quantities or awarding duplicates. Event activation remains blocked until attribution is validated.
- **Reward recipe gaps:** comparing the approved listed recipes with the listed bundle items, including the planned Starfall Grove ingredients, leaves Forager `dew_greens`; Golden `noodles_hand_pulled`, `topping_roasted_pork`, `topping_grilled_chicken`, `spice_sesame_oil`; Garden `dew_greens`, `root_vegetables`; Brothmaker `broth_seabass_butter`, `broth_oyster_shio`; and Shared Table `noodles_hand_pulled`, `topping_roasted_pork`, `shrimp` uncovered. The approved Dockside temporary-Fishing replacement covers all six listed items. Some uncovered items are not rare, and a player may already have usable recipes; assess the approved coverage rule against actual eligible recipients before activation. Do not silently add or replace approved rewards or recipes.
- **Brothmaker coverage complication:** the existing recipes containing `broth_seabass_butter` and `broth_oyster_shio` are Fishing recipes with `seabass` and `oysters` ingredients. Verify their actual unlock and cooking behavior for recipients without permanent Fishing before proposing any coverage adjustment; do not silently grant restricted Fishing recipes or alter the approved rewards.
- **Garden event scoring:** `harvestGardenPlots` reports a plot whenever any items are added, including a partial pantry-limited harvest, and retains leftovers. A subsequent harvest can report the same plot again. The approved Special counts completed crop cycles, so implementation needs a stable cycle identity/completion boundary and tests for partial/manual/automatic harvest and retries; plot index or each positive partial alone is insufficient.
- **GitHub baseline — rechecked 2026-12-30:** five Dependabot alerts remain open: high `ws` 35 and `cross-spawn` 36/37; medium `semver` 38; low `minimatch` 34. Exact lockfile versions are 8.21.0, 7.0.6, 7.7.3 and 11.0.9 respectively; patched minimums sufficient for all five are 8.23.0, 7.1.1, 7.8.6 and 11.0.10. No open code- or secret-scanning alerts were returned. Dependabot PRs #264–#268 report `CLEAN`, #257–#259 `BEHIND`; each reports six successful checks, one skipped and one neutral. Recheck before any action; no PR or alert was changed.

#### Additional baseline details — 2026-12-28

- Garden/Kitchen/Fishing permanent unlock levels are 25/45/65. Verify 25/50/100/200c conversion amounts and batch-versus-unit semantics before activation.
- All ten listed counting/work/event banner URLs and three widget artwork URLs returned HTTP 200 with `image/png`. Eight event emoji keys and the Courier emoji key are present, but their Discord CDN requests returned 403; in-client existence, permissions and rendering remain unverified.
- **GitHub check details:** Node 20/22/24 builds passed; checklist checks were skipped and CodeQL was neutral. No alerts were dismissed and no PRs changed.
- **Local dependency baseline:** `npm ls ws semver cross-spawn minimatch --all` reported an invalid installed `eslint` 10.13.0 against root `^10.15.0`; installed `minimatch` was 11.0.4 while the lockfile records 11.0.9. The committed lockfile records `eslint` 10.15.0. Existing local test results are useful but not a clean-lockfile baseline. Restore dependencies as part of the planned dependency update in an appropriate local/CI environment; do not treat installed versions as the GitHub alert source of truth.
- **Widget forwarding:** external GET to the requested URL returned `404`, `Server: nginx/1.30.8`, body `not found`; that response does not prove the route reaches the bot listener. A distinguishable bot-generated probe and the desktop/mobile mock and live canary previews remain required. No proxy or production settings were changed.
- **Counting regression:** `node --test --test-concurrency=1 test/counting-rewards.test.js` reproduced **8 passed, 1 failed** at line 58. Existing runtime migration tests passed; planned migrations and production/canary validation remain untested.

### Phase 1 - Core Integrity

Exit: dependencies/alerts, quest/blessing, upgrade, approved compensation, and rescue slices pass targeted tests and callsite sweeps.

- [x] 1A dependencies/security completed and verified; remaining non-security PRs require refreshed-base review before merging.
- [x] 1B quest/blessing integrity and assignment-based compensation implemented and passing isolated tests; no historical serve credit is reconstructed. The production compensation run belongs to the designated release restart.
- [x] 1C insufficient-funds and harvest regression completed and verified.
- [x] 1D update compensation implemented and connected: restart snapshot, scheduling freeze, delivery gate and News claim pass isolated tests. Nothing activates until `NOODLE_RELEASE_RESTART_UPDATE_ID` designates the release restart and the production post is confirmed delivered. The production run belongs to the designated release restart.
- [x] 1E rescue, blessing interaction, sell recovery and command-window fixes implemented and passing isolated tests; callsite matrix recorded. Remaining edge cases are accepted for release A (1F).
- [x] Focused lint/tests and callsite sweeps recorded for each slice (Change Log and "Phase 1 review status"); the sweeps' unresolved findings are carried as open items, not as fixes.

#### 1A Dependencies/security

- Recheck PRs/diffs/checks and merge safe conflict-free updates in safe order.
- Resolve alerts using compatible patched parent releases or narrowly scoped overrides: `ws >=8.23.0` under `discord.js`, `cross-spawn >=7.1.1` under ESLint, `semver >=7.8.6` under `better-sqlite3` → `prebuild-install` → `node-abi`, and `minimatch >=11.0.10` under ESLint. PR #258 proposes `minimatch` 11.0.12 but is behind; recheck it rather than assuming it fixes the alert. Verify lockfile resolution and Node compatibility, then re-run `npm ci`, targeted tests, audit, and GitHub alert checks.
- Do not dismiss alerts unless explicitly confirmed false-positive/accepted-risk.

#### 1B Quest and blessings

- Map every quest event to its committed action producer; confirm successful manual and auto-harvest actions both advance daily harvest quests, with retries deduplicated.
- General coin quests say their coins come from serving customers, but the single-item sell path emits `earn_coins` while the multi-sell path does not. Preserve the served-customer predicate and stop non-serving sales from advancing those quests; test both sell routes and successful serving. Investigate whether double-crafted extra bowls should count for the cook quest's stated bowl target, including salvage behavior, before changing that amount.
- Bless `/noodle-social visit` atomically updates blessings, quest progress, and achievements.
- For slash visit, modal and recent-player picker, recheck the recipient's active blessing and cooldown under the existing mutation coordination. Preserve the existing no-stacking rule; a rejected attempt changes no blessing, cooldown, counter, quest, achievement or success notice, and gives a clear actionable error. A successful committed blessing advances giver quest/achievement once and persists both players. Test active, expired, cooldown, concurrent attempts and retries; do not infer from the report alone that the active-blessing check caused the observed bug.
- Count successfully committed automated Takeout serves toward applicable serve quests, including seasonal recipe predicates, only for the quest assignment window in which the simulated serve occurred. Process catch-up in chronological, replay-safe increments using durable shift/hour progress and the relevant quest/season context; avoid double credit across both catch-up callsites, restarts or retries. Do not invent historical assignment or seasonal evidence for an existing shift; block or exclude unprovable historical credit under Contract 1.
- For a successfully completed shared order, give each actual contributor the number of qualifying servings toward their applicable serve quests, in addition to the existing single `shared_order_complete` event. Use the completed recipe and current quest predicates, couple each contributor's progress to their durable reward mutation, and prevent duplicate progress on retry or partial failure; do not award noncontributors.
- Count the actual quantities successfully purchased by Prep Chef toward applicable `buy` quests in the same committed player mutation. Do not count failed, skipped or merely planned purchases; dedupe replays across board and acceptance callsites.
- Complete eligible current-season Seasonal Supper Rush instances and preserve their saved rewards for a single Quests claim under Contract 1; do not infer historical serve progress.
- Test incomplete, completed-unclaimed, claimed, missing and stale assignments; skip ambiguous season occurrences and record their aggregate reason counts, including the case where all candidates are ambiguous. Test campaign reruns, concurrent progress/claims, process crashes, profile isolation, global legacy fallback, season rotation before/after capture and claim, both quest claim paths, notice retry, and invalid evidence/reward errors. Verify full saved coin/SXP/REP amounts and normal completion and level-up bookkeeping.
- Test manual and Takeout seasonal serves, chronological catch-up across quest/season boundaries, repeated catch-up and restart; shared-order contributor/noncontributor eligibility and retries; and successful, partial, blocked and repeated Prep Chef purchases. Preserve each quest's existing NPC and recipe-tier predicates rather than fabricating missing attributes.

#### 1C Upgrade insufficient-funds

- Preserve domain validation; emit valid ephemeral Components V2 response.
- Test balance/shortfall and unchanged coins/upgrades.
- Include the auto-harvest upgrade path in the daily-quest regression check; harvested progress must match manual harvest without double-counting.

#### 1D Update compensation

- Use this release's approved gift; let the developer configure and validate each gift before scheduling. Freeze eligible profiles on the designated release restart and rewards at scheduling; enable claims only after both that snapshot and successful production update send are confirmed.
- Claim ledger `(update_id, user_id)` enforces one global claim; one transaction applies to claiming profile.
- Add `content/update-gifts.json`, validate and display the selected update's gift in the dev preview, snapshot at schedule time, and document developer configuration alongside existing game-update instructions.
- Test pre/post-restart profile creation, legacy-only profiles, both announcement/snapshot orderings, repeated restarts, concurrent writers, incomplete capture, update-ID mismatch, unknown delivery, duplicate claims and retry/reconciliation without silently changing the cutoff or issuing duplicate rewards.

#### 1E Rescue, blessing interaction, sell recovery, and command windows

- Audit immediate recovery paths and depleted-board cases.
- Defer when no usable recovery path exists; recheck next board reset.
- Implement state-aware rescue controls, sequential blessing window stability, and empty/post-sale sell routes. Reuse 1B's blessing progression work; verify routing and stale/recovery cases in this slice.
- Audit all command entry points and shared response helpers for error paths that delete, blank, or strand an existing player container, including slash, button/select and modal interactions and public/ephemeral deferrals. Record a callsite matrix distinguishing intentional temporary-response cleanup from deletion of a player's usable window; fix each affected path without changing successful flow or visibility. Start with `src/index.js` `sendInteractionErrorWithFallback`, `noodle.js` `componentCommit`/slash and modal commit paths, `noodleSocial.js` `errorReply`/`componentCommit`, blessing source-message handling, and their shared callers.
- For expected and unexpected failures, acknowledge within Discord's interaction constraints, provide an appropriate visible or private error, and retain the original interactive player window where possible. If a response was already deferred publicly, do not attempt to convert it to ephemeral; preserve or edit it safely and use a private follow-up for private details. If the original is inaccessible or expired, expose a working, owner-restricted reopen/recovery route where Discord permits and log the failure; never report success, silently delete the only window, or expose private error details.
- Test active-blessing and cooldown errors followed by blessing a different recipient from the same usable window, slash/modal/picker success and error paths, sequential interactions, invalid/self targets, lock/database failures, stale or inaccessible source messages, unknown interaction/webhook errors, initial vs deferred responses and public vs ephemeral visibility. Add focused regressions for every shared error helper changed, including non-blessing callers and existing intentional temporary-message cleanup.

Exit: focused lint/tests pass; callsite sweep complete.

#### Phase 1 review status — 2026-12-30

Update — 2026-12-31: 1F closed the garden, coordination and error-text items below; see 1F. The rest of this section is the state on 2026-12-30.

Every result below comes from an isolated copy, never the workspace database.

**Release operating procedure (1B/1D).** Nothing runs by default. For the release deployment, after a backup, set `NOODLE_RELEASE_RESTART_UPDATE_ID=v0-7-1` and restart. That start, before any other player write and before Discord login, freezes update-gift eligibility and captures and completes the Seasonal Supper Rush compensation, then logs one aggregate `[startup] Release restart:` line. Keep the variable set until that line shows compensation `status: complete`, then unset it. `blocked_by_live_writer` means an older process still held a profile lock: restart again. `blocked_invalid_profiles` means a saved profile would fail the gift snapshot; gift claims stay closed until it is repaired, and running the snapshot check against a backup copy first is recommended. Gift claims additionally require the confirmed production delivery of the `v0-7-1` post. That post announces Specials, Courier, counting and settings work from later phases, so do not schedule it before those ship. The `content/news.json` entry was added on 2027-01-01 with #280.

**`deleteReply` callsite matrix (1E).** No remaining callsite deletes a usable player window.

| Callsite | Deletes | Classification |
|---|---|---|
| `src/infra/interactionErrorResponse.js:20` (`resolvePublicDeferredPlaceholder`; callers `slashInteractionResponse.js` and `noodleSocial.js` `errorReply`) | A public deferred slash placeholder before a private follow-up | Temporary cleanup. Skipped once the interaction's original was rendered; every raw `@original` edit now marks it resolved. |
| `src/commands/noodleSocial.js:1661` (`componentCommit`) | The interaction's own ephemeral deferral after the target message edit succeeded | Temporary cleanup. |
| `src/commands/noodleSocial.js:2552` (party modal) | The modal's own ephemeral deferral | Temporary cleanup. |
| `src/commands/noodle.js:5052` (`componentCommit`) and `:7598` (`commit`) | The modal's own ephemeral reply after the source edit succeeded | Temporary cleanup; on a failed or missing source the reply is kept and shows the result. |
| `src/game/counting.js`, `src/jobs/weeklyGiveaways.js`, `src/jobs/workPings.js` | Bot messages, not interaction windows | Out of scope. |

**Profile writer inventory (1B/1D).** Coordinated means the shared `lock:user:{id}` lease, a lease recheck inside an immediate transaction, a fresh read and cache invalidation.

- Coordinated in this phase: quest claims, staff, upgrades, social tips/blessings/shared orders, vote and webhook purchases, counting and giveaway rewards, daily reminders, administrative repair/deletion, compost, achievement claims, gift claims, component profile preparation, and (latest) shop name, tagline, specialization and badge selection.
- Partially coordinated — lock held, but no in-transaction lease recheck, so a handler that outlives its eight-second lease can still overwrite a newer profile: the `commitState` slash subcommands without their own transaction, `pantry`, `daily_menu`, the multi-item sell buttons, and several `/noodle-dev admin` subcommands. The compensation run is not exposed (it runs before login and defers locked profiles); a gift claim is exposed only to such an overrun.
- Uncoordinated: the `ensurePlayer` create-if-missing insert. It has no `await` between read and insert and only creates a missing profile.

**Open items.**

- Garden: a plot harvested partly and then fully across two interactions credits two `garden_harvest` plots (`src/game/garden.js`; `test/garden-quest-progress.test.js` encodes it). Needs a maintainer decision; unchanged.
- Rescue: the approved active-rescue text is delivered through the existing "Rescue Mode" card rather than the main container body, and repeats on each non-silent command while deadlocked. There is no approved `{available_action_prompt}` wording for players who already know `simple_broth`, are in rescue cooldown, or receive fail-streak relief. The deferred notice is at most once per board day because its marker is saved before sending. An ephemeral rejection that carries notice cards renders a "Status unavailable." container.
- Responses: `noodleSocial.js` `componentCommit` has two direct follow-ups; twelve `noodleSocial.js` replies pass a caught error's message to the player; shared-order cancel/completion with malformed contribution rows is not hardened.
- Quests: `getQuestClaimCandidates` throws on an invalid compensation marker (deliberate and tested); rejected cook steps still persist housekeeping.
- Coordination: the partially coordinated writers above.
- Local safety copies of the pre-refresh work (`stash@{0}` and `/workspaces/.noodle-wip-backups/`) can be dropped once this state is committed.

#### 1F Close-out — added 2026-12-31

- [x] Commit Phase 1 on its own feature branch and open the PR (decision 1): #270. Drop the local safety copies only after it is merged.
- [x] Every subcommand of the shared action handler now runs in the transaction that rechecks the lease; `collections`, `decor`, `decor_sets_spec`, `specialize` and `fishing_menu` used to skip it. `pantry`, the multi-item sell buttons, `reset_tutorial`, `admin_stat`, `admin_spec`, `admin_recipe`, `admin_season_event` and `giveaway_winner` now use `mutatePlayerWithLock`. `daily_menu` moves in 2I.
- [x] The twelve `noodleSocial.js` replies show a caught error's message only for known party rules, and the standard text otherwise.
- [x] Decisions 6 (partial harvests) and 8 (rescue and Simple Broth) applied.
- [x] Review findings on #270 fixed (see the Change Log).
- [x] Accepted for release A, as low-frequency edge cases: the remaining response and rescue-placement items under "Open items".

Exit: `npm run review:all` passes on the committed branch.

### Phase 2 - Secondary Modules

Exit: each active 2A–2H slice passes targeted tests, routing/fallback smoke checks, and rendered-copy review; 2F is consolidated into 1E, and 2E cannot start until its activation table is approved.

- [x] 2A settings and shared row policy completed and verified. Wording approved. Live, and confirmed by the maintainer on 2027-01-01.
- [x] 2B official counts and widget completed and verified. Live on 2027-01-01: the public address returns current counts and the widget works on the website.
- [x] 2C menus and order controls completed and verified. Labels approved. Live, and confirmed by the maintainer on 2027-01-01.
- [x] 2D giveaways completed and verified.
- [~] 2E Specials completed and verified under its activation gates. Moonlit and Forager's Moon are deployed. The other six are built and approved; open: deployment, and a live check of each event at its start.
- [x] 2G runtime health and counting completed and verified.
- [x] 2H Courier completed and verified. Labels approved. Live, and confirmed by the maintainer on 2027-01-01.
- [x] 2I Clear Menu completed and verified.
- [x] 2J native social containers completed and verified.
- [x] Focused tests, routing/fallback checks and rendered-copy review recorded for each active slice (see the Change Log); 2F is covered by 1E. The 2E-2 copy was approved on 2027-01-01.

#### 2A Player Settings

- Add Customize entry and existing slash fallback.
- Persist defaults for navigation, daily reminders, separate 24/7 vote-expiry reminders, and the party setting using the §4 settings table; preserve existing daily opt-outs.
- Before a House-expiry DM, recheck all House access and suppress the occurrence if access remains, as specified in §4; cover paid-access and suppression cases in focused tests.
- Preserve leader-only party policy and required controls.
- Reuse the maintainer's completed menu audit and verify actual row labels/custom IDs, including Courier's level-gated state, when each menu is implemented.
- Implement Hide additional buttons as one filter applied where payloads are sent, not in each builder. It removes only buttons whose custom ID is on an allowlist of optional navigation (`noodle:nav:*` and `noodle-social:nav:*` entries classified Additional in §4), honours per-menu exceptions, drops rows left empty, and never removes the last way out of a menu. Unknown IDs are always kept.
- `noodle.js`, `noodleSocial.js`, `noodleStaff.js`, `noodleUpgrades.js`, `noodleQuests.js` and `noodleDecor.js` normalize payloads separately; call the same filter from each.
- Do the §4 emoji audit in the same sweep.
- Verify full and essential-only payloads on Components V2. Complete decision 3's safety check before removing any V1 code.
- Implemented 2027-01-01 on `feature/release-d`:
  - A button is additional only when its custom ID is on the list in `src/ui/menuPreference.js` and it carries the name of the menu it opens. The same link labelled Back, Cancel or Counter stays. Menus without a slash command stay too: News, About, Customize, Collections, Badges, Store. So do the tutorial and recovery mode.
  - The filter runs in `commit`/`componentCommit` of `noodle.js` and in the payload normalizer of `noodleSocial.js`. The staff, upgrades and quest commands have no additional buttons; their only navigation is Back.
  - A player sees the party setting only while leading a party. Members with permission can start an order and cancel the one they started; refreshing and completing it stay with the leader.
  - The House reminder runs every five minutes, handles each expiry once, ignores expiries older than six hours and uses the same inactivity limit as the daily reminder.
  - V1 code is not removed, so decision 3's safety check is not needed yet.
  - Icons: `Claim Gift` (daily_reward), `Serve Ready` (serve), the tutorial's next step (next) and `Settings` (customize) were not in the §4 table. Documented no-icon buttons: support and vote links, Open Channel, Buy Needed, the three quest tabs and the shared-order quantities.
  - Wording, approved 2027-01-01:
    - [x] Button `Settings`, title `Player Settings`, buttons `Turn On` and `Turn Off`, states `On` and `Off`
    - [x] Hide additional buttons: `Hides shortcuts to other menus. Buttons a menu needs always stay.`
    - [x] Daily reminders: `Sends you a DM when your daily reward is ready.`
    - [x] 24/7 House reminder: `Sends you a DM when your 24/7 House time from voting ends.`
    - [x] Party shared orders, first version (replaced by the next line): `Lets members of {party_name} start shared orders.`
    - [x] Party shared orders, new version (approved 2027-01-01): `Lets members of {party_name} start shared orders and cancel the ones they started.`
    - [x] Cancel refused (approved 2027-01-01): `Only the party leader or the member who started this order can cancel it.`
    - [x] Customize page: `Choose your reminders and menu buttons in Settings.` Help page: `Settings button — Choose your reminders and menu buttons.`
    - [x] Old button: `That setting isn’t available anymore. Open Player Settings again.`

#### 2B Official counts/widget

- Refresh official member count from Discord REST on reconciliation/lifecycle events.
- Cached public JSON route: server, shop, member counts, timestamp only.
- Paste-ready WordPress snippet; CORS origin allowlist is browser policy, not auth.
- Read `approximateMemberCount`, falling back to `memberCount`, in `updateOfficialStatsChannels`. This also corrects the existing member-count channel.
- Build the cached snapshot in that function, which already derives all three counts, and serve it from the existing `NOODLE_WEBHOOK_PORT` listener. No second port, proxy or probe deploy is planned.
- After deployment, request the live URL from outside and confirm that the existing Discord, Stripe and vote paths still respond. If the route is blocked, ask PebbleHost whether the proxy forwards additional paths.
- Document final public URL/base, route, proxy behavior, CORS origin, cache/staleness, timestamp shape, and disable/rollback in environment/docs.
- Widget format and website preview gate:
  - During widget development, provide a pasteable WordPress Custom HTML/Block preview and a local/static mock page that renders the same markup and data shape; the maintainer must be able to inspect the final format before production deployment.
  - Proposed desktop layout: a compact horizontal/three-column card with Noodle Story branding, three labeled metrics, and a snapshot timestamp/footer.
  - Proposed mobile layout: the same card stacked vertically or 3 compact cells with wrapping, no horizontal overflow, and readable labels.
  - Include loading, success, stale/unavailable, and fetch-error states in the preview; do not silently show zeros or fabricate values.
  - Success format draft:

    ```text
    [Noodle Story live stats]
    <img src="[WIDGET_ARTWORK_URL=https://noodlestory.lol/wp-content/uploads/2026/12/widget_noodleservers.png]" alt="[noodle bowl]" /> 123 Noodle Servers
    <img src="[WIDGET_ARTWORK_URL=https://noodlestory.lol/wp-content/uploads/2026/12/widget_noodleshops.png]" alt="[service bell]" /> 456 Noodle Shops
    <img src="[WIDGET_ARTWORK_URL=https://noodlestory.lol/wp-content/uploads/2026/12/widget_noodlemembers.png]" alt="[noodle heart]" /> 789 Official Server Members
   
    Updated: [timestamp]
    ```

  - Stale/unavailable draft: `Stats temporarily unavailable. Last updated: [timestamp]` only when a valid prior snapshot exists; otherwise `Stats temporarily unavailable.`
  - Keep data text in DOM text nodes (no `innerHTML` for API values); style and markup must not rely on bot/admin secrets.
  - The widget's font family, size, weight, colors, spacing, border/radius, and responsive layout can be configured in the pasteable WordPress snippet/CSS, subject to the website theme and WordPress/CSS restrictions. Avoid `innerHTML` for API values and avoid injecting unvetted user-provided CSS if the snippet is editable.
  - Website artwork:
    - Upload the approved artwork to the WordPress Media Library or approved CDN.
    - Copy the direct HTTPS image URL and add it to the widget configuration placeholder exactly as:

      ```text
      [WIDGET_ARTWORK_URL=https://.../uploaded-artwork.png]
      ```

    - The URL should be the direct image/file URL, not the WordPress attachment/admin page URL. Prefer PNG/WebP/SVG; verify the file is public, HTTPS, and served with an allowed image MIME type.
    - For a normal `<img>`/CSS `background-image` replacement, the placeholder-to-code format is:

      ```html
      <img src="[WIDGET_ARTWORK_URL=https://.../uploaded-artwork.png]" alt="[approved artwork description]" />
      ```

      Replace the whole placeholder, including brackets, with the direct URL only. Example:

      ```html
      <img src="https://noodlestory.lol/wp-content/uploads/YYYY/MM/widget-artwork.png" alt="Noodle Story live stats" />
      ```

    - Record the final URL in the widget configuration/review packet before production; do not paste attachment edit-page/admin URLs or use HTTP URLs.
  - Provide two preview artifacts before release: (1) mock/static preview with representative values and (2) live canary preview against the public JSON route.
  - Approval gate: no production WordPress embed is finalized until the maintainer reviews the desktop/mobile mock and live canary, including loading/error states and timestamp wording.
  - **Widget text/format approval**
    - [x] Approved — widget title, labels, values layout, timestamp wording, loading/error/stale states, desktop/mobile format, font/color/style proposal

#### 2C Menus

- Reuse active-order missing-ingredient calculation in forage/fishing.
- Add broth ingredient requirements; derive from existing kitchen/recipe data.
- In the Shared Order current-order details, show each contributed ingredient with each contributor's identity and cumulative quantity, alongside existing ingredient progress and order status. Include every contributed Fishing ingredient for all party viewers, including players without Fishing; this is display-only and must not change recipe, inventory, contribution, skill, reward, or access rules. Preserve historical contributions from members who have since left rather than attributing them to someone else.
- Reuse `getSharedOrderContributions` and the existing per-order/user/ingredient aggregate; no new contribution ledger or migration is needed for existing records. Share the rendering logic between the current-order and leader-refresh paths in `src/commands/noodleSocial.js`, keeping the existing membership/authorization and player-container visibility. Use safe contributor display names or existing identity formatting without generating unwanted pings, and keep an identifiable fallback if a name cannot be resolved.
- Re-read committed contributions when opening or refreshing current-order details. Integrate with modal and quantity contribution flows without replacing their existing success/recovery behavior; the details must show the latest committed values when reopened or refreshed, not promise automatic updates to other open Discord messages. Handle empty contributions and Discord payload/field limits without silently dropping contributors, ingredients, progress or controls; add pagination only if needed and retain essential controls.
- Test no contributions, multiple contributors for one ingredient, one contributor across ingredients, repeated additions and updated quantities, former contributors, current-order/refresh parity, both contribution routes, unchanged unauthorized access and mutation rules, Fishing-locked viewers seeing contributed Fishing items, and large rendered payloads/controls. Validate exact contributor identity and quantity against persisted records and confirm no gameplay state changes from viewing.
- Audit all picker menus and alphabetize options by displayed name; include the Kitchen broth picker and add regression coverage for its ordering. `buildTakeoutMenuPickerRows` already sorts, so reuse its comparison.
- Use one order-acceptance picker. `/noodle accept` without an order and older messages still open `buildAcceptPickerPayload`; send them to `buildAcceptPickerScenePayload` and remove the older builder once it has no callers. Sort that picker by recipe name, then short ID, across all pages.
- Add page-scoped Select All to it: select actionable orders on the current page, up to the player's free accept slots, then accept them together with the existing validation. A page shows seven orders and the default limit is five, so Select All often cannot take the whole page.
- In normal cooking flow, make Serve green/success whenever an accepted order has a cooked bowl ready to serve; otherwise retain the existing not-ready style.

Implementation notes (2027-01-01):

- **Accept picker:** the older picker and its draft cache are removed. Its buttons and drop-down on messages that are still open lead to the new picker.
- **Select All** adds the current page to the selection, up to the free slots; the player then presses Accept Selected.
- **Forage and Fishing** reuse the market's Shopping List calculation and wording and list only what that menu can supply. The list also follows a successful forage or catch. It is left out when something else is still missing but not here, and during the tutorial.
- **Broths** are pages in Recipes between the recipes and the clues. They cover the broths used by the player's recipes, with quantities from the Kitchen recipes.
- **Ordering:** one comparison in `src/util/compareNames.js`. Changed: Kitchen, specializations, staff, upgrades, recent players, shared-order recipes and ingredients, cancel and serve drop-downs, and the accept and cancel lists. Serving sizes stay in numeric order. The serve list keeps ready orders first, because a long list is cut off at the component limit, and is alphabetical within that.
- **Shared-order recipes** now have pages. The list was cut at 25 recipes, and 40 exist.
- **Shared-order contributors** appear under each ingredient as mentions. The card is only ever sent as an edit, which does not ping. At most eight are listed per ingredient, followed by the number and total of the rest. Contributions of Fishing ingredients are shown to everyone; the rules for completing an order are unchanged.
- **Serve** ignores expired orders. On the cook result it turns green as soon as one order can be served, no longer only when all can.
- New labels, approved 2027-01-01: `Select All`, `Broths`, `**Broths ({count})**`, and `…and **{count}** more (**{quantity}**)` for contributors.

#### 2D Giveaways

- Start the VALOR winner thread from the giveaway message and save delivery state only for the confirmation message (Contract 5).
- Ensure `/noodle-dev admin giveaway_valor_fulfilled` defers and responds ephemerally in every outcome; test admin and configured-fulfiller authorization, success, failure and uncertain delivery, independently of the visible winner thread.
- Change the prize steps to the approved 1,000 coins and 5 VALOR; test economy payout.
- Sunday 18:00 UTC reminder using existing role/idempotency.

#### 2E Noodle Story Specials

- **2E-1:** the event framework, ingredient provenance (Contract 6) and Moonlit Night Market, live before 2027-01-02 08:00 UTC. Include only what Moonlit needs: schedule, scoring, global ranking, personal rewards, claims, the event page and item indicators.
  - [x] Implemented 2026-12-31 and deployed. Open: a live check after the start on 2027-01-02 08:00 UTC.
  - Content is in `content/specials.json`; schedule and provenance in `src/game/specials.js`; scores, results and claims in `src/game/specialsLedger.js`; pages and cards in `src/ui/specialsView.js`.
  - Producers: `/noodle serve` already had a ledger row. Take Out Counter serving had none, so it now writes one per interaction. Unattended Takeout income and shared orders do not serve cooked bowls and do not score.
  - Mixed batches: the batch keeps its share of event portions, rounded down, and the best-quality bowls carry it. An ingredient kept by a save roll still counts for the bowl it was used in.
  - Bundles: 6 of the 12 rare Market items can be covered by recipes that work all year without Fishing. Three are used only by out-of-season recipes and three only by Fishing recipes. Small is Glowing Miso Broth and Hand-Pulled Noodles; standard is Black Garlic Broth, Fire Broth, Floral Broth and Brisket, so a player who earns both receives six different items.
  - First place receives the event badge. All eight Special badges are in `content/badges.json`, named `{event name} Emblem` like the seasonal ones, and content validation rejects a Special without its badge. A repeat winner receives a recipe clue, or 500 coins when no clue is available.
  - Every player starts with Classic Soy Ramen, which always uses a featured item, so everyone can score. A profile without any learned recipe already receives it. The event page lists the player's scoring recipes and event stock, and has a Buy button. Its claim button appears only after an event, while there is a reward to claim, and the open page is refreshed when the player claims. A bowl with several featured ingredients counts once.
  - Results are frozen and result cards are queued the next time any player uses the bot after the event ends, so no new scheduled job is needed.
  - The seasonal event's details moved from `/noodle event` to `/noodle season`.
  - Wording approved by the maintainer 2026-12-31:
    - [x] Scoring rule: `One point for each bowl you serve that uses an eligible ingredient bought during the event.`
    - [x] Event page: `Your score: {score}/{next_milestone}` and `Your rank: {rank}`; leaderboard empty state `No entries yet.` (existing wording)
    - [x] Thirty-point card: the approved text without its last two sentences, because there is no next milestone
    - [x] Result card, extra line: ``Open `/noodle event` to claim any you haven't collected.``
    - [x] Claimed: `Your **{event_name} bundle** has been claimed!` followed by the reward list, as a notice card on the refreshed Events page; recipe and clue cards follow on the next menu (changed by the maintainer 2027-01-01)
    - [x] Already claimed: `This event reward has already been claimed.`
    - [x] Nothing to claim: `You don't have an event reward to claim right now.`
    - [x] Claim error: `We couldn't claim this event reward right now. Please try again later.`
  - Wording added after that approval, approved with the event page mockup 2026-12-31:
    - [x] Scoring recipes: `Your recipes that score: {recipes} and {count} more`
    - [x] Event stock: `Ready to use: {items}, cooked event bowls × {count}`
    - [x] No event stock: `You don't have any event ingredients yet. Buy one from the market, cook with it, then serve the bowl to score.`
    - [x] Badge names: `{event name} Emblem`
- **2E-2:** the other Specials by their approved dates: Forager's Moon January 9, Community Cook-Off January 16, Golden Ladle Rush January 23, Garden Bloom Festival January 30, Brothmaker's Weekend February 6 (no batch IDs needed, see §5), Shared Table Relay February 13, Dockside Derby February 20. If one is not ready, keep that occurrence disabled; do not substitute another event.
  - [x] **Forager's Moon** implemented and deployed 2027-01-01 (#275). Open: a live check after the start on 2027-01-09 08:00 UTC.
    - One point for each `/noodle forage` that brings an eligible ingredient into the pantry, saved with the forage's ledger row. A full pantry, the cooldown and repeated clicks earn nothing.
    - Players can only forage ingredients that their recipes use. The approved rotation for January 9 (`black_garlic`, `carrots`, `citrus_peels`, `citrus_slices`, `dew_greens`) has none that a new player can forage, and the one for March 6 includes `night_spices`, which only an out-of-season recipe uses. Content validation now rejects both.
    - `starfall_grove_noodles` has `event_reward_only` in `content/bundle.v1.json`. Discovery, clues, scrolls, collections and the developer unlock leave it out. It is granted when Star Anise is delivered, also to players who already know another Star Anise recipe.
    - [x] Approved 2027-01-01, eligible ingredients. January 9: Scallions (instead of Citrus Peels), Carrots, Citrus Slices, Dew Greens, Black Garlic. March 6: Scallions (instead of Night Spices), Forest Mushrooms, Petal Garnish, Ember Peppers, Night Herbs.
    - [x] Bundles, ten of each. Maintainer decision 2027-01-01: only ranks 2–5 receive Star Anise and Starfall Grove Noodles. Participation and ranks 6–10: Night Herbs and Ember Peppers. Ranks 2–5: Star Anise, Black Garlic, Dew Greens and Petal Garnish. First place receives this bundle too, with the badge or a recipe clue.
    - [x] Approved 2027-01-01: Braised Tofu Miso as the recipe for Dew Greens.
    - [x] Approved wording 2027-01-01: `One point each time you forage and find an eligible ingredient.`; `You can forage: {items}`; `Learn recipes that use the other eligible ingredients to forage them too.`
  - [~] **The other six** built 2027-01-01 on `feature/release-e`. Wording and values approved 2027-01-01. Open: deployment, and a live check at each start.
    - **How points are earned.** Every source scores inside the transaction of the action that earned it, so a repeated click cannot score twice.
      - Community Cook-Off: each bowl served, through `/serve`, Courier or the Take Out Counter.
      - Golden Ladle Rush: each timed order served in time (changed by the maintainer 2027-01-01; before, every accepted order). Expired orders cannot be served and do not score. During this event timed orders carry the event marker on the order board, also before they are accepted, and half of the orders are timed instead of one in five.
      - Garden Bloom Festival: each plot with an eligible crop, on the harvest that empties it, also when harvested automatically.
      - Brothmaker's Weekend: each bowl cooked with an eligible broth whose batch was started during the event. A batch makes one broth, so this is the approved one point per batch. Bonus bowls do not score.
      - Shared Table Relay: everyone who contributed, when the leader completes an order with at least two contributors.
      - Dockside Derby: each fishing trip that brings in an eligible catch.
    - **Community goal.** Only bowls served during the Cook-Off count toward the goal; the score starts at 0 when it opens. Earlier bowls only decide how high the goal is: active players are those who served five bowls in that server in the 14 full UTC days before the event, and the target is fixed with the first point. Bowls per day are recorded in `serve_activity` from this deployment on and kept for 30 days. A player who helped in several servers receives one community reward per event.
    - **Temporary access.** It follows the event clock and is never saved as an unlock. Upgrades, staff, fish recipes and rewards check the permanent unlock. There is no temporary access during the tutorial. At the end, what the player gathered and still has is converted once to coins and shown in the normal reward line. Maintainer decision 2027-01-01: garden harvests do not spoil at the end of the event, however late the player returns. Maintainer decision 2027-01-02: leftover garden supplies are paid as well. A seed is worth 5c (common), 10c (uncommon) or 20c (rare), a compost bag 5c, and a crop that is still growing counts as its seed and its bag. The trial garden or kitchen is emptied. A player who reaches the normal unlock during the event keeps everything.
    - **Calendar.** All 16 dates are now in `instances`; `announced` is empty.
    - **Changed from §5, because the original choice could not work:**
      - Garden, January 30: Scallions instead of Citrus Peels. March 27: Scallions instead of Night Spices. Same reasons as for Forager's Moon.
      - Brothmaker's, February 6: Soy Broth instead of Basa Light Broth, which needs fish. April 3: Soy Broth, Chili, Citrus Infused, Floral and Fire, because Chilled Citrus and Creamy Hearth have no year-round recipe.
      - Dockside: `seabass_butter_bowl` instead of `oyster_shio_ramen`, which uses none of the rewarded fish. Brothmaker's: `ember_spice_ramen` is left out for the same reason.
    - **Wording, approved 2027-01-01:**
      - [x] Cook-Off: `One point for each bowl you serve from your shop.`; `Bowls served to accepted orders, by Noodle Courier or at the Take Out Counter`; `Your server's goal: {score}/{target}`
      - [x] Golden Ladle: `One point for each timed order you serve before it expires.`; `Timed orders from your order board, including those Noodle Courier serves` ("timed" added 2027-01-01 with the rule)
      - [x] Garden Bloom: `One point for each plot you finish harvesting that grew an eligible ingredient.`; `Find seeds while you forage, then plant each one with a compost bag.`
      - [x] Brothmaker's: `One point for each bowl you serve with an eligible broth you simmered during the event.`; `You don't have any event broths yet. Simmer one in the kitchen, cook with it, then serve the bowl to score.`
      - [x] Shared Table: `One point for each shared order you add ingredients to that your party completes.`; `Completed shared orders with at least two contributors`
      - [x] Dockside: `One point each time you fish and catch something eligible.`
      - [x] Upgrade refused during temporary access: `Unlocks at shop level {level}.`
    - **Values, approved 2027-01-01:**
      - [x] The eligible items changed above.
      - [x] Small bundles (five actions, and ranks 6–10), ten of each: Cook-Off Chicken Broth, Sesame Oil; Golden Ladle Grilled Chicken, Sesame Oil; Garden Dew Greens, Root Vegetables; Brothmaker's Hand-Pulled Noodles, Brisket; Shared Table Hand-Pulled Noodles, Roasted Pork; Dockside Salmon, Crab. Ranks 1–5 receive the other four items of the approved six.
      - [x] Extra recipes so that every rewarded item can be used: `braised_tofu_miso`, `hearty_noodle_stew`, `moonlit_miso`, `charred_pork_noodles`, `grilled_chicken_ramen`, `ginger_soft_noodles`, `shrimp_miso_udon`.
      - [x] Garden starter kit for players without the Garden: five Scallion seeds and five compost bags. Without it they would need about 35 forages before they could plant five plots.
      - [x] Shared Table without Fishing: Grilled Chicken and Sesame Oil instead of Clams and Shrimp.
      - [x] Conversion units: one Garden batch is five items, rounded up; Kitchen and Fishing count each broth or catch.
- Award points from the same committed producers that 1B uses for quest credit, inside the same transaction and ledger row. A replayed action then cannot score twice, and no separate per-point dedupe store is needed. Confirm each producer has a ledger row before relying on it.
- Rank globally (decision 5). Draft the missing recipes for approval (decision 7) before each affected Special.
- Preserve seasonal IDs/effects/recipes; resolve Specials separately.
- Stable instance IDs for schedule/score/claim dedupe.
- Add event page scoring/eligible content, leaderboard/claims, schedule, banners, and item indicators.
- Attribute mixed eligible/ineligible stock using the event-eligible-first cooking rule in §5; verify purchase/batch-to-bowl-to-serve provenance and all stock mutation/retry paths before activation.
- Integrate temporary skill access and one-time end conversion; keep related upgrades locked until the normal permanent unlock and enforce on stale/direct purchases. Prevent trial Fishing from unlocking Fishing recipes; use the approved non-Fishing Dockside reward bundle for players without permanent Fishing.
- Apply the approved dense leaderboard tie policy and forage-only description; verify tie-boundary behavior before activation.
- Integrate rare bundle → recipes usable outside the event, including the Starfall Grove event-exclusive acquisition rule.

#### 2F Rescue/bless/sell — consolidated into 1E

- Complete and verify these routes in 1E rather than editing them a second time here.

#### 2G Runtime health/counting

- Report process uptime, memory, SQLite responsiveness, and gateway/readiness as point-in-time snapshot.
- Fix the two causes of false job failures found in the saved telemetry (2026-10-30 to 2026-12-16):
  - `botlist_stats_heartbeat` recorded 929 failures and 186 successes. It returns `false` when counts are unchanged or a provider is cooling down, which telemetry records as a failure. Return `"skipped"` for those cases and `false` only when a request fails. `updateOfficialStatsChannels` has the same pattern.
  - `daily_reward_reminders` recorded a failure on all 47 runs because one undeliverable DM fails the whole job. All 2,567 DM failures were codes `50278` (no shared server) or `50007` (DMs closed), from about 120 players retried every day. Record the player as undeliverable, skip them until they next play, and fail the job only for other errors.
- Trace the remaining causes and fix only reproduced defects: 10 `INVALID_TYPE` component errors (shared-order quantity, staff level-up and staff refresh; the staff ones follow about five seconds of waiting), three `giveaway_preview` failures that began with a Discord 500, and one `work_ping` failure.
- Confirm that this is already done, since the full suite passes: fix the confirmed counting-copy baseline mismatch in `test/counting-rewards.test.js`: preserve the maintainer's current `buildCountingRewardNotice` wording (`noodle count milestone` and `Keep counting!`), update the stale expected string in the existing assertion, and retain its durable notice and exactly-once reward checks. Run `node --test --test-concurrency=1 test/counting-rewards.test.js` and record the result; do not revert the existing user-edited source wording.
- Counting startup overview: initiate on the next startup only, using a fixed one-time campaign/channel marker independent of later deployments, with permission/outcome handling, pin/send dedupe, and rollback. Reconcile failed/unknown initial delivery per Contract 3; never blindly retry or mark unknown outcomes complete. Missing permissions produce diagnostics and do not block unrelated counting readiness.
- Verify destination changes cannot rearm the completed production campaign and that private-canary state cannot consume its production occurrence.

#### 2H Noodle Courier

- Add Noodle Courier as Rare staff using the approved cost/effect table.
- Level 1 unlocks the `Courier` button in the Takeout location; render it immediately to the right of Takeout whenever Takeout is visible. Keep Courier accessible as a required action in essential-only mode and use green/success style whenever a cooked bowl matches an order currently available on the menu.
- Use the exact approved staff display name and description from the copy packet.
- On use, inspect cooked bowls and eligible accepted/current-board orders; process up to 50 times the Courier's level in eligible matches using normal acceptance/capacity and manual-serve validation, completion, consumption, reward, progression, and response behavior as specified in Contract 8. Repeated uses can process remaining matches.
- Show aggregate rewards and all normal discovery, recipe/item unlock and level-up notices within Discord payload limits, but no per-order list or remaining-match text.
- Ensure each bowl/order pair is processed at most once; leave unmatched bowls untouched. Run the action as one transaction under Contract 8, so a failure changes nothing.
- The 500-order top level is reachable but needs a heavily upgraded shop: bowl storage tops out at 710 and the board at 500 orders.
- Test hiring, capacity/cost scaling, level-1 unlock and placement, multiple matches, unmatched bowls, stale orders, retries, and parity with manual rewards/quest progress.
- Implementation notes (2027-01-01):
  - Courier is a second caller of the `serve` branch in `noodle.js`; `/accept` and Courier share `acceptBoardOrder`. Ordering, limits and copy are in `src/game/courier.js`.
  - Training Manuals do not raise the batch size.
  - Measured with real upgrades: 500 orders in 113–157 ms, so the action stays one transaction.
  - New labels, approved 2027-01-01: staff picker `+50 orders per trip`, staff overview `serves up to {n} orders per trip`.

#### 2I Clear the daily order board menu — added 2026-12-31

- Add a `Clear Menu` button to the Daily Order Board Menu, shown only when a saved menu or draft exists.
- Clearing empties the saved menu and the draft. `getPlayerRecipePool` already treats an empty menu as "use every discovered recipe", so only the board seed needs restoring: if `orders_day` is today, set it back to the day's normal seed. Revised 2027-01-01: remove the menu part from the saved seed instead of rebuilding it. Profiles are shared between servers, and rebuilding it would give a different board in each one.
- Keep accepted orders and already used board positions, exactly as saving a menu does.
- Approved limit: clearing is always allowed and neither uses nor resets the once-a-day change. A player can then see at most two boards a day, the normal one and one menu, so clearing cannot be used to reroll orders. After using today's change they can clear, but cannot set a new menu until the reset.
- During rescue the board stays on the rescue recipes; the cleared menu applies after recovery.
- Add `clearDailyOrderMenu` to `src/game/dailyMenu.js`, the button to `src/ui/dailyMenuV2.js` and `noodle:pick:daily_menu_clear:<ownerId>` beside the existing daily-menu actions, with the same owner check.
- Save both clearing and the existing save through `mutatePlayerWithLock`, and send the Discord response after the lock is released. The current handler waits on Discord while holding the lock.
- Test: clear with and without today's change used, clear then save, clear twice, unchanged accepted and used orders, seed restored only for today, a draft without a saved menu, rescue recipes, wrong owner, button visibility, and a menu saved on an earlier day.

#### 2J Native containers in the social commands — added 2026-12-31

- Only two places in `noodleSocial.js` still pass `embeds`: the shared-order current-order view, with and without an active order. Give them `mainComponents`, then remove the `payload.embeds` branches from `convertPayloadToComponentsV2`.
- The other cards already send `mainComponents`, but `buildCardSpec` first builds an embed-shaped object that `cardSpecToTextComponents` converts (39 uses). Replace the pair with one helper that returns container components directly, and move the owner footer and green-button tip into it. Remove `buildCardSpec` when nothing uses it.
- The profile card comes from `renderProfileEmbed` in `noodle.js`, and the V2 converter recognises it by its field names. Return components from it and update both callers.
- Rendered output must not change. Capture each card's payload before the change and compare after it, including footers, images and long text. Keep the regression test that stray embeds never reach a V2 payload.
- Scope: `noodle.js` still builds most of its cards with `buildMenuEmbed` and converts them (82 lines mention it), as does `noodleDecor.js`. That conversion works and is much larger, so it is not part of this plan. Convert those cards when a slice already edits them.

Exit: targeted tests, routing/fallback smoke checks, and rendered copy review pass.

### Phase 3 - Cleanup — folded into the slices

No separate phase. Each slice removes what it replaces and avoids unrelated refactors. The identifier is kept for existing references.

### Phase 4 - Regression Pass

Each slice writes its own tests. Before each release, run the full suite once and use this list to confirm the shipped slices are covered; do not write the tests a second time.

Exit: every item belonging to the release is covered and passing, with exact commands and results recorded.

- [x] Manual/auto-harvest daily quest parity and dedupe; assignment-based quest compensation completion, season-boundary preservation and exactly-once claims; update-gift snapshot and claim race; settings, independent reminder toggles/expiry, shared-order, rescue, sell and blessing tests.
- [x] (1E; `test/blessing-transaction.test.js`, `test/social-blessing-window.test.js`, `test/social-party-window.test.js`) Bot-wide command-window error audit and affected-path regressions; active-blessing and cooldown errors preserve feedback, controls and unchanged quest/achievement state.
- [x] Alphabetical picker-order tests and current-page Select All acceptance/capacity/page-boundary tests (`test/menu-pickers.test.js`).
- [x] (`test/menu-pickers.test.js`) Shared-order contributor/ingredient/quantity rendering, refresh parity, Fishing-locked viewer display, unchanged permissions and Discord payload limits.
- [x] (`test/courier.test.js`, `test/menu-pickers.test.js`) Noodle Courier hire/level gating, placement, acceptance/capacity parity including full and reopened slots, matched/unmatched inventory, serve-reward and response parity, discoveries/unlocks, level-ups, quest credit, retry/idempotency, whole-action rollback, and green-button matching-state tests; normal Serve green-state tests for ready/not-ready cooking states.
- [x] (`test/specials.test.js`, `test/specials-integration.test.js`, `test/specials-events.test.js`) Event overlay/season preservation, eligible-config parity and provenance, approved leaderboard tie cases, permanent-unlock upgrade guards including stale interactions, Fishing trial recipe lock and reward substitution, Starfall Grove exclusive grant and normal-discovery exclusions, partial-capacity claims/retries, banners, indicators, and end conversion tests.
- [x] Daily order menu clearing, and unchanged social card payloads after the container change.
- [x] Giveaway thread reuse, reminder once, and ephemeral VALOR command initial-defer/response tests.
- [x] Counting marker/dedupe/pin/permission/restart, channel-change, canary isolation and subsequent-deployment tests.
- [x] Health snapshot, widget, CORS, migration rerun tests.
- [x] Dependency alert/PR recheck. 2027-01-01: `npm audit` reports 0 vulnerabilities and the maintainer merged Dependabot PRs #264–#267.

### Phase 5 - Release Readiness (repeat for each release)

Exit: full readiness checklist passes or the unresolved item is explicitly blocked.

Status on 2027-01-01, for the six remaining Specials:

- [x] Full test suite, lint, guard scripts, residual scan.
- [~] Manual canary for critical flows. Releases A–D were checked live by the maintainer. Open: all eight Specials on the tester bot, before #280 is merged ([testing plan](2027-01-01-specials-tester-bot-testing.md)), and each Special live at its start.
- [x] No historical serve credit is reconstructed. The assignment-based compensation ran with the `v0-7-1` release restart on 2027-01-02 04:39 UTC and reported `complete`: 761 profiles, 4 with the quest, 1 captured and completed, 3 left out with `season_label_mismatch`, 0 deferred.
- [x] Migration: the three new tables are created with `CREATE TABLE IF NOT EXISTS`, so a second start changes nothing. `NOODLE_SPECIALS_ENABLED=0` turns Specials off and keeps saved scores and rewards. A restore from a production backup has not been tested.
- [x] PR validation evidence recorded.
- [~] Approved player changes added to news/docs. The approved News entry and Upcoming section are in `content/news.json`. Open: schedule the approved `v0-7-1` post after the release restart.
- [x] Existing unstaged `docs/FEATURE_ROLLOUT_CHECKLIST.md` edit preserved (committed in Phase 1).

## 8. Key Touchpoints

- Progression: `src/game/quests.js`, `src/game/player.js`, `src/commands/noodleSocial.js`, `src/commands/noodle.js`, `content/quests.json`.
- Shared-order contributor display: `src/commands/noodleSocial.js`, existing `getSharedOrderContributions` in `src/game/social.js`, `src/db/schema.sql` for the existing contribution shape, and focused shared-order menu tests.
- Update gifts: new `content/update-gifts.json`, `content/game-updates.md`, `src/content/index.js`, `src/jobs/gameUpdates.js`, `src/jobs/scheduledDelivery.js`, `src/commands/noodle.js`, `src/db/schema.sql`, `src/db/migrations.js`, and focused game-update/claim tests.
- Settings/rescue/sell: `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/ui/profileFlowV2.js`, `src/game/player.js`, `src/game/resilience.js`, `src/game/orders.js`, `src/game/social.js`, `src/game/subscriptions.js`, `src/game/voteRewards.js`, `src/jobs/dailyRewardReminders.js`, the separate vote-expiry scheduler and its startup registration, `src/db/schema.sql`, `src/db/migrations.js`, and focused reminder/party tests.
- Counters/widget: `src/index.js`, public stats helper if justified, `src/db/index.js`.
- Menus/pickers/order acceptance: `src/commands/noodle.js`, `src/game/orders.js`, `src/game/market.js`, `src/game/kitchen.js`, and related forage/fishing/garden menu callsites; extract shared sorting only if repository patterns justify it.
- Noodle Courier: `content/staff.json`, `src/game/staff.js`, `src/commands/noodleStaff.js`, `src/commands/noodle.js`, `src/game/serve.js`, `src/game/orders.js`, `src/ui/ordersBoardV2.js`, and focused staff/serve/order tests.
- Giveaways: `src/game/giveaways.js`, `src/commands/noodle.js`, `src/commands/noodleDev.js`, `src/jobs/weeklyGiveaways.js`, `src/jobs/scheduledDelivery.js`, `content/giveaways.json`, `test/noodle-dev-admin.test.js` and targeted interaction tests.
- Specials/events: `src/game/events.js`, `src/jobs/eventSync.js`, `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/game/discovery.js`, `src/game/fishing.js`, `src/game/inventory.js`, `src/game/kitchen.js`, `src/db/schema.sql`, `src/db/migrations.js`, `content/bundle.v1.json`, `content/events.json`, `content/badges.json`, and focused scoring/recipe/claim tests.
- Assets/icons: `content/icons.json`, `src/ui/icons.js`, `src/ui/componentsV2.js`.
- Counting: `src/index.js`, `src/game/counting.js`, `src/game/countingRewards.js`, `src/ui/countingNotices.js`, `src/ui/componentsV2.js`, `content/icons.json`, `test/counting.test.js`, `test/counting-rewards.test.js`, persistence/migration touchpoints if needed.
- Health: `src/infra/telemetry.js`, `src/infra/v2TelemetryReport.js`, `src/jobs/v2TelemetryAlerts.js`, `src/jobs/dailyRewardReminders.js`.
- Dependency: `package.json`, `package-lock.json`.

## 9. Rollback

- Counting: disable/recovery switch; reconcile only bot-owned posts; do not guess unknown delivery or unpin community pins.
- Specials: disable schedule resolution and retain seasonal routing; do not partially rewrite persisted scores/claims/rewards.
- Public widget: retain/disable cached snapshot without private fields.
- Giveaways: disable reminder/thread actions independently; preserve existing giveaway state.
- Noodle Courier: disable/hide only the Courier action if needed; preserve staff level and cooked bowls, and leave manual serving available.
- Assets: text/normal-banner fallbacks only; never ship placeholder emoji or broken URLs.
- Migrations: forward/disable/rollback, backup, rerun, and existing/fresh DB procedure.

## 10. Issue Inventory

Scope index only; completion status is tracked in the implementation phases and release checklist.

- **Integrity and economy:** quest registration without historical serve-credit reconstruction; assignment-based quest completion and claimable compensation; blessing/achievement credit; manual and auto-harvest daily quest progress; insufficient-funds response; update compensation; rescue and sell recovery.
- **Settings and menus:** player settings; active-order ingredient needs; shared-order contributor details; broth recipe ingredients; alphabetical ordering in every picker; current-page Select All for accepting actionable orders; button emoji audit/standardization; Rare Noodle Courier hiring, progression, and batch serving.
- **Live operations:** official server/shop/member counts and website widget; giveaway prizes, reminder, and winner thread; Specials schedule, scoring, rewards, and presentation.
- **Reliability and release:** runtime health and historical failure investigation; one-time counting overview; dependency PRs and security alerts; approved copy, tests, canary, and rollback evidence.

## 11. Change Log

Entries through 2026-12-30 are in [the archive](2026-12-16-noodle-story-reliability-live-ops-security-changelog.md), moved verbatim. Newest first.

- [x] Test for auto-harvest points during Garden Bloom Festival
  - Timestamp: 2027-01-02 08:50 UTC
  - File(s): `test/specials-events.test.js`
  - Change: The Gardener's auto-harvest already gave one point per emptied featured plot, but no test covered it. The test checks the Forage and Garden menus, a crop that is not featured, no points outside the event, and no auto-harvest with temporary Garden access.
  - Behavior impact: None.
  - Verification: The test fails when the auto-harvest credit is removed. On a clean clone, all checks and the full suite pass (990 passed, 0 failed).

- [x] Quieter console: menus in channels the bot can't access, and the giveaway check
  - Timestamp: 2027-01-02 07:43 UTC
  - File(s): `src/commands/noodle.js`, `src/jobs/weeklyGiveaways.js`, `test/profile-modal-recovery.test.js`, `test/giveaways.test.js`
  - Change: When the bot has no access to a channel, a menu there is updated through the click. That logged an error block for the buy buttons and a warning block for other menus. Both now log one `INFO` line. The giveaway check logs one line at startup instead of one every five minutes.
  - Behavior impact: None for players. Other edit failures are still errors, and giveaway posts, winners and failed checks still log their own line. Telemetry still records every giveaway check.
  - Verification: Two tests, which both fail on the previous source. On a clean clone, lint, the syntax check, the pinned-actions check, the guard and the full suite pass (989 passed, 0 failed).

- [x] Paid out leftover seeds, compost bags and growing crops of a temporary garden (maintainer's request in the tester run)
  - Date: 2027-01-02
  - File(s): `src/game/specialTrial.js`, `test/specials-events.test.js`, both plans
  - Change: When a garden trial ends, unused seeds and bags become coins, and a crop that is still growing counts as its seed and its bag. Each is worth one unit of a harvest (`conversion / units_per_batch`), so the approved amounts need no new setting.
  - Behavior impact: Before, they were removed without coins. An untouched starter kit pays 50c. Players who own the Garden keep everything, as before.
  - Risk and mitigation: Paid once, in the same step that ends the trial. It also applies to a trial that is already running. Making bags from foraged ingredients pays 5c per five ingredients.
  - Verification: The garden tests fail against the previous source. The full suite and the other checks run on the commit with this entry.
- [x] Put the event marker in every list that scores, and labelled the gift preview (maintainer's requests in the tester run)
  - Date: 2027-01-02
  - File(s): `src/commands/noodle.js`, `src/ui/specialsView.js`, `src/jobs/gameUpdates.js`, `test/specials-events.test.js`, `test/game-updates.test.js`, both plans
  - Change: The fish list and the Garden's seed and harvest lists had no marker. All five lists now use one rule. The gift card in `/noodle-dev admin game_update_preview` starts with "Preview only: this card is not part of the post".
  - Behavior impact: The forage list no longer marks items during Garden Bloom Festival, because foraging does not score then. Scoring is unchanged, and so is the scheduled post, which never had the gift card.
  - Risk and mitigation: Display only.
  - Verification: The new checks fail against the previous source. The full suite and the other checks run on the commit with this entry.
- [x] Released #280 and ran the `v0-7-1` release restart (documentation only)
  - Date: 2027-01-02
  - File(s): both plans
  - Change: Recorded the merge (`b0f571d`), the startup result, the maintainer's approval of Shared Table Relay and the two-day tester calendar. Changes from the remaining tests go into a follow-up pull request.
  - Behavior impact: None.
  - Risk and mitigation: The `v0-7-1` post is scheduled for 06:00 UTC. The update gift stays closed until its delivery is confirmed.
  - Verification: The maintainer's startup line, checked against `src/game/seasonalCompensationCampaign.js`.
- [x] Fixed two reward findings from the review of #280
  - Date: 2027-01-02
  - File(s): `src/game/specialsSchedule.js`, `src/game/countingRewards.js`, `src/game/updateGiftClaim.js`, `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/commands/noodleQuests.js`, `test/specials-events.test.js`, `test/specials-integration.test.js`, this plan
  - Change: A finished skill trial is paid out before shared-order completion, counting milestones, the update gift and `/noodle-quests` grant their rewards. When the profile is busy while the Events page refreshes after a paid claim, the player gets the claim message as a private reply.
  - Behavior impact: Before, such a reward could reach the level that unlocks the skill for good, so the gathered items stayed in the pantry, where they spoil, and no coins were paid. A paid claim could be answered with "Your shop is already busy".
  - Risk and mitigation: The payout uses the same single function as every other path and runs inside the transaction that grants the reward, so it happens once.
  - Verification: Both new tests fail against the previous source. The full suite and the other checks run on the commit with this entry.
- [x] Linked the Kitchen and the Broths section, and removed the event marker from bought broths (maintainer's requests in the tester run)
  - Date: 2027-01-02
  - File(s): `src/commands/noodle.js`, `src/ui/specialsView.js`, `test/menu-pickers.test.js`, `test/specials-events.test.js`, both plans
  - Change: In the Kitchen, **Recipes** opens the Broths section, and every page of that section has a **Kitchen** button. During Brothmaker's Weekend the Market and its shopping list show no marker, and the Pantry marks only simmered broths that can still score, with their number. The Kitchen's broth list marks the broths that score, in this event only.
  - Behavior impact: Scoring is unchanged. **Recipes** in the Pantry still opens the first recipe page. The **Kitchen** button is hidden while the Kitchen is locked. Other events keep their markers, because there the marked items do score.
  - Risk and mitigation: Navigation and display only. Older open menus keep working, because both button IDs already existed.
  - Verification: The new checks fail against the previous source. The full suite and the other checks run on the commit with this entry.
- [x] Made timed orders more common during Golden Ladle Rush (maintainer's request in the tester run)
  - Date: 2027-01-02
  - File(s): `content/specials.json`, `src/game/specials.js`, `src/commands/noodle.js`, `test/specials.test.js`, `test/specials-events.test.js`, both plans
  - Change: The event sets `timed_order_chance` to 0.5. It replaces `LIMITED_TIME_CHANCE` (0.2) while the event runs, unless a server set a higher value.
  - Behavior impact: About half of the board is timed for the weekend. The board keeps the same orders, and orders that were already accepted do not change. Orders not yet accepted go back to normal when the event ends.
  - Risk and mitigation: A timed order served quickly pays up to 20% more coins, as always, so this weekend pays slightly more. An order accepted but not served within two minutes expires, as always.
  - Verification: A board of 100 orders has 20 timed orders without the event and 48 with it. The full suite and the other checks run on the commit with this entry.
- [x] Golden Ladle Rush scores and marks timed orders only (maintainer's request in the tester run)
  - Date: 2027-01-02
  - File(s): `content/specials.json`, `src/game/specials.js`, `src/ui/specialsView.js`, `src/commands/noodle.js`, `test/specials-events.test.js`, both plans
  - Change: A served order scores only when it is timed. While the event runs, timed orders have the event marker in the accept list and in the accepted orders. The rule text says "timed".
  - Behavior impact: A batch of five with one timed order gives one point instead of five. About one order in five is timed (`LIMITED_TIME_CHANCE`), with two minutes to serve it. Community Cook-Off still counts every bowl.
  - Risk and mitigation: Points come slower in this event; the milestones stay at 5, 15 and 30. Noodle Courier scores for the timed orders it serves.
  - Verification: The batch and marker tests fail against the previous source. The full suite and the other checks run on the commit with this entry.
- [x] Gave every Forage Stroll its own finds (maintainer's finding in the tester run)
  - Date: 2027-01-02
  - File(s): `src/game/forage.js`, `src/commands/noodle.js`, `src/sim/runSimulation.js`, `test/forage-fishing-cooldown-pity.test.js`, both plans
  - Change: The roll no longer uses the player and the day as a fixed seed. Fishing already worked this way. The simulation passes its own seeded roll.
  - Behavior impact: Finds differ from trip to trip. Before, a player got the same finds all day. Weights, amounts, the cooldown and the guaranteed rare find are unchanged, and a picked ingredient still returns exactly that ingredient.
  - Risk and mitigation: A repeated click cannot roll again, because the saved action returns its stored result.
  - Verification: The new test fails against the previous source. The full suite and the other checks run on the commit with this entry.

- [x] Showed a claimed event reward as a card on the refreshed Events page (maintainer's request in the tester run)
  - Date: 2027-01-02
  - File(s): `src/commands/noodle.js`, `src/ui/specialsView.js`, `src/ui/componentsV2.js`, three `test/specials*.test.js` files, both plans
  - Change: The claim is one update of the open page, with the event banner and the bundle's name. Before, the page was refreshed and a private message followed.
  - Behavior impact: The claim button disappears with the click. Recipe, clue and result cards that are still waiting appear on the next menu. A claim that pays nothing still gets the private message.
  - Risk and mitigation: If the page cannot be refreshed after a paid claim, the player gets the same text as a private message, so a paid claim never reads as a failed one.
  - Verification: On a clean clone of `16650a4`, 982 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`. Still to confirm in Discord: the cause of the button that stayed visible was not found.

- [x] Moved every event reward to the end of the event (maintainer's finding in the tester run)
  - Date: 2027-01-02
  - File(s): `src/game/specialsLedger.js`, `src/game/specialsNotices.js`, `src/ui/specialsView.js`, `src/commands/noodle.js`, `src/commands/noodleSocial.js`, five `test/specials*.test.js` files, both plans
  - Change: The five-point, community and rank rewards become claimable only when the event's result is final. Cards during the event tell progress only. Recipes learned from one event's rewards share one card. The labels "Scoring rules" and "Points eligible" are bold.
  - Behavior impact: No claim button for a running event, and an old claim button pays nothing early. After the end, one claim pays everything. Values are unchanged.
  - Risk and mitigation: A five-point reward that was already claimed during an event, which the code before #280 allows, is not paid again. A test covers it. The result card still lists the full total, with the approved "claim any you haven't collected".
  - Verification: On a clean clone of `c41e476`, 981 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [x] Paid out a finished trial before an old claim button grants its reward (#280 review finding)
  - Date: 2027-01-02
  - File(s): `src/game/specialsLedger.js`, `src/commands/noodle.js`, `test/specials-events.test.js`, both plans
  - Change: The claim prepares the locked profile like every other action. The result card shows a reward that is already claimed as it was paid.
  - Behavior impact: A player who reaches the skill's level through the claimed SXP still gets the coins for the finished trial. A winner who claims before seeing the card no longer reads "recipe clue" instead of the emblem.
  - Risk and mitigation: None known. The preparation is the one that every command already runs.
  - Verification: The new test fails against the previous source. On a clean clone, 980 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [x] Fixed two more #280 review findings and planned the tester bot phase
  - Date: 2027-01-01
  - File(s): `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/game/specials.js`, `test/specials.test.js`, `test/specials-events.test.js`, `docs/plans/2027-01-01-specials-tester-bot-testing.md` (new), this plan
  - Change: In Brothmaker's Weekend a bonus bowl no longer scores when the bowl that used the broth failed. Adding ingredients to a shared order pays out a finished skill trial first.
  - Behavior impact: One point per broth that became a bowl. Items of a finished trial are always converted to coins, also when the player's first action is an old contribution button.
  - Risk and mitigation: Both contribution paths use the same helper; the test covers the button, not the typed quantity.
  - Verification: The contribution test fails against the previous source, and the bowl cases are in `test/specials.test.js`. On a clean clone, 979 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [x] Kept a trial apart from skills the player owns (#280 review findings)
  - Date: 2027-01-01
  - File(s): `src/game/specialTrial.js`, `src/commands/noodle.js`, `src/db/index.js`, `src/index.js`, `test/specials-events.test.js`, this plan
  - Change: A trial only records items from its own skill. Item suggestions follow the same rule as the commands: no temporary access during the tutorial.
  - Behavior impact: A player who owns the Garden or Kitchen keeps those harvests and broths when a Fishing trial ends. Tutorial players no longer see fish suggestions that the command refuses.
  - Risk and mitigation: One suggestion was declined: deducting spoilage that was still due when a garden trial ends. The maintainer wants those harvests paid in full, and a test covers it.
  - Verification: The tests for both fixes fail against the previous source. On a clean clone, 978 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [x] Recorded the Specials approvals and added the 0.7.1 News entry
  - Date: 2027-01-01
  - File(s): `content/news.json`, `src/commands/noodle.js`, `test/game-updates.test.js`, `test/noodle-dev-admin.test.js`, this plan
  - Change: The approved News entry and Upcoming section. The status page's `Refresh` has the `refresh` icon.
  - Behavior impact: After the deploy, News is marked unread for everyone and opens on 0.7.1.
  - Risk and mitigation: The entry mentions the seasonal quest compensation, which runs only in the designated release restart. Set `NOODLE_RELEASE_RESTART_UPDATE_ID=v0-7-1` for the restart that deploys this.
  - Verification: On a clean clone, 975 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [x] Kept community goal notices apart when each server has its own profiles (#280 review finding)
  - Date: 2027-01-01
  - File(s): `src/game/specialsLedger.js`, `test/specials-community-per-guild.test.js` (new), this plan
  - Change: With `NOODLE_GLOBAL_PLAYER_DATA=0`, showing the goal card in one server marks only that server's notice as shown.
  - Behavior impact: None with global profiles, the default. In the other mode, a player who helped in two servers sees both cards. Rewards were already separate.
  - Risk and mitigation: None known.
  - Verification: The new test fails against the previous source. On a clean clone after merging `main`, 974 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [x] Settled leftover skill trials before the next action (#280 review finding)
  - Date: 2027-01-01
  - File(s): `src/game/specialTrial.js`, `src/game/specialsNotices.js`, `src/commands/noodle.js`, `test/specials-events.test.js`, this plan
  - Change: A trial that was still open from an earlier event is converted when the profile is loaded, not when the reply is built. The payout stays on the profile until the result card shows it.
  - Behavior impact: A player who stays away between two Garden Bloom Festivals keeps the plot they plant on their return. The first catch of a new Dockside Derby is counted for the conversion at its end.
  - Risk and mitigation: The conversion is saved together with the action, or redone on the next load when nothing was saved, so it is paid once.
  - Verification: Two new tests, one per event, fail against the previous source. On a clean clone, 973 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`.

- [~] Built the six remaining Specials (2E-2) and closed finished items
  - Date: 2027-01-01
  - File(s): `content/specials.json`; `src/game/specialTrial.js`, `src/game/specialsNotices.js`, `src/game/specialsSchedule.js` (new); `src/game/` (`specials.js`, `specialsLedger.js`, `garden.js`, `upgrades.js`); `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/index.js`, `src/db/schema.sql`, `src/jobs/dbMaintenance.js`, `src/ui/specialsView.js`; `test/specials-events.test.js` (new), `test/specials.test.js`, `test/slash-level-gates.test.js`, this plan
  - Change: The items listed under 2E-2. Three new tables hold community goals, community scores and bowls served per day. This plan also records the button audit (§4), the finished live checks, and the final self-audit.
  - Behavior impact: Six more events run on their approved dates. Players below the Garden, Kitchen or Fishing level can use that skill while its event runs. Buying a Garden, Kitchen or Fishing upgrade below the skill's level is now refused, also from an old message.
  - Risk and mitigation: The wording and values were approved on 2027-01-01. Set `"enabled": false` on an occurrence to stop one event, or `NOODLE_SPECIALS_ENABLED=0` to stop all.
  - Verification: On a clean clone, 971 tests passed and 0 failed, with lint, syntax, action pinning and `review:guard`. Seven end-to-end tests run the events through the real commands with a mocked clock. Not yet tried in a live Discord server.

- [x] Blessing errors no longer have a button
  - Date: 2027-01-01
  - File(s): `src/commands/noodleSocial.js`, `test/social-blessing-window.test.js`, this plan
  - Change: The private reply for a shop that is already blessed, or still on blessing cooldown, showed a `Bless` button. The maintainer asked for it to be removed.
  - Behavior impact: The reply is text only. The menu it came from stays open and still has `Bless`.
  - Risk and mitigation: If that menu was deleted, the player opens `/noodle-social` again to bless someone else. `Bless` buttons on replies sent before the deploy keep working.
  - Verification: The slash, name-entry and picker routes return no button for either error; the test fails on the previous source.

- [x] Added the `/noodle kitchen` command
  - Date: 2027-01-01
  - File(s): `src/commands/noodle.js`, `test/components-v2.test.js`, `test/slash-level-gates.test.js`, this plan
  - Change: The help page and the Kitchen unlock card named `/noodle kitchen`, which did not exist. It opens the Kitchen menu through the same code as the button. Approved by the maintainer; the description is the help page text, `Simmer your own broths.`
  - Behavior impact: Below level 45 it shows the locked card. `/noodle` now uses all 25 slots that Discord allows.
  - Risk and mitigation: The command appears only after the `Register Slash Commands` workflow has run for production.
  - Verification: The command and the button on both sides of level 45, and a check that every `/noodle` command named in `noodle.js` exists. The full suite result is recorded in #278.

- [x] The fishing command respects the fishing level
  - Date: 2027-01-01
  - File(s): `src/commands/noodle.js`, `src/index.js`, `test/slash-level-gates.test.js`, this plan
  - Change: `/noodle fishing` without an item opened the menu before it checked the level. One check now runs ahead of every way into fishing. Item suggestions stay empty while fishing is locked. Reported by the maintainer from a level 62 account.
  - Behavior impact: Below level 65 the command shows the same locked card as the button. Catching was already blocked, so nobody received fish early. All other `/noodle` commands were run at levels 1 and 62 and show nothing locked. Also recorded: #277 was merged as `3b7702c`.
  - Risk and mitigation: The two copies of the locked card became one; the unlocked path is unchanged.
  - Verification: Seven ways into locked fishing, Garden and Kitchen on both sides of their level, and a specialization above the player's level. The fishing test fails against the previous source. The full suite result is recorded in the pull request.

- [x] A Courier delivery looks like a normal serve
  - Date: 2027-01-01
  - File(s): `src/game/courier.js`, `src/commands/noodle.js`, `test/courier.test.js`, this plan
  - Change: The result shows the Orders Served banner, one line with the number of regulars, and the rewards in the layout of a normal serve. Requested by the maintainer. Also recorded: #276 (Forager's Moon) was merged as `d7d8d30`.
  - Behavior impact: Display only. Level-up, discovery, badge and Prep Chef lines still appear.
  - Risk and mitigation: Both results now use the same title and reward code, so they cannot drift apart.
  - Verification: Tests compare the banner with a serve by hand and check one, two, 50 and 500 orders. The full suite result is recorded in #277.

- [x] A party member can cancel the shared order they started
  - Date: 2027-01-01
  - File(s): `src/db/schema.sql`, `src/db/migrations.js`, `src/game/social.js`, `src/commands/noodleSocial.js`, `src/ui/settingsV2.js`, `test/player-settings.test.js`, `test/db-migrations.test.js`, this plan
  - Change: Shared orders record who started them. The Cancel Order button, its confirmation and the final save all use one rule: the party leader or the member who started the order. Requested by the maintainer after testing release D, which was merged as `3f0f201`, deployed and confirmed in Discord.
  - Behavior impact: Completing and refreshing stay with the leader. Orders that were already active before this change can be cancelled only by the leader. A member keeps the right to cancel their own order after the leader turns the setting off.
  - Risk and mitigation: One new empty-by-default column, `shared_orders.started_by`, added at startup; older code ignores it. The rule is checked again inside the transaction that returns the ingredients.
  - Verification: Tests cover both roles, another member with an old button, the setting turned off, returned ingredients, a repeated click and an order without a starter. The full suite result is recorded in the pull request.

- [x] Merged release D
  - Date: 2027-01-01
  - File(s): this plan
  - Change: #275 was merged as `3f0f201`. The restart and the live Discord checks (Settings page, Select All, Courier) are still to be confirmed by the maintainer.
  - Behavior impact: First place in Moonlit Night Market also receives the second-place bundle only if the bot restarts before the event's first point, 2027-01-02 08:00 UTC at the earliest.
  - Risk and mitigation: None; documentation only.
  - Verification: `main` is identical to the tested commit `a2a4af0`.

- [x] Built the Forager's Moon Special (2E-2)
  - Date: 2027-01-01
  - File(s): `content/bundle.v1.json`, `content/specials.json`, `src/game/specials.js`, `src/game/specialsLedger.js`, `src/game/discovery.js`, `src/game/collections.js`, `src/ui/specialsView.js`, `src/ui/componentsV2.js`, `src/commands/noodle.js`, `test/specials.test.js`, `test/specials-foragers.test.js`, this plan
  - Change: Foraging an eligible ingredient scores during the event. Added Starfall Grove Noodles as an event-exclusive recipe for ranks 1–5, a Forage button and help text on the event page, and the event mark in the forage menu. Event names with a curly apostrophe now show their own banner.
  - Behavior impact: Nothing changes before January 9. Moonlit Night Market scores as before.
  - Risk and mitigation: An unearned exclusive recipe does not count in the recipe total or in collections, so no player's progress goes backwards. `NOODLE_SPECIALS_ENABLED=0` still turns all Specials off.
  - Verification: Tests run the January 9 schedule from the first forage to cooking the recipe after the event. Full suite 947 of 947 and lint passed on 2027-01-01. Not checked in live Discord.

- [x] First place also receives the second-place bundle in every Special, and two more #275 findings are fixed
  - Date: 2027-01-01
  - File(s): `content/specials.json`, `src/commands/noodle.js`, `test/specials.test.js`, `test/specials-integration.test.js`, `test/courier.test.js`, `test/menu-pickers.test.js`, this plan
  - Change: First place keeps its own coins, SXP, REP and badge, and adds the items and recipes of second place. Shopping lists leave out accepted orders that have run out. Courier also delivers an older accepted order that was saved without its details.
  - Behavior impact: Applies to Moonlit Night Market only if this is live before its first point, because an event's rewards are fixed then (2027-01-02 08:00 UTC at the earliest).
  - Risk and mitigation: Claims and pantry limits work as for the other ranks; items that do not fit stay claimable.
  - Verification: New and extended tests fail against the previous source. The full suite result is recorded in #275.

- [x] Fixed the findings from the #275 review
  - Date: 2027-01-01
  - File(s): `src/jobs/houseVoteReminders.js`, `src/game/playerSettings.js`, `src/commands/noodle.js`, `test/house-vote-reminders-per-server.test.js`, `test/house-vote-reminders.test.js`, `test/courier.test.js`, this plan
  - Change: The 24/7 House reminder uses the profile whose time ended, instead of the player's most recently active one. Turning that reminder on no longer sends one for time that ended while it was off. Courier delivers an older accepted order without a board position only once.
  - Behavior impact: None for players, because release D is not live yet. The profile fix matters only with `NOODLE_GLOBAL_PLAYER_DATA=0`.
  - Risk and mitigation: Each profile's expiry is still saved before its DM is sent.
  - Verification: The three new tests fail against the previous source. The full suite result is recorded in #275.

- [x] Added Noodle Courier (2H) and fixed three display problems found while testing it
  - Date: 2027-01-01
  - File(s): `content/staff.json`, `src/game/courier.js`, `src/game/social.js`, `src/commands/noodle.js`, `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `src/ui/componentsV2.js`, `src/ui/sceneRoutingV2.js`, `test/courier.test.js`, `test/menu-pickers.test.js`, `test/profile-persistent-notice-v2-merge.test.js`, this plan
  - Change: Courier accepts and serves matching orders in one action, up to 50 per level. Also fixed: a plain text reply lost its text and showed "Status unavailable." when a notice card was waiting; the "Menu owner" footer was added to a contributor line in the middle of a shared order; contributions saved in the same millisecond had no fixed order.
  - Behavior impact: Courier uses the code of a manual accept and serve, so rewards, quests and limits are the same. Private messages such as "not enough coins" stay readable together with a notice card.
  - Risk and mitigation: Everything is saved in one transaction with one ledger row; a failure saves nothing and a repeated click returns the first result. The menu footer now joins small text only when that is the last line of the menu text, and otherwise gets its own line.
  - Verification: Ten Courier tests, including an identical saved profile compared with serving by hand, and regression tests for the three fixes. Full suite 936 of 936 and lint passed on 2027-01-01. Not checked in live Discord.

- [x] Improved the order, recipe, gathering and shared-order menus (2C)
  - Date: 2027-01-01
  - File(s): `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `src/ui/acceptFlowV2.js`, `src/ui/sceneRoutingV2.js`, `src/util/compareNames.js`, `test/menu-pickers.test.js`, `test/scene-render-snapshots-v2.test.js`, `test/takeout.test.js`, this plan
  - Change: One accept picker with Select All, needed ingredients in Forage and Fishing, a Broths section in Recipes, contributor details on shared orders, pickers sorted by name, and a green Serve button whenever an order can be served.
  - Behavior impact: Display and selection only. Accepting, cooking, serving, contributing and rewards follow the same code as before.
  - Risk and mitigation: Controls of the removed picker on old messages open the new one. Short IDs of accepted orders are still checked against the current board when accepting.
  - Verification: Nine tests cover each menu, page limits, capacity, former contributors and large shared orders. Full suite 925 of 925 and lint passed on 2027-01-01. Not checked in live Discord.

- [x] Added Player Settings, the 24/7 House reminder and the approved button icons (2A)
  - Date: 2027-01-01
  - File(s): `src/game/playerSettings.js`, `src/ui/settingsV2.js`, `src/ui/menuPreference.js`, `src/infra/menuPreference.js`, `src/ui/sceneButton.js`, `src/jobs/houseVoteReminders.js`, `src/jobs/dailyRewardReminders.js`, `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/game/social.js`, `src/db/schema.sql`, `src/db/migrations.js`, `src/index.js`, `src/ui/*V2.js`, `test/player-settings.test.js`, `test/house-vote-reminders.test.js`, `test/db-migrations.test.js`, `docs/ENVIRONMENT.md`, this plan
  - Change: Customize has a Settings page for additional buttons, both reminders and, for party leaders, shared orders started by members. Every button of the §4 audit has its icon. The accept, cook, serve and cancel screens share one button builder.
  - Behavior impact: All defaults keep today's behavior, except that players with vote-based House time now get one DM when it ends.
  - Risk and mitigation: One new column, `guild_parties.members_can_start_orders`, default off. Permission is checked again inside the saving transaction. If hiding would leave no usable button, the menu is sent unchanged.
  - Verification: The new tests open 28 menus with the setting off and on and compare every button. The full suite result is recorded in the release D pull request.

- [x] Deployed release C
  - Date: 2027-01-01
  - File(s): this plan
  - Change: #274 was merged as `71cf3dc` and deployed. The maintainer confirmed the counting rules were posted and pinned, and the website widget works. Checked from outside: the public stats address returns counts, and the Discord, Stripe and vote addresses answer and refuse unsigned requests.
  - Behavior impact: None beyond release C.
  - Risk and mitigation: The winner thread and the Sunday reminder are still unconfirmed until they next occur.
  - Verification: See Change.

- [x] Fixed four more findings from the #274 review
  - Date: 2027-01-01
  - File(s): `src/jobs/countingOverview.js`, `src/jobs/weeklyGiveaways.js`, `docs/widget/noodle-stats-widget.html`, `docs/widget/preview.html`, `test/counting-overview.test.js`, `test/giveaways.test.js`, `test/public-stats.test.js`, this plan
  - Change: The counting rules record is only changed by the startup whose attempt and status still match. After a deleted giveaway message, the winner notice uses the channel only when Discord says there is no thread (`10003`). The widget gives up on a stalled request after 20 seconds and fades only the icons, not the text, when counts are old.
  - Behavior impact: No second counting rules post when two startups overlap. A timeout or missing access delays a winner notice instead of moving it to the channel. Old counts on the website stay readable and are marked as old.
  - Risk and mitigation: Browsers without `AbortSignal.timeout` load the widget as before, without the 20-second limit.
  - Verification: Four tests cover the fixes and fail against the previous source. The full suite result is recorded in #274.

- [x] Required history access before treating the counting rules as not posted
  - Date: 2027-01-01
  - File(s): `src/jobs/countingOverview.js`, `test/counting-overview.test.js`, `docs/ENVIRONMENT.md`, `docs/FEATURE_ROLLOUT_CHECKLIST.md`, this plan
  - Change: After an uncertain post, the lookup first requires View Channel and Read Message History in the channel of that attempt. Found in the #274 review. Also recorded: the bot is an Administrator in the official server, the widget preview is approved, and #273 is deployed.
  - Behavior impact: None in the official server, where Administrator covers both permissions.
  - Risk and mitigation: Discord can return an empty list without history access, which could have led to a second post. The attempt now stays uncertain and the log names the missing permission.
  - Verification: The new test fails against the previous source. The full suite result is recorded in #274.

- [x] Fixed two findings from the #274 review and one unstable test
  - Date: 2027-01-01
  - File(s): `src/index.js`, `src/jobs/weeklyGiveaways.js`, `src/commands/noodle.js`, `test/public-stats.test.js`, `test/giveaways.test.js`, `test/noodle-dev-admin.test.js`, `test/specials-integration.test.js`, this plan
  - Change: The official server is now really requested from Discord; discord.js v13 ignored the `force` option as it was passed before, so the counters used the cached server. A winner or fulfillment message that Discord refuses for missing access (`50001`, `50013`) stays due instead of becoming uncertain. The Specials test with two featured ingredients cooks four bowls, because two could both fail by chance.
  - Behavior impact: The member counter and public counts are current. Missing permissions delay a giveaway message until they are granted.
  - Risk and mitigation: Any other send error still counts as uncertain and is never repeated.
  - Verification: The counts test now uses the real discord.js server manager and fails against the previous call. The full suite result is recorded in #274.

- [x] Built social and profile cards as containers directly (2J)
  - Date: 2027-01-01
  - File(s): `src/commands/noodleSocial.js`, `src/commands/noodle.js`, `src/ui/profileFlowV2.js`, `test/shared-order-solo-leader.test.js`, `test/live-regressions-08-03.test.js`, `test/profile-badges.test.js`, `test/profile-flow-v2.test.js`, `test/profile-persistent-notice-v2-merge.test.js`, this plan
  - Change: `buildSocialCard` returns container text and replaces the embed-shaped builder and its converter. The shared-order view and its refresh share one card, and so do both stats views. The profile builder passes its values by name, so nothing recognises the profile by field names any more. The separate social profile page is removed; its route, reachable only from very old messages, opens the normal profile page.
  - Behavior impact: None on current pages, with one correction: a display name containing `•` no longer leaves part of itself at the bottom of a card.
  - Risk and mitigation: A replayed session of 105 actions was compared before and after, with V2 menus on and off: all 107 messages were identical and all 36 card locations were reached. The old profile route still waits out a brief lock. `noodle.js` keeps its own embed conversion for other cards, as scoped.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 131 test files passed (902/902), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Added the public counts route and website widget, and corrected the member count (2B)
  - Date: 2027-01-01
  - File(s): `src/infra/publicStats.js` (new), `src/index.js`, `docs/widget/noodle-stats-widget.html` (new), `docs/widget/preview.html` (new), `test/public-stats.test.js` (new), `docs/ENVIRONMENT.md`, `README.md`, this plan
  - Change: `GET /public/noodle-stats` on the existing webhook port returns server, shop and member counts with `updated_at`. It reads a stored snapshot, taken at startup and at each counter refresh. Member counts use `approximateMemberCount`. `NOODLE_PUBLIC_STATS_ENABLED=0` removes the route.
  - Behavior impact: The official member counter shows Discord's current figure. Nothing changes on the website until the widget is pasted there.
  - Risk and mitigation: Requests never reach the database or Discord. A failed Discord or database read keeps the previous snapshot and its time, so the widget reports old data instead of a wrong number. Open: the maintainer's review of the preview, and a request to the live address after the deploy.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 131 test files passed (902/902), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Announced VALOR winners in a thread and added the Sunday reminder (2D)
  - Date: 2027-01-01
  - File(s): `src/jobs/weeklyGiveaways.js`, `src/jobs/scheduledDelivery.js`, `src/game/giveaways.js`, `src/commands/noodle.js`, `test/giveaways.test.js`, `test/noodle-dev-admin.test.js`, `docs/ENVIRONMENT.md`, `docs/FEATURE_ROLLOUT_ENVIRONMENT.md`, `docs/FEATURE_ROLLOUT_CHECKLIST.md`, `README.md`, this plan
  - Change: VALOR winner and fulfillment messages go to the thread on the giveaway post. One reminder per week is posted on Sunday from 18:00 UTC. Coin and VALOR prizes are drawn between the lowest and highest amount of the pool, in steps of 1,000 and 5. `giveaway_valor_fulfilled` always answers privately.
  - Behavior impact: The approved winner sentence is followed by the existing line that names who sends the VALOR within 48 hours, because that mention is how they learn about it. The thread is named `Giveaway: {prize}`. Other prizes are still confirmed in the channel. Average prize values are unchanged.
  - Risk and mitigation: Opening the thread can be repeated safely, so it happens before the message is claimed; an uncertain message is never repeated. Without thread permissions the announcement waits and is tried every five minutes. If the giveaway post was deleted, the channel is used. Both parts have their own switch. A reminder missed on Sunday is not sent later.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 131 test files passed (902/902), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Posted the counting rules once, added bot health, and acknowledged staff buttons first (2G, part 2)
  - Date: 2027-01-01
  - File(s): `src/jobs/countingOverview.js` (new), `src/infra/healthSnapshot.js` (new), `src/jobs/v2TelemetryAlerts.js`, `src/ui/countingNotices.js`, `src/db/schema.sql`, `src/index.js`, `src/commands/noodle.js`, `test/counting-overview.test.js` (new), `test/health-snapshot.test.js` (new), `test/discord-js-components.test.js` (new), `docs/ENVIRONMENT.md`, `docs/FEATURE_ROLLOUT_CHECKLIST.md`, `README.md`, this plan
  - Change: The approved counting overview is posted and pinned once per environment. The telemetry report and `/noodle-dev status` show uptime, database and gateway state. Staff buttons are acknowledged on arrival like all other menu buttons.
  - Behavior impact: Staff menus no longer show "interaction failed" when the database is briefly busy.
  - Risk and mitigation: The `pin_confirmed` state of Contract 3 is folded into `complete` with `pinned_at`. An uncertain post is looked up in the channel and never repeated blindly. The bot needs the separate Pin Messages permission. Failure tracing: the `INVALID_TYPE` errors are covered by the existing fallbacks, now tested with real discord.js objects; the giveaway preview stopped on purpose after an uncertain post; the single work-ping failure could not be reproduced.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 131 test files passed (902/902), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Stopped daily reminders after 30 days without playing
  - Date: 2027-01-01
  - File(s): `src/jobs/dailyRewardReminders.js`, `test/daily-reminder-undeliverable.test.js`, this plan
  - Change: Sending a reminder no longer updates the player's last active time.
  - Behavior impact: Reminders stop 30 days after the last play, and the existing inactivity rules, including ingredient spoilage (at most 24 hours per return) and the welcome-back message, also apply to reminded players.
  - Risk and mitigation: Players who are inactive now had that time moved by past reminders, so their reminders stop about 30 days after the deploy. This answers the open question in the entry on false job failures.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 131 test files passed (902/902), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Added Clear Menu to the daily order board menu (2I)
  - Date: 2027-01-01
  - File(s): `src/game/dailyMenu.js`, `src/ui/dailyMenuV2.js`, `src/commands/noodle.js`, `test/daily-menu-clear.test.js` (new), this plan
  - Change: The daily order board menu has a Clear Menu button while a saved menu or draft exists. It empties both and restores the board the player had before the menu. Opening, saving and clearing the menu now use `mutatePlayerWithLock`, and Discord is answered after the lock is released.
  - Behavior impact: Players can go back to all discovered recipes at any time. Clearing does not use or return the daily change. Accepted orders and used board positions stay.
  - Risk and mitigation: The saved board seed is restored exactly, so clearing cannot be used to reroll orders, also not from another server. During rescue the board stays on the rescue recipe.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 127 test files passed (875/875), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Stopped two jobs from reporting failures that were not failures (2G, part 1)
  - Date: 2027-01-01
  - File(s): `src/infra/telemetry.js`, `src/infra/playerMutation.js`, `src/index.js`, `src/jobs/dailyRewardReminders.js`, `test/daily-reminder-undeliverable.test.js` (new), this plan
  - Change: The bot-list heartbeat and the official counters return `skipped` when nothing was due, and `false` only for a failure. A daily reminder that Discord refuses with `50007` or `50278` marks the player as undeliverable instead of failing the job.
  - Behavior impact: A player who cannot receive DMs is skipped until they play again. Other DM errors still fail the job and are tried again the next day.
  - Risk and mitigation: Recording the marker does not change the player's last active time; `mutatePlayerWithLock` has a new `countsAsActivity` option for this. Sent reminders still update that time, as before, so the 30-day inactivity limit does not stop them. That is a separate open question for the maintainer.
  - Verification: The new tests fail against the previous source. On a clean checkout of the branch, 127 test files passed (875/875), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Moved Specials to 08:00 UTC and shortened the schedule page to one month
  - Date: 2027-01-01
  - File(s): `content/specials.json`, `src/game/specials.js`, `src/commands/noodle.js`, `test/specials.test.js`, `test/specials-integration.test.js`, this plan
  - Change: All 16 events start and end at 08:00 UTC instead of 00:00 UTC; their length is unchanged. The schedule page lists only events that start in the next 31 days.
  - Behavior impact: The old start was Friday afternoon or evening in the Americas, so the page showed a date one day early there. Every event now shows its approved date from Pacific time to Tokyo. Alaska and Hawaii still see the evening before. "Next up" still names the next event even if it is more than a month away.
  - Risk and mitigation: This must be deployed before January 2, 2027 at 00:00 UTC, because the previous build would start Moonlit then. Instance IDs are unchanged, so points and claims are not affected.
  - Verification: Maintainer's live check of the previous release passed on 2027-01-01. On a clean checkout of the branch, 125 test files passed (868/868), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Kept the staff menus in place when a level-up is too expensive
  - Date: 2027-01-01
  - File(s): `src/commands/noodleStaff.js`, `src/commands/noodleUpgrades.js`, `test/menu-edits-in-place.test.js`, this plan
  - Change: A failed staff level-up returned the whole menu marked private, so it opened a private copy. Both staff menus now return it as a normal menu update. Found while answering the #272 review comment about public and private transitions.
  - Behavior impact: "Not enough coins" and other failed level-ups show in the clicked menu. A failed upgrade purchase is still a private notice without controls.
  - Risk and mitigation: Only the visibility of the reply changes. Nothing is bought or charged on a failure, as before.
  - Verification: The new test fails against the previous source. On a clean checkout of the branch, 125 test files passed (866/866), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Made counting milestones repeatable after a reset
  - Date: 2026-12-31
  - File(s): `src/db/schema.sql`, `src/db/migrations.js`, `src/game/counting.js`, `src/game/countingRewards.js`, `src/index.js`, `test/counting-rewards.test.js`, `test/db-migrations.test.js`, `docs/FEATURE_ROLLOUT_PLAN.md`, `docs/FEATURE_ROLLOUT_CHECKLIST.md`, this plan
  - Change: A milestone reward belongs to the message that reached it instead of to the channel. The primary key of `counting_milestone_rewards` gains `message_id`; an existing table is rebuilt once at startup.
  - Behavior impact: After a count restarts, the next player to reach a milestone is rewarded. This replaces the earlier once-per-channel decision.
  - Risk and mitigation: Players can restart a count on purpose to repeat the low milestones; no cooldown was requested, so there is none. A repeated message is still rejected and cannot pay twice. The rebuild runs in one transaction and copies every row unchanged. An older build can still read the rebuilt table, with one reward per milestone and channel for new counts; two unpaid rewards for the same milestone would need the new build to be paid.
  - Verification: The repeat test fails against the previous source; the migration test checks that existing rows are unchanged. On a clean checkout of the branch, 125 test files passed (865/865), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Listed every scheduled Special and showed event dates as Discord timestamps
  - Date: 2026-12-31
  - File(s): `content/specials.json`, `src/game/specials.js`, `src/ui/specialsView.js`, `test/specials.test.js`, `test/specials-integration.test.js`, this plan
  - Change: The schedule page shows all 16 approved dates from January 2 to April 17, 2027. The 14 dates of events that are not built yet are `announced` entries. Start and end times use Discord timestamps, so each player sees their own time zone.
  - Behavior impact: "Next up" can name an event that is not built yet.
  - Risk and mitigation: An announced entry can never go live, score or pay. If an event is not released by its date, that weekend passes without an event. The first is Forager's Moon on January 9.
  - Verification: The new schedule tests fail against the previous source. On a clean checkout of the branch, 125 test files passed (865/865), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Edited menus in place again, and rearranged the season page
  - Date: 2026-12-31
  - File(s): `src/commands/noodle.js`, `test/menu-edits-in-place.test.js` (new), this plan
  - Change: A button response with its own controls edits the menu it came from, even when the code marks it private. Phase 1 had made every such response a private copy, which affected the order board's Menu button, starting a Takeout shift and other views. On the season page the special event section comes first, its recipe no longer repeats under Seasonal Recipes, and the blank line below the flavor line is gone.
  - Behavior impact: These menus stay in one window. Private notices without controls, and responses to typed forms, stay private.
  - Risk and mitigation: A view with controls that is meant to be private would now edit the menu instead, as it did before Phase 1. A click by someone who does not own the menu still gets a private notice, because that notice has no controls.
  - Verification: The menu and season tests fail against the previous source. On a clean checkout of the branch, 125 test files passed (865/865), with lint, syntax, action pinning and `review:guard`. The workspace database checksum was unchanged.

- [x] Counted Takeout hours before every action that credits a quest
  - Date: 2026-12-31
  - File(s): `src/game/takeout.js`, `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `test/takeout-before-quest-credit.test.js` (new), this plan
  - Change: Seven actions rotated quests without Takeout catch-up: tips, blessings, completed shared orders, broth collection, compost crafting, multi-item buying and the forage menu's automatic harvest. They now call `catchUpTakeoutBeforeQuestCredit` first, in the same transaction.
  - Behavior impact: Hours from before midnight reach the quests they belong to even when one of these actions is the first of the day. That affects completion counts and achievements; an expired quest still cannot be claimed. Earnings appear as unclaimed Takeout coins sooner.
  - Risk and mitigation: Nothing changes without a running shift. Hours are paid at today's prices of the server where the action happens, as in the other commands. For a shared order that is the party's server, for every contributor.
  - Verification: On a clean checkout of the branch, 122 test files passed (831/831), with lint, syntax, action pinning and `review:guard`. The seven new tests fail against the previous source. The workspace database checksum was unchanged.

- [x] Fixed the unpublished findings of the last #270 review
  - Date: 2026-12-31
  - File(s): `src/game/takeout.js`, `src/commands/noodleSocial.js`, `test/takeout.test.js`, `test/social-profile-save.test.js` (new), this plan
  - Change: Takeout catch-up rotates quests after the saved quest day instead of at today's midnight. Social menus save a badge they grant and a blessing they expire. A shared-order quantity button records its interaction in `quest_producer_actions` in the same transaction.
  - Behavior impact: A shift that ran into a new week, month or season counts for the new quests even when the player returns a day or more later. The same quantity interaction processed twice takes the ingredients once; a second click is still a second contribution.
  - Risk and mitigation: Hours on a day the player never opened the game still count for no daily quest, because none was assigned. The typed-amount form needed no change: its one-time prompt is removed on first use. The related gap for social actions is fixed in the entry above.
  - Verification: On a clean checkout of the branch, 121 test files passed (824/824), with lint, syntax, action pinning and `review:guard`. The three new tests fail against the previous source. The workspace database checksum was unchanged.

- [x] Bounded the wait when a party member is busy
  - Date: 2026-12-31
  - File(s): `src/infra/locks.js`, `src/commands/noodleSocial.js`, `test/player-locks.test.js` (new), this plan
  - Change: `withPlayerLocks` moved next to the other lock helpers. It retries the whole group of locks instead of retrying at every member, which multiplied the attempts by four per member.
  - Behavior impact: Tips, blessings and shared orders with a busy player give up after about a quarter of a second instead of up to 21 seconds for a party of four. Other members are not locked between attempts.
  - Risk and mitigation: A member who stays busy longer than that gets the existing "shop is busy" reply sooner and can press again; nothing is saved by a rejected attempt.
  - Verification: On a clean checkout of the branch, 120 test files passed (821/821), with lint, syntax, action pinning and `review:guard`. The previous code took 21.4 seconds to give up in the same four-member case. The workspace database checksum was unchanged.

- [x] Kept private error text out of public slash replies
  - Date: 2026-12-31
  - File(s): `src/infra/interactionErrorResponse.js`, `test/index-interaction-defer-regression.test.js`, this plan
  - Change: When the public placeholder of a slash command cannot be edited, `sendInteractionErrorWithFallback` stops instead of sending a private follow-up, which Discord would show publicly. Found by the review of #271; previously accepted as an open item.
  - Behavior impact: In that rare case the player sees no error text. A missing-access error still sends the direct message.
  - Risk and mitigation: Private replies and component errors keep their follow-up, which stays private.
  - Verification: On a clean checkout of the branch, 119 test files passed (819/819), with lint, syntax, action pinning and `review:guard`. The public-reply test fails against the previous source. The workspace database checksum was unchanged.

- [x] Fixed the third #270 review finding: repeated store purchases
  - Date: 2026-12-31
  - File(s): `src/game/storeWebhookPurchase.js`, `src/db/index.js`, `test/store-webhook-purchase.test.js`, this plan
  - Change: A Stripe or Discord purchase checks its permanent record in `store_purchase_events` inside the grant transaction, in addition to the 30-day idempotency entry.
  - Behavior impact: A repeated webhook for a purchase that was already granted returns `ok` without granting again, however late it arrives and also when it has no session ID. Buying the same pack again has its own ID and is still granted.
  - Risk and mitigation: Existing rows are safe to rely on, because the previous version wrote them only after the grant was saved.
  - Verification: On a clean checkout of the branch, 119 test files passed (817/817), with lint, syntax, action pinning and `review:guard`. The new test fails against the previous source. The workspace database checksum was unchanged.

- [x] Revised Moonlit scoring items and first-place rewards
  - Date: 2026-12-31
  - File(s): `content/specials.json`, `content/badges.json`, `src/game/specials.js`, `src/game/specialsLedger.js`, `src/ui/specialsView.js`, `src/commands/noodle.js`, `test/specials.test.js`, `test/specials-integration.test.js`, this plan
  - Change: Mixed featured items, badge rewards for every Special, scoring help on the event page, and a claim button that disappears once everything is claimed, as described under 2E-1. Rebased onto the updated #270.
  - Behavior impact: In a copy of the local database, 0 of 443 profiles could score with the five broths; 441 can with the new items, and the other two are test profiles that receive the starter recipe as soon as they are used.
  - Risk and mitigation: The items are common, so scores will be higher than with broths. Rewards depend on rank and the five-bowl minimum, not on the size of the score.
  - Verification: On a clean clone, 845/845 tests passed, with lint, syntax, action pinning and `review:guard`. The integration test covers the badge, the repeat winner, the listed recipes, the page refresh after a claim and a bowl with two featured items; another test keeps the fullest event message inside Discord's limits. The workspace database checksum was unchanged.

- [x] Built the Specials framework and Moonlit Night Market (2E-1)
  - Date: 2026-12-31
  - File(s): `content/specials.json`, `src/game/specials.js`, `src/game/specialsLedger.js`, `src/ui/specialsView.js` (new); `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/content/index.js`, `src/db/index.js`, `src/db/schema.sql`, `src/game/inventory.js`, `src/ui/componentsV2.js`; `test/specials.test.js`, `test/specials-integration.test.js` (new); `README.md`, `docs/ENVIRONMENT.md`, this plan
  - Change: The items listed under 2E-1. Four new tables hold event instances, scores, frozen results and claims.
  - Behavior impact: `/noodle event` shows Specials with a schedule, a global leaderboard and reward claims. Eligible ingredients are labelled in the buy picker, shopping list and pantry. Purchases and bowls carry an event count that is capped on every profile save.
  - Risk and mitigation: With dense ranks, a small field can give low scorers a rank reward, as the approved tie policy states. `NOODLE_SPECIALS_ENABLED=0` turns Specials off and keeps saved scores and rewards.
  - Verification: On a clean clone, 831/831 tests passed, with lint, syntax, action pinning and `review:guard`. The integration test runs the January 2 schedule with a mocked clock through buying, cooking, both serve routes, replays, rollback, closing, ties and claims. A copy of an existing database (443 player rows) gained the four tables with every inventory unchanged. Not yet tried in a live Discord server.

- [x] Fixed the second round of #270 review findings
  - Date: 2026-12-31
  - File(s): `src/commands/noodle.js`, `src/ui/sceneStateV2.js`, `src/ui/cookFlowV2.js`, `src/jobs/dbMaintenance.js`, `docs/ENVIRONMENT.md`, `test/locked-handler-fresh-state.test.js` (new), `test/db-maintenance.test.js`, this plan
  - Change: Decor and Collections use the profile and server read inside the lock instead of reading cached copies again. The shared handler and the Takeout route roll today's market before Takeout catch-up. A V2 scene lives at most 6 hours, whatever `NOODLE_V2_SCENE_TTL_MS` says, so a 20-turn cook run (at most 5 days) ends before its replay rows are pruned at 7 days.
  - Behavior impact: Opening Decor saves the items it unlocks. Takeout hours are paid at the prices of the day they are credited, also in a server without saved prices or before the daily reset has run. Default scene lifetimes are unchanged.
  - Risk and mitigation: Hours from before midnight that are credited after it use the new day's prices, as they already did once the daily reset had run.
  - Verification: On a clean checkout of the branch, 119 test files passed (816/816), with lint, syntax, action pinning and `review:guard`. The five new handler tests fail against the previous source. The workspace database checksum was unchanged.

- [x] Fixed the #270 review findings and made Simple Broth rescue-only
  - Date: 2026-12-31
  - File(s): `src/game/` (`quests.js`, `inventory.js`, `updateGiftClaim.js`, `updateGiftCampaign.js`, `resilience.js`, `orders.js`, `discovery.js`), `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/constants.js`, `src/db/index.js`, `src/index.js`, 15 test files, this plan
  - Change: Shared orders, Takeout, broth collection and multi-item buying pass the current season and event before crediting quests. A quest can no longer be completed before its assignment time. Gift items respect the per-item stack limit. Simple Broth is granted in every rescue without a cooldown, and cannot be learned, gifted, put on a menu or used after rescue.
  - Behavior impact: Progress after a season change goes to the new season's quest. A player who runs out of coins twice in one day is rescued both times. A player with Simple Broth saved as learned can no longer cook it outside rescue; the saved entry is ignored, not deleted, and a profile with no other recipe receives the starter recipe.
  - Risk and mitigation: An uncooked Simple Broth order that was accepted during rescue cannot be cooked once the player has coins, as before; it can be cancelled.
  - Verification: On a clean checkout of the branch, 118 test files passed (810/810), with lint, syntax, action pinning and `review:guard`. The new tests fail against the previous source. The workspace database checksum was unchanged.

- [x] Closed out Phase 1 (1F) and recorded the maintainer's decisions
  - Date: 2026-12-31
  - File(s): `src/commands/noodle.js`, `src/commands/noodleSocial.js`, `src/game/garden.js`, `src/game/resilience.js`, `test/locked-writer-coordination.test.js` (new), `test/garden-quest-progress.test.js`, `test/resilience.test.js`, `test/social-party-window.test.js`, this plan
  - Change: The items listed in 1F. Release sequence reordered around the January 2 date.
  - Behavior impact: A plot harvested in parts counts once for harvest quests. A stuck player who knows `simple_broth` is told how to recover, only while an order for it can be served. Unexpected party errors no longer show internal text. The converted commands reply after releasing the lock, and a repeated multi-item sell click cannot sell twice.
  - Risk and mitigation: A plot partly harvested before this deploy has already been credited once and will count once more when emptied.
  - PR: #270 to `main`. On a clean checkout of the branch, 118 test files passed (812/812), with lint, syntax, action pinning and `review:guard`; the 119th file belongs to the separate guard change.
  - Verification: All 119 test files passed (826/826), run two at a time; `npm run lint`, `npm run check:syntax` and `npm run check:actions-pinned` passed. The new writer tests fail against the previous `noodle.js`. The workspace database checksum was unchanged.

- [x] Reviewed all phases against the code and revised the plan
  - Date: 2026-12-31
  - File(s): this plan, 2026-12-16-noodle-story-reliability-live-ops-security-changelog.md
  - Change: Added "Plan review — 2026-12-31" with the release sequence and open decisions; revised slices 2A–2H, Phases 3–5, and Contracts 4, 5, 6 and 8; corrected the §4 emoji and Daily Order Board Menu rows; added slices 1F, 2I and 2J.
  - Behavior impact: None. No runtime code changed. Approved copy, rewards, costs, dates and rotation are unchanged.
  - Risk and mitigation: Technical approach changes are listed in the review table with the evidence for each.
  - Verification: Read-only code inspection, saved telemetry, and a scratch benchmark.

- [x] Isolated every test from the local database; removed the stale command copy
  - Date: 2026-12-31
  - File(s): 14 files in `test/`, `README.md`, `CLAUDE.md`, `src/commands/noodle.js.bak` (deleted)
  - Change: `market-direct-purchase`, `shared-order-solo-leader`, `quests`, `staff` and `noodle-dev-admin` run in a temporary copy. Nine tests that only opened the database on import set `NOODLE_SKIP_DB=1`. The README names `node:test` instead of Jest.
  - Behavior impact: None at runtime.
  - Risk and mitigation: Assertions are unchanged; only imports, setup and cleanup moved.
  - Verification: In a scratch copy without `data/`, all 118 test files passed (821/821) with two running at a time, and no test opened or created the default database. The workspace database checksum was unchanged. `eslint test src scripts` passed.

## 12. Final Self-Audit

Done on 2027-01-01 for everything built under this plan. Repeat it only for later changes.

- [x] Scope complete and no unrelated refactor. Not built on purpose: removing V1 menus, and icons for `x1`–`x20`.
- [x] Security/auth gates preserved. The new code adds no command, route or permission.
- [x] Idempotency/retry semantics valid. Points, community goals and serve activity are written in the transaction of the action, behind its ledger row.
- [x] Payload/component shapes valid.
- [x] Seasonal behavior preserved. Specials never change `active_event_id`.
- [x] Event/recipe/indicator/banner behavior approved. All eight banner addresses respond.
- [x] Player copy centralized and approved.
- [x] Rollback procedures documented.
- [x] Existing unstaged checklist edit preserved.
- [x] Residual risks recorded:
  - No Special has run in a live Discord server yet; the first is Moonlit on January 2.
  - The size of the first Cook-Off goal is based only on players who were active after this deployment, so it may be easier to reach than later ones.
  - Converted fish are worth far more than their sale price (25–200 coins against 1–3). The values are approved, and a trial lasts one event.

## 13. Validation Commands

Result for the last release, on a clean clone on 2027-01-01. Earlier results are in the Change Log.

- [x] `npm run lint`: passed.
- [x] `npm test`, run in three parts: 980 passed, 0 failed.
- [x] `npm run review:guard`: passed.
- [x] `npm run check:syntax` and `npm run check:actions-pinned`: passed.
- [ ] Manual canary for touched critical flows: open until each Special starts.
