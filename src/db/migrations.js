export function ensureRuntimeSchemaColumns(db) {
  const additions = [
    ["guild_parties", "members_can_start_orders", "INTEGER NOT NULL DEFAULT 0 CHECK (members_can_start_orders IN (0, 1))"],
    ["shared_orders", "started_by", "TEXT"],
    ["weekly_giveaways", "confirmation_status", "TEXT NOT NULL DEFAULT 'pending'"],
    ["weekly_giveaways", "confirmation_started_at", "INTEGER"],
    ["weekly_giveaways", "valor_confirmation_status", "TEXT NOT NULL DEFAULT 'pending'"],
    ["weekly_giveaways", "valor_confirmation_started_at", "INTEGER"],
    ["weekly_giveaways", "valor_confirmation_message_id", "TEXT"],
    ["weekly_giveaways", "posting_started_at", "INTEGER"],
    ["scheduled_game_updates", "attempt_channel_id", "TEXT"],
    ["scheduled_game_updates", "attempt_canary", "INTEGER"],
    ["update_gift_campaigns", "production_schedule_id", "TEXT"],
    ["update_gift_campaigns", "production_message_id", "TEXT"],
    ["update_gift_campaigns", "snapshot_mode", "TEXT CHECK (snapshot_mode IN ('global', 'per_guild') OR snapshot_mode IS NULL)"],
    ["update_gift_campaigns", "snapshot_owner", "TEXT"],
    ["update_gift_campaigns", "snapshot_error_reason", "TEXT"],
    ["scheduled_message_delivery", "attempt_channel_id", "TEXT"],
    ["game_update_season_state", "attempt_channel_id", "TEXT"],
    ["game_update_season_state", "attempt_canary", "INTEGER"],
    ["game_update_season_state", "restart_repost_done", "INTEGER NOT NULL DEFAULT 0 CHECK (restart_repost_done IN (0, 1))"],
    ["game_update_season_state", "format_fix_done", "INTEGER NOT NULL DEFAULT 0 CHECK (format_fix_done IN (0, 1))"]
  ];
  const migrate = db.transaction(() => {
    for (const [table, column, definition] of additions) {
      const existing = db.prepare(`PRAGMA table_info(${table})`).all();
      if (!existing.some((entry) => entry.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
  });
  migrate();
  keyCountingRewardsByMessage(db);
}

// A restarted count can reach a milestone again, so each reward belongs to the message that
// reached it. SQLite cannot change a primary key in place; existing rows are copied unchanged.
function keyCountingRewardsByMessage(db) {
  const needsRebuild = () => {
    const columns = db.prepare("PRAGMA table_info(counting_milestone_rewards)").all();
    return columns.length > 0 && !columns.some((entry) => entry.name === "message_id");
  };
  if (!needsRebuild()) return;
  db.transaction(() => {
    if (!needsRebuild()) return;
    db.exec(`
      CREATE TABLE counting_milestone_rewards_next (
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
      INSERT INTO counting_milestone_rewards_next
        (guild_id, channel_id, milestone, user_id, reward_json, result_json, status, created_at, granted_at, notice_sent_at)
        SELECT guild_id, channel_id, milestone, user_id, reward_json, result_json, status, created_at, granted_at, notice_sent_at
        FROM counting_milestone_rewards;
      DROP TABLE counting_milestone_rewards;
      ALTER TABLE counting_milestone_rewards_next RENAME TO counting_milestone_rewards;
    `);
  }).immediate();
}
