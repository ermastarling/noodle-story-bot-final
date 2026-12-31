export function ensureRuntimeSchemaColumns(db) {
  const additions = [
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
}
