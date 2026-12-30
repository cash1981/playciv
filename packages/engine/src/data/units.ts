/**
 * Level 0 unit card decks (attack, health and copy count in print order).
 * Upgraded unit stats are not stored here because every unit item starts at level 0.
 */

export interface UnitCardSpec {
  readonly attack: number
  readonly health: number
  readonly count: number
}

export const INFANTRY_CARDS: readonly UnitCardSpec[] = [
  { attack: 1, health: 3, count: 5 },
  { attack: 2, health: 2, count: 5 },
  { attack: 3, health: 1, count: 5 },
]

export const ARTILLERY_CARDS: readonly UnitCardSpec[] = [
  { attack: 1, health: 3, count: 5 },
  { attack: 2, health: 2, count: 5 },
  { attack: 3, health: 1, count: 5 },
]

export const MOUNTED_CARDS: readonly UnitCardSpec[] = [
  { attack: 1, health: 3, count: 5 },
  { attack: 2, health: 2, count: 5 },
  { attack: 3, health: 1, count: 5 },
]

export const AIRCRAFT_CARDS: readonly UnitCardSpec[] = [
  { attack: 5, health: 7, count: 2 },
  { attack: 6, health: 6, count: 4 },
  { attack: 7, health: 5, count: 2 },
]
