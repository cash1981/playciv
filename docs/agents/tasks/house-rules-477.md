# Task: automate the predefined house rules (issue #477)

Eight catalog rules become enforced by the engine. Only games created after this
carry the automation; older games keep the rules as text.

## Rules

| Catalog id | Automation | Behavior |
| --- | --- | --- |
| `hr-no-tile-13` | `noTile13` | Exploration tile 13 is not in the deck. |
| `hr-no-relics` | `noRelics` | Tiles with a relic (15, 16, 17, 22, 23) are not in the deck. |
| `hr-city-next-to-city-state` | `cityNextToCityState` | A city may be founded next to city states; each is disbanded for 3 culture. Undo restores them. |
| `hr-nerf-spain` | `nerfSpain` | The Spanish free building only in the capital. |
| `hr-no-marie-curie` | `noMarieCurie` | Marie Curie is not in the game. |
| `hr-free-building` | `freeBuilding` | A tech learned (revealed) that unlocks a building without a star gives that building once, on a legal square chosen by the player. |
| `hr-nerf-arabs` | `nerfArabs` | The Arabs start with 2 random market resources instead of 4. |
| `hr-indian-starting-tech` | `indiaMysticism` | The Indians start with Mysticism; the metropolis stays. |

## Design

- The server stamps `automation` when a catalog rule with one of these ids is
  picked, and supplies the wording, so admin text cannot disagree with behavior.
  Admins can still disable and reorder these rules, not edit their text.
- Starting techs give no free building. A hidden tech gives none until revealed.
- A tech whose free building stands cannot be removed until that is undone.

## Done when

- Each rule has engine tests; server tests cover stamping and the admin lock.
- Picker, admin list and free-building panel work at phone width.
- decisions.md and limitations.md updated; full verification passes.
