/**
 * The level a civ's printed starting tech sits on ("Starting Tech: Democracy (2nd level)" on the civ tile).
 * `CivItem.startingTech.level` is always 1 (the reader sets it so), so the real level is looked up by the tech's
 * name in the game data's tech sheets.
 */

import gamedataWaw from '../data/gamedata-faf-waw.json' with { type: 'json' }
import type { CivItem } from './item.js'

const TECH_SHEETS = ['Level 1 Tech', 'Level 2 Tech', 'Level 3 Tech', 'Level 4 Tech', 'Level 5 Tech'] as const

const sheets = (gamedataWaw as { sheets: Record<string, readonly (readonly string[])[]> }).sheets

const levelByName = new Map<string, number>()
TECH_SHEETS.forEach((sheet, i) => {
  for (const row of (sheets[sheet] ?? []).slice(1)) {
    const name = row[0]
    if (name !== undefined && name !== '' && !levelByName.has(name)) levelByName.set(name, i + 1)
  }
})

/**
 * The level the game data gives a tech, or `undefined` for a name that is in no level sheet. A civ's starting tech sits in the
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

/** "Democracy (2nd level)"; just the name when the tech is not in a level sheet. */
export function startingTechLabel(civ: CivItem): string {
  const name = civ.startingTech.name
  const level = levelByName.get(name)
  return level === undefined ? name : `${name} (${ordinal(level)} level)`
}
