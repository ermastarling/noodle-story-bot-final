# Feature Rollout Checklist (PebbleHost + Discord)

Use this as the live runbook. Check each box only after verifying it. Settings are documented in [FEATURE_ROLLOUT_ENVIRONMENT.md](./FEATURE_ROLLOUT_ENVIRONMENT.md); copy is in [PLAYER_COPY_REVIEW.md](./PLAYER_COPY_REVIEW.md); the audit trail is in [FEATURE_ROLLOUT_PLAN.md](./FEATURE_ROLLOUT_PLAN.md).

Rules: run **one** bot process only; enable **one** feature at a time; never retry an uncertain post without checking Discord first.

For future releases, follow the PebbleHost rollout baseline in [CHANGE_PLAN_TEMPLATE.md](./CHANGE_PLAN_TEMPLATE.md). The maintainer confirms the active database is `data/noodlestory.sqlite` and backups are being written. Do not run Node.js commands on PebbleHost; prefer self-service, no-downtime rollout designs and avoid unnecessary dry runs. A backup's existence does not prove a restore has been tested. Where applicable, use a durable, replay-protected payout snapshot and assess writer coordination. The checked items below record this rollout, not blanket requirements for future releases.

## A. Before deploying

- [x] `npm run review:all` passes locally and the develop → main PR is reviewed and merged, so PebbleHost runs the reviewed code.
- [ ] If this release specifically needs a separate database copy, use a consistent backup or snapshot without stopping the bot; account for SQLite WAL state.
- [x] Confirm `data/` and `noodle-logs/` will not be overwritten by the upload or `git pull`.
- [x] Set `NOODLE_BACKUP_DIR` to a path that survives redeploys; plan to copy backups off the host.
- [ ] If a restore drill is necessary for this release, restore a copy separately (never over live data) and check its integrity without exposing player data.
- [x] All feature flags are `0`/unset: `NOODLE_WORK_PING_ENABLED`, `NOODLE_GIVEAWAYS_ENABLED`, `NOODLE_GAME_UPDATES_ENABLED`, `NOODLE_OFFICIAL_COUNTING_ENABLED`, every `*_PRODUCTION_ENABLED`, and every `*_COPY_APPROVED`.
- [ ] PebbleHost runs Node 20.13 or newer (`package.json` engines); existing `DISCORD_TOKEN`, `NOODLE_OFFICIAL_GUILD_ID` (or `DISCORD_GUILD_ID`), and `NOODLE_DEV_ALERT_CHANNEL_ID` are present.
- [x] Add only the missing keys from the copy/paste block in [FEATURE_ROLLOUT_ENVIRONMENT.md](./FEATURE_ROLLOUT_ENVIRONMENT.md); edit existing keys rather than duplicating them; keep the blank ID placeholders until needed.
- [x] `NOODLE_COMPONENTS_V2_ENABLED` is unchanged (it applies to every server).
- [x] Remove `NOODLE_COMPONENTS_V2_GUILD_ALLOWLIST` and `NOODLE_COMPONENTS_V2_USER_ALLOWLIST` from the PebbleHost `.env`; they are now ignored (they were also removed from `ENVIRONMENT.md` and the V2 cutover checklist).
- [x] Set `NOODLE_TELEMETRY_MODE=all` and `NOODLE_TELEMETRY_SAMPLE_RATE=1` for the first day (usable baseline).

## B. Deploy

- [x] Historical rollout: upload code; dependency installation was recorded for changed dependencies. Do not run Node.js commands on PebbleHost for future releases.
- [x] No old instance is still running (avoid overlapping processes).
- [x] Historical rollout: confirm `/noodle-dev admin` shows `game_update_preview`, `game_update_schedule`, `delivery_reconcile`, and `giveaway_valor_fulfilled`. Use a supported self-service registration method for future releases, not Node.js commands on PebbleHost.
- [x] Start the bot. Console shows `Logged in as …` with no schema/migration errors and no unexpected "disabled because required configuration is missing" lines.
- [x] `noodle-logs/telemetry.log` exists and is growing.

## C. Smoke test on Discord (features still off)

- [x] `/noodle start`, orders board, kitchen, garden, recipes, social Stats all open without errors.
- [x] Orders board → **Menu**: select recipes across several pages, **Save Menu** commits once; **Cancel Draft** discards; a second change the same UTC day is refused.
- [x] The Daily Menu picker shows the `scene_banner_menu` banner (Menu.png) and the Save Menu / Cancel Draft buttons.
- [x] Achievements opens from the Stats button beside Collections; Claim works once and cannot be repeated.
- [x] Customize Profile → **Badges**: equip/unequip, 7-per-row cap, Back works.
- [x] Tutorial and tutorial reset work for a test user.
- [x] `/noodle-dev` works for admins in the official guild only.
- [x] Shared-order over-contribution shows the private limit message.
- [x] News shows v0.6.0 as Latest Update; Upcoming lists only Recipe Creation and Noodle A Day.

- [x] Existing players keep their data: spot-check 2-3 real profiles (coins, recipes, orders) after the restart.

## D. Private canary (one feature at a time)

Prerequisites
- [x] Canary channel is private (verified by a non-admin account); set `NOODLE_OFFICIAL_FEATURE_CANARY=1`, `NOODLE_DEV_ALERT_CHANNEL_ID`, then `NOODLE_OFFICIAL_FEATURE_CANARY_PRIVATE_VERIFIED=1`.
- [x] Copy reviewed (including the Save Menu / Cancel Draft labels and the v0.6.0 update text); set the matching `*_COPY_APPROVED=1`.
- [x] Canary posts contain **no** role mentions.

Order
1. [x] Work ping — appears on the even UTC hour; replaces the prior ping; no startup ping.
2. [x] Game update — `/noodle-dev admin game_update_preview update_id:v0-6-0-first-update` (from `content/game-updates.md`) renders correctly (banner, bullets, length).
3. [x] Season notice preview renders (dates, bonuses, recipes).
4. [x] Giveaway preview — shows "Private preview only"; entries/rewards are disabled.
5. [ ] Counting — requires Message Content intent enabled in the Developer Portal, `NOODLE_OFFICIAL_ENABLE_MESSAGE_CONTENT_INTENT=1`, bot can read/manage messages and has Pin Messages in the channel (for the one-time rules post). Valid count, repeat-user, and wrong-number reset behave; reaction emojis display; milestone reward grants once per time it is reached, also after a reset, and is confirmed.
6. [ ] Reconciliation rehearsal — resolve a forced `delivery_unknown` with `/noodle-dev admin delivery_reconcile` (delivered needs a message ID; not-delivered needs `verified_absent`).

## E. Production enablement

- [x] Set `NOODLE_ROLLOUT_ANNOUNCEMENTS_ROLE_ID`, `NOODLE_GAME_UPDATES_EVENTS_ROLE_ID`, and the production channel IDs.
- [x] Set `NOODLE_OFFICIAL_FEATURE_CANARY=0`; restart.
- [x] **First**: schedule the comprehensive update (`v0-6-0-first-update`) with `/noodle-dev admin game_update_schedule`; confirm it posts once and mentions the roles. Other updates and season notices are held until it is sent.
- [x] Enable `*_PRODUCTION_ENABLED` for one feature, wait one full job cycle, verify, then the next (work ping → giveaways → counting).
- [x] Giveaways: the bot has Create Public Threads and Send Messages in Threads in the giveaway channel. Covered: the bot is an Administrator in the official server (confirmed 2027-01-01).
- [x] Giveaways: configure `NOODLE_GIVEAWAY_CHANNEL_ID` and `NOODLE_GIVEAWAY_VALOR_FULFILLER_ID`; after manually sending a VALOR prize, run `/noodle-dev admin giveaway_valor_fulfilled`.

## F. Monitoring (first 24 hours)

- [x] Watch console and telemetry; enable reports with `NOODLE_V2_TELEMETRY_REPORTS_ENABLED=1` and a `NOODLE_TELEMETRY_ALERT_CHANNEL_ID` different from the dev alert channel.
- [x] Record baseline: interaction p50/p95, failure rate, job outcomes, dropped-record warnings (low traffic = inconclusive).
- [x] 03:00 UTC backup appeared and was copied off the host.
- [x] Any `delivery_unknown`: check Discord first, then reconcile — never retry blindly.

## G. Rollback

- [ ] Features: set the flag(s) to `0` and restart (stops future posts; granted rewards and posted messages are not undone).
- [ ] Data: determine the safest self-service recovery for the incident; preserve payout ledgers and reconcile issued rewards before considering any restore. Do not assume restoring an older database is safe.
