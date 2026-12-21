-- Who has the site open (issue #473): one row per player, overwritten by each heartbeat.
CREATE TABLE presence (
  player_id  TEXT PRIMARY KEY,
  seen_at_ms INTEGER NOT NULL,
  place      TEXT NOT NULL
);

CREATE INDEX presence_seen ON presence (seen_at_ms);
