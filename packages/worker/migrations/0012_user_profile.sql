-- User profile fields (issue #124).
-- Nullable: NULL `name` defaults to the player's `username`, NULL `bio` means unset,
-- `avatar_updated_at` is set whenever a row exists in `player_avatar`, and
-- `notify_new_games` defaults to 0 (off) so nobody is mailed without opting in.
ALTER TABLE player ADD COLUMN name TEXT;
ALTER TABLE player ADD COLUMN bio TEXT;
ALTER TABLE player ADD COLUMN avatar_updated_at TEXT;
ALTER TABLE player ADD COLUMN notify_new_games INTEGER NOT NULL DEFAULT 0;

CREATE TABLE player_avatar (
  player_id    TEXT PRIMARY KEY REFERENCES player(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  data         TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
