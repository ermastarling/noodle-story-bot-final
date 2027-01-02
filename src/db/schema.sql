PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS players (
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  state_rev INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (server_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_players_user_last_active ON players(user_id, last_active_at);
CREATE INDEX IF NOT EXISTS idx_players_server_last_active ON players(server_id, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_players_server_coins_desc
  ON players(server_id, CAST(json_extract(data_json, '$.coins') AS INTEGER) DESC, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_players_server_rep_desc
  ON players(server_id, CAST(json_extract(data_json, '$.rep') AS INTEGER) DESC, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_players_server_bowls_desc
  ON players(server_id, CAST(json_extract(data_json, '$.lifetime.bowls_served_total') AS INTEGER) DESC, last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_players_server_last_guild
  ON players(server_id, json_extract(data_json, '$.notifications.last_noodle_guild_id'), last_active_at DESC);

CREATE TABLE IF NOT EXISTS servers (
  server_id TEXT PRIMARY KEY,
  state_rev INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locks (
  key TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_locks_expires_at ON locks(expires_at);

CREATE TABLE IF NOT EXISTS idempotency (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  result_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires_at ON idempotency(expires_at);

CREATE TABLE IF NOT EXISTS quest_producer_actions (
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  interaction_id TEXT NOT NULL,
  action TEXT NOT NULL,
  step TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id, interaction_id, action, step)
);

CREATE INDEX IF NOT EXISTS idx_quest_producer_actions_created_at ON quest_producer_actions(created_at);

CREATE TABLE IF NOT EXISTS blessing_actions (
  interaction_id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  giver_user_id TEXT NOT NULL,
  recipient_user_id TEXT NOT NULL,
  blessing_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blessing_actions_created_at ON blessing_actions(created_at);

CREATE TABLE IF NOT EXISTS tip_actions (
  interaction_id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  recipient_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  message TEXT,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tip_actions_created_at ON tip_actions(created_at);

CREATE TABLE IF NOT EXISTS store_purchase_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  server_id TEXT,
  spec_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'granted',
  purchased_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_store_purchase_events_source_event
  ON store_purchase_events(source, external_event_id);
CREATE INDEX IF NOT EXISTS idx_store_purchase_events_spec_status
  ON store_purchase_events(spec_id, status);
CREATE INDEX IF NOT EXISTS idx_store_purchase_events_purchased_at
  ON store_purchase_events(purchased_at DESC);

CREATE TABLE IF NOT EXISTS jobs (
  job_id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  day_key TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_server_kind_day ON jobs(server_id, kind, day_key);

CREATE TABLE IF NOT EXISTS scheduled_message_state (
  job_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled_message_delivery (
  job_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  attempt_started_at INTEGER NOT NULL,
  attempt_channel_id TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled_game_updates (
  schedule_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  update_id TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  rollout_summary INTEGER NOT NULL DEFAULT 0 CHECK (rollout_summary IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending',
  message_id TEXT,
  attempt_channel_id TEXT,
  attempt_canary INTEGER CHECK (attempt_canary IN (0, 1) OR attempt_canary IS NULL),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_game_updates_due
  ON scheduled_game_updates(guild_id, status, scheduled_at);

CREATE TABLE IF NOT EXISTS update_gift_campaigns (
  update_id TEXT PRIMARY KEY,
  reward_json TEXT,
  reward_frozen_at INTEGER,
  snapshot_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (snapshot_status IN ('pending', 'capturing', 'complete', 'failed')),
  snapshot_started_at INTEGER,
  snapshot_completed_at INTEGER,
  snapshot_mode TEXT CHECK (snapshot_mode IN ('global', 'per_guild') OR snapshot_mode IS NULL),
  snapshot_owner TEXT,
  snapshot_error_reason TEXT,
  production_delivered_at INTEGER,
  production_schedule_id TEXT,
  production_message_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS update_gift_eligibility (
  update_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (update_id, server_id, user_id),
  FOREIGN KEY (update_id) REFERENCES update_gift_campaigns(update_id)
);

CREATE TABLE IF NOT EXISTS update_gift_claims (
  update_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (update_id, user_id),
  FOREIGN KEY (update_id, server_id, user_id)
    REFERENCES update_gift_eligibility(update_id, server_id, user_id)
);

CREATE TABLE IF NOT EXISTS update_gift_revocations (
  update_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (update_id, server_id, user_id),
  FOREIGN KEY (update_id, server_id, user_id)
    REFERENCES update_gift_eligibility(update_id, server_id, user_id)
);

CREATE TRIGGER IF NOT EXISTS update_gift_profile_delete_guard
AFTER DELETE ON players
BEGIN
  INSERT OR IGNORE INTO update_gift_revocations (update_id,server_id,user_id,reason)
  SELECT e.update_id,e.server_id,e.user_id,'profile_deleted'
  FROM update_gift_eligibility e
  JOIN update_gift_campaigns c ON c.update_id=e.update_id
  WHERE e.user_id=OLD.user_id
    AND ((c.snapshot_mode='global' AND e.server_id='__global__')
      OR (c.snapshot_mode='per_guild' AND e.server_id=OLD.server_id));
END;

CREATE TRIGGER IF NOT EXISTS update_gift_eligibility_insert_guard
BEFORE INSERT ON update_gift_eligibility
WHEN COALESCE((SELECT snapshot_status FROM update_gift_campaigns WHERE update_id=NEW.update_id), '') != 'capturing'
BEGIN
  SELECT RAISE(ABORT, 'update gift snapshot is not capturing');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_eligibility_update_guard
BEFORE UPDATE ON update_gift_eligibility
BEGIN
  SELECT RAISE(ABORT, 'update gift eligibility is immutable');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_eligibility_delete_guard
BEFORE DELETE ON update_gift_eligibility
WHEN COALESCE((SELECT snapshot_status FROM update_gift_campaigns WHERE update_id=OLD.update_id), '') != 'capturing'
BEGIN
  SELECT RAISE(ABORT, 'update gift snapshot is frozen');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_claim_update_guard
BEFORE UPDATE ON update_gift_claims
BEGIN
  SELECT RAISE(ABORT, 'update gift claims are immutable');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_claim_delete_guard
BEFORE DELETE ON update_gift_claims
BEGIN
  SELECT RAISE(ABORT, 'update gift claims are immutable');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_revocation_update_guard
BEFORE UPDATE ON update_gift_revocations
BEGIN
  SELECT RAISE(ABORT, 'update gift revocations are immutable');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_revocation_delete_guard
BEFORE DELETE ON update_gift_revocations
BEGIN
  SELECT RAISE(ABORT, 'update gift revocations are immutable');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_snapshot_rearm_guard
BEFORE UPDATE OF snapshot_status ON update_gift_campaigns
WHEN (OLD.snapshot_status = 'complete' AND NEW.snapshot_status != 'complete')
  OR (OLD.snapshot_status = 'failed' AND NEW.snapshot_status != 'failed')
BEGIN
  SELECT RAISE(ABORT, 'update gift snapshot cannot be rearmed');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_snapshot_metadata_guard
BEFORE UPDATE OF snapshot_started_at, snapshot_completed_at, snapshot_mode, snapshot_owner ON update_gift_campaigns
WHEN (OLD.snapshot_status != 'pending' AND (
       OLD.snapshot_started_at IS NOT NEW.snapshot_started_at
       OR OLD.snapshot_mode IS NOT NEW.snapshot_mode
       OR OLD.snapshot_owner IS NOT NEW.snapshot_owner))
  OR (OLD.snapshot_status IN ('complete', 'failed')
      AND OLD.snapshot_completed_at IS NOT NEW.snapshot_completed_at)
BEGIN
  SELECT RAISE(ABORT, 'update gift snapshot metadata is immutable');
END;

CREATE TRIGGER IF NOT EXISTS update_gift_reward_freeze_guard
BEFORE UPDATE OF reward_json, reward_frozen_at ON update_gift_campaigns
WHEN OLD.reward_json IS NOT NULL
  AND (OLD.reward_json IS NOT NEW.reward_json OR OLD.reward_frozen_at IS NOT NEW.reward_frozen_at)
BEGIN
  SELECT RAISE(ABORT, 'update gift reward is frozen');
END;

CREATE TABLE IF NOT EXISTS quest_compensation_campaigns (
  campaign_id TEXT PRIMARY KEY,
  update_id TEXT NOT NULL,
  quest_id TEXT NOT NULL,
  occurrence_id TEXT,
  occurrence_season TEXT,
  occurrence_start INTEGER,
  occurrence_end INTEGER,
  storage_mode TEXT NOT NULL CHECK (storage_mode IN ('global', 'per_guild')),
  status TEXT NOT NULL CHECK (status IN ('processing', 'complete')),
  captured_at INTEGER NOT NULL,
  completed_at INTEGER,
  summary_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quest_compensation_assignments (
  campaign_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  assigned_at INTEGER NOT NULL,
  reward_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'already_completed', 'already_claimed', 'already_processed', 'missing', 'error')),
  notice_queued INTEGER NOT NULL DEFAULT 0 CHECK (notice_queued IN (0, 1)),
  processed_at INTEGER,
  error_reason TEXT,
  PRIMARY KEY (campaign_id, server_id, user_id, instance_id, assigned_at),
  FOREIGN KEY (campaign_id) REFERENCES quest_compensation_campaigns(campaign_id)
);

CREATE INDEX IF NOT EXISTS idx_quest_compensation_assignments_status
  ON quest_compensation_assignments(campaign_id, status);

CREATE TABLE IF NOT EXISTS game_update_release_state (
  guild_id TEXT PRIMARY KEY,
  first_update_sent_at INTEGER,
  first_update_id TEXT
);

CREATE TABLE IF NOT EXISTS game_update_season_state (
  guild_id TEXT PRIMARY KEY,
  last_season TEXT NOT NULL,
  last_event_id TEXT NOT NULL,
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  message_id TEXT,
  attempt_channel_id TEXT,
  attempt_canary INTEGER CHECK (attempt_canary IN (0, 1) OR attempt_canary IS NULL),
  restart_repost_done INTEGER NOT NULL DEFAULT 0 CHECK (restart_repost_done IN (0, 1)),
  format_fix_done INTEGER NOT NULL DEFAULT 0 CHECK (format_fix_done IN (0, 1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_giveaway_batches (
  guild_id TEXT NOT NULL,
  week_key TEXT NOT NULL,
  contest_count INTEGER NOT NULL CHECK (contest_count BETWEEN 1 AND 3),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, week_key)
);

CREATE TABLE IF NOT EXISTS weekly_giveaways (
  giveaway_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  week_key TEXT NOT NULL,
  contest_number INTEGER NOT NULL,
  prize_json TEXT NOT NULL,
  closes_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  award_status TEXT NOT NULL,
  confirmation_status TEXT NOT NULL DEFAULT 'pending',
  confirmation_started_at INTEGER,
  valor_confirmation_status TEXT NOT NULL DEFAULT 'pending',
  valor_confirmation_started_at INTEGER,
  valor_confirmation_message_id TEXT,
  winner_user_id TEXT,
  message_id TEXT,
  confirmation_message_id TEXT,
  created_at INTEGER NOT NULL,
  posting_started_at INTEGER,
  UNIQUE (guild_id, week_key, contest_number)
);

CREATE INDEX IF NOT EXISTS idx_weekly_giveaways_due
  ON weekly_giveaways(status, closes_at);

CREATE TABLE IF NOT EXISTS weekly_giveaway_entries (
  giveaway_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  entered_at INTEGER NOT NULL,
  PRIMARY KEY (giveaway_id, user_id)
);

CREATE TABLE IF NOT EXISTS weekly_giveaway_wins (
  guild_id TEXT NOT NULL,
  week_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  giveaway_id TEXT NOT NULL UNIQUE,
  won_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, week_key, user_id)
);

-- Social Systems Tables (Phase D)

CREATE TABLE IF NOT EXISTS guild_parties (
  party_id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  party_name TEXT NOT NULL,
  leader_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  disbanded_at INTEGER,
  max_members INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'active',
  members_can_start_orders INTEGER NOT NULL DEFAULT 0 CHECK (members_can_start_orders IN (0, 1))
);

CREATE TABLE IF NOT EXISTS party_members (
  party_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  contribution_points INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (party_id, user_id)
);

CREATE TABLE IF NOT EXISTS shared_orders (
  shared_order_id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  servings INTEGER NOT NULL DEFAULT 5,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  started_by TEXT
);

CREATE TABLE IF NOT EXISTS shared_order_contributions (
  shared_order_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  contributed_at INTEGER NOT NULL,
  PRIMARY KEY (shared_order_id, user_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS counting_state (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  next_number INTEGER NOT NULL DEFAULT 1,
  last_user_id TEXT,
  last_message_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

-- One row per campaign and environment, so a changed channel can never cause a second post.
CREATE TABLE IF NOT EXISTS counting_overview_posts (
  campaign_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'canary')),
  channel_id TEXT NOT NULL,
  message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'complete', 'failed', 'unknown')),
  attempts INTEGER NOT NULL DEFAULT 1,
  attempt_started_at INTEGER NOT NULL,
  pinned_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (campaign_id, environment)
);

CREATE TABLE IF NOT EXISTS counting_milestone_rewards (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  milestone INTEGER NOT NULL,
  message_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  reward_json TEXT NOT NULL,
  result_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  granted_at INTEGER,
  notice_sent_at INTEGER,
  PRIMARY KEY (guild_id, channel_id, milestone, message_id)
);

CREATE TABLE IF NOT EXISTS tips (
  tip_id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  message TEXT
);

CREATE TABLE IF NOT EXISTS recent_social_users (
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_guild_parties_server ON guild_parties(server_id, status);
CREATE INDEX IF NOT EXISTS idx_party_members_user ON party_members(user_id);
CREATE INDEX IF NOT EXISTS idx_shared_orders_party ON shared_orders(party_id, status);
CREATE INDEX IF NOT EXISTS idx_tips_server ON tips(server_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tips_users ON tips(from_user_id, to_user_id);
CREATE INDEX IF NOT EXISTS idx_recent_social_users_server_last_seen
  ON recent_social_users(server_id, last_seen_at DESC);

-- Recipe Discovery Tables (Phase 15)

CREATE TABLE IF NOT EXISTS recipes (
  recipe_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  ingredients TEXT NOT NULL,
  unlock_conditions TEXT
);

CREATE TABLE IF NOT EXISTS recipe_clues (
  clue_id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL,
  hint_text TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_scrolls (
  scroll_id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL,
  rarity TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recipe_clues_recipe ON recipe_clues(recipe_id);
CREATE INDEX IF NOT EXISTS idx_recipe_scrolls_recipe ON recipe_scrolls(recipe_id);

-- Noodle Story Specials. Scores are saved with the serve that earned them; results are frozen once
-- after the event closes; a claim row stays incomplete while bundle items are waiting for pantry room.

CREATE TABLE IF NOT EXISTS special_instances (
  instance_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  config_json TEXT NOT NULL,
  finalized_at INTEGER
);

CREATE TABLE IF NOT EXISTS special_scores (
  instance_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (instance_id, server_id, user_id)
);

CREATE TABLE IF NOT EXISTS special_results (
  instance_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  final_rank INTEGER NOT NULL,
  reward_json TEXT,
  finalized_at INTEGER NOT NULL,
  notified_at INTEGER,
  PRIMARY KEY (instance_id, server_id, user_id)
);

CREATE TABLE IF NOT EXISTS special_claims (
  instance_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  component TEXT NOT NULL,
  reward_json TEXT NOT NULL,
  pending_items_json TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (instance_id, server_id, user_id, component)
);

-- Community goals are per Discord server. The target is set once, with the first point in that server.
CREATE TABLE IF NOT EXISTS special_communities (
  instance_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  active_players INTEGER NOT NULL,
  target INTEGER NOT NULL,
  score INTEGER NOT NULL,
  PRIMARY KEY (instance_id, guild_id)
);

CREATE TABLE IF NOT EXISTS special_community_scores (
  instance_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  notified_at INTEGER,
  PRIMARY KEY (instance_id, guild_id, user_id)
);

-- Bowls served per player, server and UTC day (days since 1970). Only used to count active players.
CREATE TABLE IF NOT EXISTS serve_activity (
  guild_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  bowls INTEGER NOT NULL,
  PRIMARY KEY (guild_id, day, user_id)
);

CREATE INDEX IF NOT EXISTS idx_serve_activity_day ON serve_activity(day);
CREATE INDEX IF NOT EXISTS idx_special_community_scores_user ON special_community_scores(user_id, instance_id);
CREATE INDEX IF NOT EXISTS idx_special_scores_rank ON special_scores(instance_id, score DESC);
CREATE INDEX IF NOT EXISTS idx_special_scores_user ON special_scores(user_id, server_id);
CREATE INDEX IF NOT EXISTS idx_special_results_user ON special_results(user_id, server_id);
