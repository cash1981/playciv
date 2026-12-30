/**
 * Hut token deck in print order, with copy counts and rulebook descriptions
 * (Base p. 20, Fame and Fortune p. 7, Wisdom and Warfare p. 12).
 */

export interface CountedCardSpec {
  readonly name: string
  readonly count: number
  readonly description: string
}

export const RESOURCE_DESCRIPTION =
  'Resource token. Place facedown on your civilization sheet and spend like a market resource, then discard.'

export const CITY_STATE_DESCRIPTION =
  'Draw the top city-state marker and place it on the square the hut or village was on.'

export const HUTS: readonly CountedCardSpec[] = [
  { name: 'City-state', count: 2, description: CITY_STATE_DESCRIPTION },
  {
    name: 'Friendly Barbarian',
    count: 2,
    description:
      'Immediately reveal and discard this marker, then either build one unlocked unit for free and add it to your standing forces, or build a figure for free and place it in the square where this marker was found (within your stacking limit).',
  },
  { name: 'Incense', count: 6, description: RESOURCE_DESCRIPTION },
  { name: 'Iron', count: 3, description: RESOURCE_DESCRIPTION },
  {
    name: 'Native Art (3)',
    count: 1,
    description: 'Immediately reveal and discard this marker, then gain 3 culture tokens.',
  },
  { name: 'Silk', count: 6, description: RESOURCE_DESCRIPTION },
  { name: 'Spy', count: 6, description: RESOURCE_DESCRIPTION },
  {
    name: 'Teacher',
    count: 1,
    description: 'Keep this marker. Reveal and discard it during the Start of Turn Phase to learn a level I tech for free.',
  },
  { name: 'Uranium', count: 1, description: RESOURCE_DESCRIPTION },
  { name: 'Wheat', count: 7, description: RESOURCE_DESCRIPTION },
]
