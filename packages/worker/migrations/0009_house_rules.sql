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
  created_at  TEXT    NOT NULL,
  -- Same key as house_rule_use.normalized_key; UNIQUE so two requests cannot both add the same text.
  normalized_key TEXT NOT NULL UNIQUE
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

INSERT INTO house_rule_catalog (id, title, description, enabled, position, use_count, created_at, normalized_key) VALUES
  ('hr-no-tile-13', 'No Tile 13', 'Tile 13 is banned and is not used on the map.', 1, 1, 0, '2026-12-17T00:00:00.000Z', 'no tile 13' || char(10) || 'tile 13 is banned and is not used on the map.'),
  ('hr-no-relics', 'No Relics', 'Map tiles with relics are not used.', 1, 2, 0, '2026-12-17T00:00:00.000Z', 'no relics' || char(10) || 'map tiles with relics are not used.'),
  ('hr-city-next-to-city-state', 'City next to city state', 'A city may be built next to a city state. The city state is then disbanded in exchange for 3 culture.', 1, 3, 0, '2026-12-17T00:00:00.000Z', 'city next to city state' || char(10) || 'a city may be built next to a city state. the city state is then disbanded in exchange for 3 culture.'),
  ('hr-advanced-variant', 'Advanced Variant', 'Play with the full advanced variant rules from the Civilization FAQ v2.0: https://playciv.app/help/Civilization%20FAQ_v2.0.pdf', 1, 4, 0, '2026-12-17T00:00:00.000Z', 'advanced variant' || char(10) || 'play with the full advanced variant rules from the civilization faq v2.0: https://playciv.app/help/civilization%20faq_v2.0.pdf'),
  ('hr-egypt-wonder', 'Egypt Wonder', 'Egypt''s starting wonder cannot be made obsolete by Monarchy.', 1, 5, 0, '2026-12-17T00:00:00.000Z', 'egypt wonder' || char(10) || 'egypt''s starting wonder cannot be made obsolete by monarchy.'),
  ('hr-nerf-spain', 'Nerf Spain', 'Spain only gets its free buildings in its capital.', 1, 6, 0, '2026-12-17T00:00:00.000Z', 'nerf spain' || char(10) || 'spain only gets its free buildings in its capital.'),
  ('hr-no-marie-curie', 'No Marie Curie', 'The Great Person Marie Curie is removed from the game.', 1, 7, 0, '2026-12-17T00:00:00.000Z', 'no marie curie' || char(10) || 'the great person marie curie is removed from the game.'),
  ('hr-free-building', 'Free building', 'When a player learns a tech that grants a building without a star, that building is built for free.', 1, 8, 0, '2026-12-17T00:00:00.000Z', 'free building' || char(10) || 'when a player learns a tech that grants a building without a star, that building is built for free.'),
  ('hr-boost-economic-victory', 'Boost economic victory', 'Taking or discarding a coin costs 2 loot, which makes an economic victory a little easier.', 1, 9, 0, '2026-12-17T00:00:00.000Z', 'boost economic victory' || char(10) || 'taking or discarding a coin costs 2 loot, which makes an economic victory a little easier.'),
  ('hr-nerf-arabs', 'Nerf Arabs', 'The Arabs start with 2 optional resources from the market instead of 4.', 1, 10, 0, '2026-12-17T00:00:00.000Z', 'nerf arabs' || char(10) || 'the arabs start with 2 optional resources from the market instead of 4.'),
  ('hr-indian-starting-tech', 'Indian starting tech', 'India starts with Mysticism instead of Agriculture, but they have Metropolis.', 1, 11, 0, '2026-12-17T00:00:00.000Z', 'indian starting tech' || char(10) || 'india starts with mysticism instead of agriculture, but they have metropolis.');
