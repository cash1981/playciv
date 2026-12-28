/**
 * Village token deck in print order, with copy counts and rulebook descriptions
 * (Base p. 20, Fame and Fortune p. 7, Wisdom and Warfare p. 12).
 */

import { CITY_STATE_DESCRIPTION, RESOURCE_DESCRIPTION } from './huts.js'
import type { CountedCardSpec } from './huts.js'

export const VILLAGES: readonly CountedCardSpec[] = [
  { name: 'City-state', count: 3, description: CITY_STATE_DESCRIPTION },
  {
    name: 'Friendly Workers',
    count: 1,
    description:
      'Reveal and discard this marker during City Management to have one of your cities produce an extra 4 hammers that turn.',
  },
  {
    name: 'Great person',
    count: 2,
    description: 'Discard this marker and gain a random great person.',
  },
  { name: 'Iron', count: 3, description: RESOURCE_DESCRIPTION },
  {
    name: 'Native Art (6)',
    count: 1,
    description: 'Immediately reveal and discard this marker, then gain 6 culture tokens.',
  },
  { name: 'Spy', count: 4, description: RESOURCE_DESCRIPTION },
  { name: 'Uranium', count: 4, description: RESOURCE_DESCRIPTION },
  {
    name: 'Wealth',
    count: 2,
    description: 'Immediately reveal and discard this marker, then gain one coin token, placing it on your civilization sheet.',
  },
]
