/**
 * Unique culture event cards across stages I–III in print order, with the
 * number of copies in the full deck. English timing prefixes in `description`
 * are parsed by `card-timing.ts`.
 */

export type CultureEventStage = 1 | 2 | 3

export interface CultureEventReference {
  readonly stage: CultureEventStage
  readonly name: string
  readonly description: string
  readonly count: number
}

export const CULTURE_CARDS: readonly CultureEventReference[] = [
  {
    stage: 1,
    name: 'A Gift from Afar',
    description: 'Any Time: Play this card as one of the following resources. Then, choose another player. That player adds a coin token to his civilization sheet. (Iron, Wheat, Spy, Silk)',
    count: 3,
  },
  {
    stage: 1,
    name: 'Barbarian Encampment',
    description: 'Start of Turn : Choose an empty square not in the outskirts of a city. Place a village token on that square.',
    count: 2,
  },
  {
    stage: 1,
    name: 'Bread and Circuses',
    description: 'Any Time: Cancel a culture event targeting you, one of your figures, or any square or building in one of your cities.',
    count: 2,
  },
  {
    stage: 1,
    name: 'Counterfeiters',
    description: 'Start of Turn: Choose another player. That player must discard one coin token of your choice. This cannot affect investments.',
    count: 2,
  },
  {
    stage: 1,
    name: 'Defection',
    description: "Movement: Choose a figure within 4 squares (no diagonals) of one of your figures or cities. Kill the chosen figure. This may interrupt a figure's movement.",
    count: 2,
  },
  {
    stage: 1,
    name: 'Disoriented',
    description: 'City Management: Choose a square. Move all figures belonging to another player in that square up to two squares as a group (no diagonals or crossing water). Figures cannot be forced to start a battle.',
    count: 1,
  },
  {
    stage: 1,
    name: 'Drought',
    description: 'Start of Turn: Choose a non-mountain square that does not contain any buildings or wonders. Place a disaster token on that square, desert side up. That square is a desert square for the rest of the game.',
    count: 2,
  },
  {
    stage: 1,
    name: 'Duty and Honor',
    description: 'Battle: Before drawing your battle force, build 1 unlocked unit for free.',
    count: 2,
  },
  {
    stage: 1,
    name: 'Exchange of Ideas',
    description: 'Start of Turn: Choose another player. Learn a level I tech of your choice belonging to that player for free. That player then learns a level I tech of their choice belonging to you for free.',
    count: 3,
  },
  {
    stage: 1,
    name: 'Migrants',
    description: 'City Management : Switch one of your social policies. / Movement : Move one of your figures up to 2 squares to an empty square.',
    count: 2,
  },
  {
    stage: 1,
    name: 'Sabotage',
    description: 'Start of Turn: Choose a building within 4 squares (no diagonals) of one of your figures or cities. Destroy the chosen building and return it to the market.',
    count: 2,
  },
  {
    stage: 1,
    name: 'The Citizens are Revolting!',
    description: "Start of Turn: Choose another player. That player's government changes to anarchy.",
    count: 1,
  },
  {
    stage: 1,
    name: 'We Love the Despot Day!',
    description: 'City Management: Choose one of your cities. It produces 4 extra hammers this turn.',
    count: 3,
  },
  {
    stage: 2,
    name: 'A Generous Gift',
    description: 'Any Time: Play this card as one of the following resources. (Iron, Wheat, Spy, Silk)',
    count: 3,
  },
  {
    stage: 2,
    name: 'Catastrophe',
    description: 'Start of Turn: Choose a building within 6 squares (no diagonals) of one of your figures or cities. Destroy the chosen building and return it to the market.',
    count: 1,
  },
  {
    stage: 2,
    name: 'Colonists',
    description: 'City Management : Switch up to 2 of social policies. / Movement : Move one of your figures up to 4 squares to an empty square.',
    count: 2,
  },
  {
    stage: 2,
    name: 'Deforestation',
    description: 'Start of Turn: Choose a forest square that does not contain any buildings or wonders. Place a disaster token on that square, grassland side up. That square is a grassland square for the rest of the game.',
    count: 2,
  },
  {
    stage: 2,
    name: 'Depression',
    description: 'Start of Turn: Choose up to 2 other players. Each player must discard 1 coin token of your choice. This cannot affect investments.',
    count: 1,
  },
  {
    stage: 2,
    name: 'Flooding',
    description: 'Start of Turn: Choose a non-mountain square that does not contain any figures or tokens. Place a disaster token on that square, water side up. That square is a water square for the rest of the game.',
    count: 1,
  },
  {
    stage: 2,
    name: 'Jousting Tourney',
    description: 'Any Time: Cancel a culture event.',
    count: 2,
  },
  {
    stage: 2,
    name: 'Knowledge Shared',
    description: 'Start of Turn: Choose another player. Learn a level I or II tech of your choice belonging to that player for free. That player then learns a level I or II tech of their choice belonging to you for free.',
    count: 3,
  },
  {
    stage: 2,
    name: 'Lost',
    description: 'City Management: Choose a square. Move all figures belonging to another player in that square up to three squares as a group (no diagonals or crossing water). Figures cannot be forced to start a battle.',
    count: 1,
  },
  {
    stage: 2,
    name: 'Mass Defection',
    description: "Movement: Choose a square within 6 squares (no diagonals) of one of your figures or cities. Kill a great person or up to 2 figures in the chosen square. This may interrupt a figure's movement.",
    count: 2,
  },
  {
    stage: 2,
    name: 'Nationalism',
    description: 'Battle: Before drawing your battle force, build up to 2 unlocked units for free.',
    count: 2,
  },
  {
    stage: 2,
    name: 'Roaming Horde',
    description: 'Movement : Choose an army figure or city token within four squares (no diagonals) of a village token or revealed village icon. That figure or city is immediately attacked by rank II barbarians.',
    count: 2,
  },
  {
    stage: 2,
    name: 'The Citizens are Revolting II!',
    description: "Start of Turn: Choose another player. That player's government changes to anarchy.",
    count: 1,
  },
  {
    stage: 2,
    name: 'We Love the Queen Day!',
    description: 'City Management: Choose one of your cities. It produces 6 extra hammers this turn.',
    count: 2,
  },
  {
    stage: 3,
    name: 'A Princely Gift',
    description: 'Any Time: Play this card as one of the following resources. (Iron, Uranium, Spy, Wheat, Silk)',
    count: 2,
  },
  {
    stage: 3,
    name: 'Bank Scandal',
    description: 'Start of Turn: Every player except you must discard 1 coin token of your choice. This cannot affect investments.',
    count: 1,
  },
  {
    stage: 3,
    name: 'Disaster',
    description: 'Start of Turn: Destroy up to two buildings of your choice belonging to any other player or players and retun the destroyed buildings to the market.',
    count: 1,
  },
  {
    stage: 3,
    name: 'Immigrants',
    description: 'City Management : Switch up to 3 of your social policies. / Movement : Move one of your figures up to 6 squares to an empty square.',
    count: 2,
  },
  {
    stage: 3,
    name: 'Out of Position',
    description: 'City Management: Choose a square. Move all figures belonging to another player in that square up to four squares as a group (no diagonals or crossing water). Figures cannot be forced to start a battle.',
    count: 1,
  },
  {
    stage: 3,
    name: 'Patriotism',
    description: 'Battle: Before drawing your battle force, build up to 3 unlocked units for free.',
    count: 1,
  },
  {
    stage: 3,
    name: 'Primetime TV',
    description: 'Any Time: Cancel a culture event or a resource ability. If canceling a resource ability, the resources spent to activate the ability are lost.',
    count: 2,
  },
  {
    stage: 3,
    name: 'Supply Drop',
    description: 'Start of Turn : Gain 7 trades. / City Management : Take an additional action with one of your non-capital cities.',
    count: 2,
  },
  {
    stage: 3,
    name: 'Think Tank',
    description: 'Start of Turn: Choose another player. Learn a level III or less tech of your choice belonging to that player for free. That player then learns a level III or less tech of their choice belonging to you for free.',
    count: 2,
  },
  {
    stage: 3,
    name: 'We Love the President Day!',
    description: 'City Management: Choose one of your cities. It produces 8 extra hammers this turn.',
    count: 1,
  },
  {
    stage: 3,
    name: 'Wholesale Defection',
    description: "Movement: Choose a square. Kill a great person or up to 2 figures in the chosen square. This may interrupt a figure's movement.",
    count: 2,
  },
]
