/**
 * Social policy cards in print order, with printed text and symmetric flipside pairing.
 */

export interface SocialPolicyDefinition {
  readonly name: string
  readonly description: string
  readonly flipside: string
}

export const SOCIAL_POLICIES: readonly SocialPolicyDefinition[] = [
  {
    name: 'Rationalism',
    description: 'Start of turn: Spend 6 trade to learn a level 1 tech. Start of turn: Spend 11 trade to learn a level 2 tech.',
    flipside: 'Patronage',
  },
  {
    name: 'Natural Religion',
    description: 'Each of your army figures has +1 travel speed when it is not moving as part of a group.',
    flipside: 'Organized Religion',
  },
  {
    // Intentional spelling: saved games, tests and itemImage() ('expansionsim.png') rely on it.
    name: 'Expansionism',
    description: 'Start of turn: Gain 1 trade for each of your cities and 1 trade for each of your city-states.',
    flipside: 'Urban Development',
  },
  {
    name: 'Pacifism',
    description: 'Your scouts can explore huts (but not villages). Start of turn: Gain 1 culture and 1 culture if you have a scout on the map.',
    flipside: 'Military Tradition',
  },
  {
    name: 'Patronage',
    description: 'Start of turn: Spend 1 culture to draw a culture event card of the level of your current position on the culture track.',
    flipside: 'Rationalism',
  },
  {
    name: 'Organized Religion',
    description: '+1 coin. Each time you gain a great person, draw an extra great person, keeping one and discarding the other.',
    flipside: 'Natural Religion',
  },
  {
    name: 'Urban Development',
    description: 'Each of your cities with at least 2 different building and/or wonder tiles in your outskirts produce an extra 3 production and generates an extra 2 culture when devotes to the arts.',
    flipside: 'Expansionism',
  },
  {
    name: 'Military Tradition',
    description: 'The first time you build and army each turn, build an unlocked military unit of your choice for free.',
    // Issue #175: fixed from old spreadsheet value 'Patronage' so both card faces match.
    flipside: 'Pacifism',
  },
]
