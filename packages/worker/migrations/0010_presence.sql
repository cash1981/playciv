-- Who has the site open (issue #473): one row per player, overwritten by each heartbeat.
CREATE TABLE presence (
  player_id  TEXT PRIMARY KEY,
  seen_at_ms INTEGER NOT NULL,
  place      TEXT NOT NULL
);

CREATE INDEX presence_seen ON presence (seen_at_ms);

-- The front page asks for the live games often: the index answers without reading the state of every active game.
CREATE INDEX game_live ON game (active, json_extract(state, '$.live'));
