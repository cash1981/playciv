-- Issue #402: house rules. Text the creator attaches to a game, chosen from an
-- admin-managed catalog or written by hand. They have no effect in the engine.
--
-- The catalog is what creators pick from. `use_count` is the number of games
-- created with the rule, kept in step by the batch that creates the game.
CREATE TABLE house_rule_catalog (
  id          TEXT    PRIMARY KEY,
  title       TEXT    NOT NULL,
  description TEXT    NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  position    INTEGER NOT NULL,
  use_count   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL
);

-- One row per rule per game, kept as typed so a later pass (a language model)
-- can group similar wordings. `normalized_key` is the lowercased, trimmed,
-- whitespace-collapsed title and description joined by a newline; `cluster_id`
-- stays NULL until that pass fills it. No foreign key to `game`: the record
-- outlives a deleted game, which is the point of keeping it.
CREATE TABLE house_rule_use (
  game_id        TEXT    NOT NULL,
  position       INTEGER NOT NULL,
  catalog_id     TEXT,
  title          TEXT    NOT NULL,
  description    TEXT    NOT NULL,
  normalized_key TEXT    NOT NULL,
  cluster_id     TEXT,
  created_at     TEXT    NOT NULL,
  PRIMARY KEY (game_id, position)
);
CREATE INDEX house_rule_use_key ON house_rule_use (normalized_key);

INSERT INTO house_rule_catalog (id, title, description, enabled, position, use_count, created_at) VALUES
  ('hr-no-tile-13', 'No Tile 13', 'Tile 13 is banned and is not used on the map.', 1, 1, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-no-relics', 'No Relics', 'Map tiles with relics are not used.', 1, 2, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-city-next-to-city-state', 'City next to city state', 'A city may be built next to a city state. The city state is then disbanded in exchange for 3 culture.', 1, 3, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-advanced-variant', 'Advanced Variant', 'Play with the full advanced variant rules from the Civilization FAQ v2.0: https://playciv.app/help/Civilization%20FAQ_v2.0.pdf', 1, 4, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-egypt-wonder', 'Egypt Wonder', 'Egypt''s starting wonder cannot be made obsolete by Monarchy.', 1, 5, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-nerf-spain', 'Nerf Spain', 'Spain only gets its free buildings in its capital.', 1, 6, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-no-marie-curie', 'No Marie Curie', 'The Great Person Marie Curie is removed from the game.', 1, 7, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-free-building', 'Free building', 'When a player learns a tech that grants a building without a star, that building is built for free.', 1, 8, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-boost-economic-victory', 'Boost economic victory', 'Taking or discarding a coin costs 2 loot, which makes an economic victory a little easier.', 1, 9, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-nerf-arabs', 'Nerf Arabs', 'The Arabs start with 2 optional resources from the market instead of 4.', 1, 10, 0, '2026-12-17T00:00:00.000Z'),
  ('hr-indian-starting-tech', 'Indian starting tech', 'India starts with Mysticism instead of Agriculture, but they have Metropolis.', 1, 11, 0, '2026-12-17T00:00:00.000Z');
