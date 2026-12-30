/**
 * Civilizations, their printed starting tech and ability text, in deck print order.
 */

export interface CivDefinition {
  readonly name: string
  readonly startingTech: string
  readonly description: string
}

export const CIVS: readonly CivDefinition[] = [
  {
    name: 'Americans',
    startingTech: 'Currency',
    description: 'The Americans start with a free random great person in their capital. Each time the Americans convert 3 trade into production, they receive 2 production instead of 1.',
  },
  {
    name: 'Arabs',
    startingTech: 'Mathematics',
    description: 'The Arabs start the game with one of each resource from the market. For each resource token the Arabs spend for any reason, they gain 1 culture. Each time the Arabs invest a coin, they advance once space up the culture track for free',
  },
  {
    name: 'Aztecs',
    startingTech: 'Irrigation',
    description: 'Each time the Aztecs win a battle, they gain 3 trade. After the Aztecs fight a battle, they gain 1 culture for each unit that was killed in the battle. Each time the Aztecs gain a great person, they may build 2 unlocked units of their choice for free.',
  },
  {
    name: 'Chinese',
    startingTech: 'Writing',
    description: 'The Chinese start with city walls in their capital. The Chinese gain 3 culture each time they explore a hut or conquer a village. The Chinese may save one of their killed unit after each battle, returning it to their standing force',
  },
  {
    name: 'Egyptians',
    startingTech: 'Construction',
    description: 'The Egyptians start with a free random ancient wonder in their capital. Once per turn, during City Management, the Egyptians may build an unlocked building for free by using an action.',
  },
  {
    name: 'England',
    startingTech: 'Navy',
    description: 'English armies may gather icons and resources as though they where scouts. English figures may cross water, but may not end their movement in it.',
  },
  {
    name: 'French',
    startingTech: 'Pottery',
    description: 'France start with +2 in combat bonus. The maximum number of social policies the French can adopt is increased by 1. The French starts with 1 extra social policy.',
  },
  {
    name: 'Germans',
    startingTech: 'Metalworking',
    description: 'The Germans start with 2 extra infantry units. After setup, each time the Germans research a tech that upgrades or unlocked a unit, they build one of that unit for free and gain one resource of their choice from the market.',
  },
  {
    name: 'Greeks',
    startingTech: 'Democracy',
    description: 'Each time the Greeks gain a great person, they draw one extra great person, keeping one and discarding the other. After the Greeks research or learn a tech, gain 1 culture for each player who does not currently know or is researching that tech',
  },
  {
    name: 'Indians',
    startingTech: 'Agriculture',
    description: 'The Indians start with a metropolis as their capital. When the Indians spend a resource, they may use it as incense, silk, iron or wheat. When the Indians devote a city to the arts, it produces 1 extra culture for each square containing a resource (silk, iron etc) in its outskirts.',
  },
  {
    name: 'Japanese',
    startingTech: 'Chivalry',
    description: 'Japanese infantry units have +1 in strength. The Japanese require 3 less trade to research new techs of any level.',
  },
  {
    name: 'Mongols',
    startingTech: 'Horseback Riding',
    description: 'The Mongols start with 2 extra mounted units. When attacking, if the Mongols gain loot, they gain 1 extra loot.',
  },
  {
    name: 'Romans',
    startingTech: 'Code of Laws',
    description: 'The Romans advance one space on the culture track for free each time they build a wonder or city, and each time they conquer a city or village.',
  },
  {
    name: 'Russians',
    startingTech: 'Communism',
    description: 'The Russians start with 2 armies, and their stacking limit is increased by 1. Once per turn, the Russians maybe move an army or scout into an enemy city and sacrifice that figure to research a tech known by that civilization for free. Armies sacrificed this way cannot be also attack.',
  },
  {
    name: 'Spanish',
    startingTech: 'Navigation',
    description: "The Spanish start with 2 scouts. The travel speed of the Spanish is increased by 1. When the Spanish discover an unexplored map tile, they may immediately build a basic (non-upgraded) building in any of their cities for free, even if they haven't unlocked that building.",
  },
  {
    name: 'Zulu',
    startingTech: 'Animal Husbandry',
    description: 'The Zulu start with 2 extra artillery units. Zulu armies explore barbarian villages without a battle. The Zulu may build cities adjacent to huts, if they do, they may immediately explore those huts.',
  },
]
