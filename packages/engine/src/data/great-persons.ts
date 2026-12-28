/**
 * Great Persons in print order, with their tile type and printed card text.
 * English timing prefixes in `description` are parsed by `card-timing.ts`.
 */

export interface GreatPersonReference {
  readonly name: string
  readonly type: string
  readonly description: string
}

export const GREAT_PERSONS: readonly GreatPersonReference[] = [
  {
    name: 'Akira Kurosawa',
    type: 'Artist or Thinker',
    description: 'City Management: Each time another player devotes a city to the arts, you gain 1 culture.',
  },
  {
    name: 'Frida Kahlo',
    type: 'Artist or Thinker',
    description: "Any Time: You may discard this card to discard any culture events you don't want and then draw enough culture events to fill your hand. Draw from the culture deck for the area on the culture track that your culture marker is in.",
  },
  {
    name: 'Jerry Garcia',
    type: 'Artist or Thinker',
    description: "City Management: As your capital's city action, you may discard this card to devote all of your cities to the arts. This action cannot be canceled and your other cities may still take their actions.",
  },
  {
    name: 'Mark Twain',
    type: 'Artist or Thinker',
    description: 'Any Time: You may discard this card to cancel a city action, a resource ability, or a culture event. If you cancel a resource ability, the resources used to pay for it are lost.',
  },
  {
    name: 'Michelangelo',
    type: 'Artist or Thinker',
    description: 'City Management: You may discard this card to build a wonder for 5 hammers less than its normal cost. This stacks with other discounts.',
  },
  {
    name: 'Valmiki',
    type: 'Artist or Thinker',
    description: 'Your culture hand size is increased by 2.',
  },
  {
    name: 'William Shakespeare',
    type: 'Artist or Thinker',
    description: "Any Time: When advancing on the culture track, you may skip any space that contains another player's marker. Only pay the cost and receive the reward for the space you land in.",
  },
  {
    name: 'Ada Lovelace',
    type: 'Builder or Inventor',
    description: 'City Management: You may discard this card to take an extra city action with one of your cities. This action cannot be canceled. You may use this to take an action with your capital during anarchy.',
  },
  {
    name: 'Archimedes',
    type: 'Builder or Inventor',
    description: 'Any Time: Gain 3 culture each time you research a tech that no other player knows or is researching that turn.',
  },
  {
    name: 'Frank Lloyd Wright',
    type: 'Builder or Inventor',
    description: 'City Management: You may discard this card to gain both trade and culture equal to the total number of buildings in all your cities.',
  },
  {
    name: 'Henry Ford',
    type: 'Builder or Inventor',
    description: 'Your travel speed is increased by 1.',
  },
  {
    name: 'Nikola Tesla',
    type: 'Builder or Inventor',
    description: 'Research: You may discard this card when adding a tech of level II, III, or IV to your tech pyramid to place it one level lower in the pyramid than normal.',
  },
  {
    name: 'Orville Wright',
    type: 'Builder or Inventor',
    description: "Start of Turn: You may discard this card to build one aircraft unit for free, even if you haven't unlocked aircraft units.",
  },
  {
    name: 'Thomas Edison',
    type: 'Builder or Inventor',
    description: 'Start of Turn: You may discard this card to choose a tech that another player has learned and research it for free.',
  },
  {
    name: 'Georgy Zhukov',
    type: 'General',
    description: 'Battle: Each time one of your units is killed during a battle, deal 1 wound to an enemy unit of your choice.',
  },
  {
    name: 'Gustavus Adolphus',
    type: 'General',
    description: 'Battle: You may discard this card at the start of a battle to kill all units in your battle force (they cannot be saved) and build an equal number of unlocked units for free, immediately adding them to your battle force.',
  },
  {
    name: 'Hannibal',
    type: 'General',
    description: 'City Management: You may discard this card to choose a square. Move any or all of your figures in that square to any other square on the map containing at least on of your figures. You may not exceed your stacking limit.',
  },
  {
    name: 'Joan of Arc',
    type: 'General',
    description: 'Battle: You may discard this card at the start of a battle in which you are the defender to increase your combat bonus by an amount equal to your unspent culture. This lasts until the end of the battle.',
  },
  {
    name: 'Khalid ibn al-Walid',
    type: 'General',
    description: 'Start of Any Phase: You may discard this card to become the first player and place the first player marker in front of you. Next turn, the marker passes clockwise from you.',
  },
  {
    name: 'Leonidas',
    type: 'General',
    description: 'Battle: Each time you start a battle as defender with fewer units in your battle force than your opponent, your combat bonus is increased by 8 until the end of the battle.',
  },
  {
    name: 'Sun Tzu',
    type: 'General',
    description: 'Battle: Once per battle, you may spend 3 trade to pass your turn instead of playing a unit.',
  },
  {
    name: 'Dr. Martin Luther King',
    type: 'Humanitarian',
    description: "Your city actions can't be canceled. In addition, you are immune to anarchy.",
  },
  {
    name: 'Florence Nightingale',
    type: 'Humanitarian',
    description: 'Battle: You may discard this card to save all of your killed units after a battle, returning them to your standing forces.',
  },
  {
    name: 'Jacques Cousteau',
    type: 'Humanitarian',
    description: 'Start of Turn: You may discard this card to build up to 3 Harbors in your cities for free, even if you have not unlocked Harbors.',
  },
  {
    name: 'Jim Henson',
    type: 'Humanitarian',
    description: 'City Management: Each time you build a wonder, place a wound marker on this card.\nStart of Turn: Gain culture and trade equal to the number of wound markers on this card.',
  },
  {
    name: 'Mother Teresa',
    type: 'Humanitarian',
    description: "Start of Turn: Once per turn, you may give one of your coin tokens to another player, placing it on that player's civilization sheet. If you do so, advance one space on the culture track for free.",
  },
  {
    name: 'St. Francis of Assisi',
    type: 'Humanitarian',
    description: 'City Management: You may discard this card to gain 3 culture for every unbuilt army figure you have.',
  },
  {
    name: 'Susan B. Anthony',
    type: 'Humanitarian',
    description: 'All of your cities produce +2 hammers.',
  },
  {
    name: 'A. P. Giannini',
    type: 'Merchant or Explorer',
    description: 'Start of Turn: Each time you invest a coin, build an unlocked building in one of your cities for free.',
  },
  {
    name: 'Adam Smith',
    type: 'Merchant or Explorer',
    description: '+1 coin.',
  },
  {
    name: 'Andrew Carnegie',
    type: 'Merchant or Explorer',
    description: 'City Management: You may discard this card to advance one space on the culture track for free for every 3 coins you have.',
  },
  {
    name: 'Captain James Cook',
    type: 'Merchant or Explorer',
    description: 'Movement: You may discard this card to double your travel speed until the end of the turn.',
  },
  {
    name: "Lorenzo de' Medici",
    type: 'Merchant or Explorer',
    description: 'Start of Turn: Gain 1 culture for every 3 coins you have.',
  },
  {
    name: 'Marco Polo',
    type: 'Merchant or Explorer',
    description: 'Any Time: You may discard this card to gain 27 trade.',
  },
  {
    name: 'Zheng He',
    type: 'Merchant or Explorer',
    description: 'Any Time: You may discard this card to look under every hut and village token on the map and/or owned by other players.',
  },
  {
    name: 'Alan Turing',
    type: 'Scientist',
    description: 'Start of Turn: Gain 1 trade and 1 culture for every 2 unbuilt army figures you have.',
  },
  {
    name: 'Albert Einstein',
    type: 'Scientist',
    description: 'City Management: You may discard this card to spend any amount of trade to gain an equal amount of culture or spend any amount of unspent culture to gain an equal amount of trade.',
  },
  {
    name: 'Charles Darwin',
    type: 'Scientist',
    description: 'City Management: Once per turn, when you devote a city to the arts, you may change all of the culture produced by the city into trade on a 1-for-1 basis.',
  },
  {
    name: 'Galileo Galilei',
    type: 'Scientist',
    description: 'City Management: You may discard this card to choose a square on the outer edge of the map. Move your figures in that square to any empty square on the outer edge of the map. They cannot move again this turn.',
  },
  {
    name: 'Louis Pasteur',
    type: 'Scientist',
    description: 'Your stacking limit is increased by 1.',
  },
  {
    name: 'Marie Curie',
    type: 'Scientist',
    description: 'Any Time: You may discard this card when you would spend a uranium to spend a different resource instead.',
  },
  {
    name: 'Sir Isaac Newton',
    type: 'Scientist',
    description: 'Research: Before researching, you may place this card facedown in your tech pyramid as a blank tech card of level IV or less. It remains in your tech pyramid for the rest of the game, even if Newton dies.',
  },
]
