/**
 * Typed game data modules for *Fame and Fortune* and *Wisdom and Warfare*.
 * Replaces the legacy `gamedata-faf-waw.json` spreadsheet dump.
 */

import { CITY_STATES } from './city-states.js'
import type { CityStateDefinition } from './city-states.js'
import { CIVS } from './civs.js'
import type { CivDefinition } from './civs.js'
import { CULTURE_CARDS } from './culture-cards.js'
import type { CultureEventReference } from './culture-cards.js'
import { GREAT_PERSONS } from './great-persons.js'
import type { GreatPersonReference } from './great-persons.js'
import { HUTS } from './huts.js'
import type { CountedCardSpec } from './huts.js'
import { SOCIAL_POLICIES } from './social-policies.js'
import type { SocialPolicyDefinition } from './social-policies.js'
import { TECHS } from './techs.js'
import type { TechDefinition } from './techs.js'
import { TILES } from './tiles.js'
import { AIRCRAFT_CARDS, ARTILLERY_CARDS, INFANTRY_CARDS, MOUNTED_CARDS } from './units.js'
import type { UnitCardSpec } from './units.js'
import { VILLAGES } from './villages.js'
import { WONDERS } from './wonders.js'
import type { WonderDefinition } from './wonders.js'

export interface GameData {
  readonly civs: readonly CivDefinition[]
  readonly cultureCards: readonly CultureEventReference[]
  readonly greatPersons: readonly GreatPersonReference[]
  readonly huts: readonly CountedCardSpec[]
  readonly villages: readonly CountedCardSpec[]
  readonly tiles: readonly string[]
  readonly cityStates: readonly CityStateDefinition[]
  readonly wonders: readonly WonderDefinition[]
  readonly infantry: readonly UnitCardSpec[]
  readonly artillery: readonly UnitCardSpec[]
  readonly mounted: readonly UnitCardSpec[]
  readonly aircraft: readonly UnitCardSpec[]
  readonly techs: readonly TechDefinition[]
  readonly socialPolicies: readonly SocialPolicyDefinition[]
}

export const WAW_GAME_DATA: GameData = {
  civs: CIVS,
  cultureCards: CULTURE_CARDS,
  greatPersons: GREAT_PERSONS,
  huts: HUTS,
  villages: VILLAGES,
  tiles: TILES,
  cityStates: CITY_STATES,
  wonders: WONDERS,
  infantry: INFANTRY_CARDS,
  artillery: ARTILLERY_CARDS,
  mounted: MOUNTED_CARDS,
  aircraft: AIRCRAFT_CARDS,
  techs: TECHS,
  socialPolicies: SOCIAL_POLICIES,
}
