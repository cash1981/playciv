/**
 * Hut token deck in print order, with copy counts.
 */

export interface CountedCardSpec {
  readonly name: string
  readonly count: number
}

export const HUTS: readonly CountedCardSpec[] = [
  { name: 'City-state', count: 2 },
  { name: 'Friendly Barbarian', count: 2 },
  { name: 'Incense', count: 6 },
  { name: 'Iron', count: 3 },
  { name: 'Native Art (3)', count: 1 },
  { name: 'Silk', count: 6 },
  { name: 'Spy', count: 6 },
  { name: 'Teacher', count: 1 },
  { name: 'Uranium', count: 1 },
  { name: 'Wheat', count: 7 },
]
