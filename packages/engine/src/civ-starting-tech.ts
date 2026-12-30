/**
 * The level a civ's printed starting tech sits on ("Starting Tech: Democracy (2nd level)" on the civ tile).
 * `CivItem.startingTech.level` is always 1 (the reader sets it so), so the real level is looked up by the tech's
 * name in `src/data/techs.ts`.
 */

import { TECHS } from './data/techs.js'
import type { CivItem } from './item.js'

const levelByName = new Map<string, number>(TECHS.map((tech) => [tech.name, tech.level]))

/**
 * The level the game data gives a tech in `TECHS` (`src/data/techs.ts`), or `undefined` when unknown. A civ's starting tech sits in the
 * player's list with level 1 whatever its card says (Russians: Communism, a level III tech), so a rule about the level of a tech
 * reads it here by name, not from the item.
 */
export function printedTechLevel(name: string): number | undefined {
  return levelByName.get(name)
}

const SUFFIX = ['th', 'st', 'nd', 'rd'] as const

/** "1st", "2nd", "3rd", "4th" ... */
function ordinal(n: number): string {
  return `${n}${n >= 1 && n <= 3 ? SUFFIX[n] : 'th'}`
}

/** "Democracy (2nd level)"; just the name when the tech is not listed in `TECHS`. */
export function startingTechLabel(civ: CivItem): string {
  const name = civ.startingTech.name
  const level = levelByName.get(name)
  return level === undefined ? name : `${name} (${ordinal(level)} level)`
}
