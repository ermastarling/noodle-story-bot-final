# Test the Story Specials on the tester bot

Goal: play all eight Specials on the tester bot before #280 goes live. Follows [CHANGE_PLAN_TEMPLATE.md](../CHANGE_PLAN_TEMPLATE.md); the coding phases are replaced by test phases, because nothing is built here.

Progress: `[ ]` not started, `[~]` in progress, `[x]` complete, `[!]` blocked.

## Plan Metadata

- Title: Test the Story Specials on the tester bot
- Branch: `feature/release-e`
- PR: #280
- Owner: Repository maintainer
- Start date: 2027-01-01, 6:00 pm Pacific (2027-01-02 02:00 UTC)
- Target merge date: #280 merges after Phase 3, before Community Cook-Off on 2027-01-16
- Scope summary: the eight Specials, temporary skill access, rewards, and the 0.7.1 News entry and post preview
- Non-goals summary: no test on the live bot, no balance changes, no new features

## Pre-Implementation Checklist

- [x] The tester bot has its own Discord token and its own empty or test database. It never opens the production database.
- [x] The test calendar is only on the tester bot. On the live bot it would give real players real rewards every day.
- [x] `NOODLE_RELEASE_RESTART_UPDATE_ID` is not set on the tester bot.

## Test calendar

The file is `/workspaces/noodle-story-tester/specials.json`. It is outside the repository on purpose. It is the real content with other dates.

The first round ran on January 1 from 6:00 to 9:00 pm Pacific, with 30 minutes per event. Since January 2 a round takes nine hours: every event runs for one hour, and Garden Bloom and Brothmaker's for two, because crops and broths need time (maintainer's request). The rounds follow each other without a break until January 7, 3:00 am Pacific. Moonlit Night Market is left out. The maintainer starts the tester bot when testers are available.

Start times, Pacific:

| Event | Length | Jan 2 | Jan 3 | Jan 4 | Jan 5 | Jan 6 |
|---|---|---|---|---|---|---|
| Dockside Derby | 1 hour | 6 am, 3 pm | midnight, 9 am, 6 pm | 3 am, noon, 9 pm | 6 am, 3 pm | midnight, 9 am, 6 pm |
| Garden Bloom Festival | 2 hours | 7 am, 4 pm | 1 am, 10 am, 7 pm | 4 am, 1 pm, 10 pm | 7 am, 4 pm | 1 am, 10 am, 7 pm |
| Brothmaker's Weekend | 2 hours | midnight, 9 am, 6 pm | 3 am, noon, 9 pm | 6 am, 3 pm | midnight, 9 am, 6 pm | 3 am, noon, 9 pm |
| Forager's Moon | 1 hour | 2 am, 11 am, 8 pm | 5 am, 2 pm, 11 pm | 8 am, 5 pm | 2 am, 11 am, 8 pm | 5 am, 2 pm, 11 pm |
| Community Cook-Off | 1 hour | 3 am, noon, 9 pm | 6 am, 3 pm | midnight, 9 am, 6 pm | 3 am, noon, 9 pm | 6 am, 3 pm |
| Golden Ladle Rush | 1 hour | 4 am, 1 pm, 10 pm | 7 am, 4 pm | 1 am, 10 am, 7 pm | 4 am, 1 pm, 10 pm | 7 am, 4 pm |
| Shared Table Relay | 1 hour | 5 am, 2 pm, 11 pm | 8 am, 5 pm | 2 am, 11 am, 8 pm | 5 am, 2 pm, 11 pm | 8 am, 5 pm |

On January 7, the last round ends with Community Cook-Off at midnight, Golden Ladle Rush at 1 am and Shared Table Relay at 2 am.

The midnight round of Brothmaker's on January 2 was extended while it ran. Its saved end was moved in the tester bot's own database, after a backup.

## Phase 0 - Set up the tester bot

Exit criteria: all items [x]

- [x] The test calendar is made and loads with the code of #280.
- [x] #280 has no open review comments, so the branch does not need a second deploy.

- [x] Merge `feature/release-e` into `develop` (#281) and run that code as the tester bot, locally in the Codespace: `/workspaces/noodle-story-tester/start.sh run`. The script refuses the live bot's token and switches off scheduled posts, webhooks, bot-list updates and the release restart.
- [x] Replace `content/specials.json` on the tester bot with the test calendar.
- [x] Settings are in `tester.env` in the project folder: the tester's `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`, `NOODLE_OFFICIAL_GUILD_ID` set to the test server, and the maintainer's user ID. The file is ignored by git in this Codespace only. Never commit it.
- [x] Register the slash commands with `start.sh register`.
- [x] Start the tester bot. The log must not contain `Specials are unavailable`. It uses standard emoji, because it has no custom icons, so icons cannot be checked here.
- [ ] `/noodle event`, then **Specials Schedule**, lists the events in the order above.
- [ ] Account A finishes the tutorial. Temporary access stays off until then.
- [ ] Account B, for the Shared Table Relay, finishes the tutorial and joins A's party.
- [ ] Account A stays below level 25. `/noodle-dev admin stat` can set the level; only the maintainer's account may use it.

## Phase 1 - Check every event

Exit criteria: every event has its items [x], or an entry under Findings

For every event:
- [x] The Events page shows the name, banner, rule, time left, score and rank. There is no claim button yet.
- [x] Five points bring one milestone card. It tells the progress only, and there is still no claim button.
- [x] After the end, the next command shows one result card with all rewards added up, and a green claim button appears. One claim pays everything, and the button then disappears. The five-point reward in that total is 750c, 1,500 SXP and two items, ten of each. First place, which needs only one point if nobody else plays, can claim 5,000c, 7,500 SXP, 500 REP, the event's emblem badge and four items, ten of each.

Each event:
- [x] **Moonlit Night Market:** buy a marked item, cook with it, serve it: one point. A bowl made only from older stock gives none.
- [x] **Forager's Moon:** forage a marked item: one point per trip. There is a two-minute wait between trips.
- [x] **Community Cook-Off:** the goal starts at 0/25. Every bowl served adds one. At 25 the goal card appears. The community reward of 2,000c, 3,000 SXP, 200 REP and six items is part of the total after the end.
- [x] **Golden Ladle Rush:** each timed order served gives one point. Timed orders are marked on the order board before they are accepted. Other orders and expired ones give none.
- [x] **Garden Bloom Festival:** below level 25 a card says that the Garden is unlocked for now, with five Scallion seeds and five compost bags. Plant all five at once; they take one hour. Do Phase 2 while they grow. Each emptied plot gives one point. Garden upgrades stay locked.
  - [x] After the end, the harvested Scallions are paid out at 25c per five, even some hours later. Each leftover Scallion seed and compost bag pays 5c, and a Scallion plot that is still growing 10c. Then the Garden is locked again.
- [x] **Brothmaker's Weekend:** below level 45 the Kitchen is unlocked for now. A broth takes 15 minutes, so start one in the first minutes. Cooking with it and serving the bowl gives one point. At least one broth is paid out after the end.
- [x] **Shared Table Relay:** A starts a shared order, A and B both add ingredients, A completes it: one point for each. The five-point milestone needs five orders; one or two are enough to check the score.
- [x] **Dockside Derby:** below level 65 Fishing is unlocked for now. Each trip with a marked catch gives one point. No fish recipe is learned, and the reward has no fish. Caught fish are paid out after the end.

## Phase 2 - News and the update post

Exit criteria: all items [x]

- [ ] The **News** button on the profile page opens on 0.7.1, and the Upcoming section is the new one.
- [ ] `/noodle-dev admin game_update_preview` with `v0-7-1` shows the approved post. It is only visible to the maintainer.

## Phase 3 - Final Validation and Release Readiness

Exit criteria: all items [x]

The maintainer decided on 2027-01-02 to release #280 before the remaining events are tested, because those start weeks later. Shared Table Relay, Dockside Derby, Garden Bloom Festival and Brothmaker's Weekend are tested afterwards on the tester bot. Changes from those tests get their own pull request, which must be live before the event it concerns.

- [x] Every finding so far is fixed in #280 with a test.
- [~] The remaining events are tested, and their findings are fixed in a follow-up pull request or accepted below.
- [x] #280 has no open review comments, and its checks pass.
- [x] `content/specials.json` in #280 still has the real dates. The first is 2027-01-02 08:00 UTC.
- [x] Merge #280 into `main` (`b0f571d`, 2027-01-02 04:36 UTC).
- [x] On the live bot, set `NOODLE_RELEASE_RESTART_UPDATE_ID=v0-7-1`, then deploy and restart.
- [x] The log line `[startup] Release restart:` shows the compensation as `complete`. Then remove the setting.
- [x] Schedule the post with `/noodle-dev admin game_update_schedule`. The update gift opens once the post is delivered. It was posted on 2027-01-01 at 10:00 pm Pacific (06:00 UTC), and the maintainer claimed the gift on two accounts.
- [ ] Turn the tester bot off, or put the real `content/specials.json` back.

No slash command changes in #280, so the live bot needs no new registration.

## Findings

Write down the time, the account, what you pressed and what you saw.

- [x] 2027-01-02, all events: the maintainer finished testing and approved every event. Brothmaker's Weekend worked as expected on all accounts. Another tester tries the events now and then until the calendar ends on January 7, 3:00 am Pacific. This branch stays open until then, in case they find something; its pull request follows.
- [x] 2027-01-01, live bot console: one channel the bot can't access filled the log with "Missing Access", and the giveaway check logged a line every five minutes. Menus there are updated through the click, so nothing is lost. Both are quiet now, on `fix/specials-tester-findings`.
- [x] 2027-01-01, Garden Bloom Festival: all four accounts harvested before the end. With a full pantry, two plots waited until there was room again. Expected garden coins at the end: 135, 115, 65 and 50. The 50 is right: 15 of those Scallions were cooked, and used harvests are not paid.
- [x] 2027-01-01, Garden Bloom Festival: a temporary garden can find seeds while foraging, but leftover seeds, bags and growing crops ended without coins. They are paid now, on `fix/specials-tester-findings`.
- [x] 2027-01-01, Dockside Derby: the fish list did not mark the eligible fish. Fixed on `fix/specials-tester-findings`, together with the Garden's seed and harvest lists.
- [x] 2027-01-01, `game_update_preview`: the gift card looked like a part of the post. It is only in the preview, and its first line now says so.
- [x] 2027-01-01, Shared Table Relay: three accounts reached the milestone. The maintainer has no changes.
- [x] 2027-01-01 8:39 pm, live release restart: 761 profiles can claim the update gift. Four saved profiles had Seasonal Supper Rush. One was assigned this winter and is completed, with its reward ready to claim. The other three are labelled for another season, so the approved rule leaves them out.
- [x] 2027-01-01, Brothmaker's Weekend: it was hard to see which broths can be made, and the marker on broths in the Market suggested that buying them scores. The Kitchen's **Recipes** button now opens the broth recipes, with a **Kitchen** button back. The Kitchen's broth list marks the broths that score, and the Pantry marks only simmered ones. The event itself is tested in the second slot.
- [x] 2027-01-01, Moonlit Night Market: the five-point reward could be claimed during the event. The maintainer wants every event reward to wait for the end and to be claimed together, with progress-only cards during the event. Changed in #280 with tests.
- [x] 2027-01-01, Golden Ladle Rush: every order of a batch scored, and a timed order could not be recognised before accepting it. Now only timed orders score, and they have the event marker while the event runs. The maintainer confirmed both, and asked for more timed orders during the event: half of the board instead of one in five. The maintainer approved that amount.
- [x] 2027-01-01, claiming: the maintainer confirmed that the button disappears when everything fits, and that one claim pays two events.
- [x] 2027-01-01, Forager's Moon: the maintainer confirmed the forage fix, the results and the message about pantry space. With a full pantry, the button changed from **Claim Rewards** to **Claim Reward** on the open page, so the page does refresh with the click.
- [x] 2027-01-01, Forager's Moon: **Forage Stroll** returned the same finds on every trip of a day. The saved trips of all three accounts confirm it. The roll was seeded with the player and the day since the first version of the game, so the live bot has it too, and a player whose finds held no marked item could not score with it all day. Each trip now has its own roll, like fishing.
- [x] 2027-01-01, claiming: the maintainer claimed on three accounts after Moonlit. Coins, badge, items and recipes were right. The claim button stayed visible until the next menu. The log shows no error, and the cause was not found. The claim is now one update of the menu: the page without the button and a card that names the bundle. The recipe card follows on the next menu.
- [x] 2027-01-01, Events page: "Scoring rules" and "Points eligible" are bold now.
- [x] 2027-01-01: the maintainer confirmed the layout, the star in the market and how points are counted.

## Change Log (update after every code change)

- [x] Recorded the approval of all events
  - Timestamp: 2027-01-02 10:10 UTC
  - File(s): this plan
  - Checklist item(s) updated: the event items of Phase 1, and Findings
  - Behavior impact statement: No gameplay behavior change
  - Verification run: none needed; the last full run was at `85b9a14`
  - Result: 990 tests passed and 0 failed at `85b9a14`
  - Next step: start the tester bot when the other tester is available; open the pull request after January 7

- [x] Event rewards wait for the end of the event; bold labels on the Events page
  - Timestamp: 2027-01-02 02:10 UTC
  - File(s): see the change log of the main plan
  - Checklist item(s) updated: three items of Phase 1, and Findings
  - Behavior impact statement: All rewards of an event are claimed together after it ends
  - Verification run: the full suite on a clean clone
  - Result: 981 tests passed and 0 failed
  - Next step: check the result card and the combined claim after Moonlit

- [x] Started the tester bot locally and moved the round to 6:00 pm Pacific
  - Timestamp: 2027-01-02 01:36 UTC
  - File(s): this plan
  - Checklist item(s) updated: the Pre-Implementation Checklist and the setup items of Phase 0
  - Behavior impact statement: No gameplay behavior change
  - Verification run: bot log, command registration, and the calendar loaded with the code of #280
  - Result: logged in to the test server, Specials loaded, 24 occurrences in the right order
  - Next step: tutorial on both accounts, then Phase 1

- [x] Moved the test to the evening and fixed one review finding in #280
  - Timestamp: 2027-01-02 01:00 UTC
  - File(s): this plan, `src/game/specialsLedger.js`, `src/commands/noodle.js`, `test/specials-events.test.js`
  - Checklist item(s) updated: the first two of Phase 0
  - Behavior impact statement: Claiming a reward pays out a finished skill trial first. Before, SXP from the claim could unlock the skill and the trial's coins were lost. The result card now shows a claimed reward as it was paid
  - Verification run: the new test on the old and new source, then the full suite on a clean clone
  - Result: fails on the old source; 980 tests passed and 0 failed
  - Next step: the remaining items of Phase 0

- [x] Created the plan and the test calendar
  - Timestamp: 2027-01-01
  - File(s): this plan
  - Checklist item(s) updated: none
  - Behavior impact statement: No gameplay behavior change
  - Verification run: the calendar was loaded with the code of #280, including content validation
  - Result: 24 occurrences in the right order, no overlap, each event live in its window
  - Next step: Phase 0

## Risk Controls

- [ ] If the calendar has to change, use a new file instead of editing dates of an event that already has points. The bot keeps the window it saved with the first point.
- [ ] If the tester bot fails to start, compare its log with the live bot before changing code.

## Non-Goals

- [ ] No gameplay rebalance unless explicitly in scope.
- [ ] No content changes unless explicitly in scope.
- [ ] No unrelated refactors.

## Final Self-Audit

Fill in after Phase 2.

- Security and auth:
- Data integrity and idempotency:
- Behavior regressions:
- Reliability and runtime safety:
- Test coverage gaps:
- Docs-runtime parity checks:

## Validation Commands and Outcomes

- The automated results for #280 are in section 13 of [the main plan](2026-12-16-noodle-story-reliability-live-ops-security.md).
