-- What live games have said about their players (issue #473): the reputation score is worked out from these, so a
-- mistake is corrected by removing a row.
CREATE TABLE reputation_event (
  id        TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  game_id   TEXT NOT NULL,
  game_name TEXT NOT NULL,
  kind      TEXT NOT NULL,
  at        TEXT NOT NULL
);

CREATE INDEX reputation_event_player ON reputation_event (player_id);
