/**
 * Builds a game's shuffled decks and reference lists from typed game data
 * modules under `src/data/`.
 */

import type { CultureEventReference, CultureEventStage } from './data/culture-cards.js'
import type { GreatPersonReference } from './data/great-persons.js'
import type { GameData } from './data/index.js'
import type { UnitCardSpec } from './data/units.js'
import type {
  AircraftItem,
  ArtilleryItem,
  CitystateItem,
  CivItem,
  CultureIItem,
  CultureIIItem,
  CultureIIIItem,
  GreatPersonItem,
  HutItem,
  InfantryItem,
  Item,
  MountedItem,
  SocialPolicyItem,
  TechItem,
  TileItem,
  UnitItem,
  VillageItem,
  WonderItem,
} from './item.js'
import { LEVEL_1 } from './item.js'
import type { Rng } from './random.js'
import { nextId, shuffle } from './random.js'

export type { CultureEventReference, CultureEventStage, GameData, GreatPersonReference }

/** One wonder's name, era and printed text, independent of any game's deck. */
export interface WonderReference {
  readonly name: string
  readonly description: string | null
  readonly type: WonderItem['type']
}

/** One unique hut or village token's name, copy count, rule text and image filename. */
export interface HutVillageReference {
  readonly name: string
  readonly count: number
  readonly description: string
  readonly image: string
}

/** One city-state tile's printed bonus and image filename. */
export interface CityStateReference {
  readonly name: string
  readonly image: string
}

/**
 * Builds items and hands out ids and itemNumbers. `itemNumber` is a running
 * number with a random start offset per game, as in Java
 * (`RandomUtils.nextInt(1, 20)`), so the number does not give the card away.
 */
class ItemBuilder {
  private rng: Rng
  private counter: number

  constructor(rng: Rng, startCounter: number) {
    this.rng = rng
    this.counter = startCounter
  }

  /** Java: `itemCounter.incrementAndGet()`. */
  nextItemNumber(): number {
    this.counter += 1
    return this.counter
  }

  nextId(): string {
    const [id, rng] = nextId(this.rng)
    this.rng = rng
    return id
  }

  shuffle<T>(items: readonly T[]): T[] {
    const [shuffled, rng] = shuffle(items, this.rng)
    this.rng = rng
    return shuffled
  }

  get state(): readonly [rng: Rng, counter: number] {
    return [this.rng, this.counter]
  }
}

/** Everything read out of the game data, shuffled. */
export interface Deck {
  readonly civs: readonly CivItem[]
  readonly cultureI: readonly CultureIItem[]
  readonly cultureII: readonly CultureIIItem[]
  readonly cultureIII: readonly CultureIIIItem[]
  readonly greatPersons: readonly GreatPersonItem[]
  readonly huts: readonly HutItem[]
  readonly villages: readonly VillageItem[]
  readonly tiles: readonly TileItem[]
  readonly cityStates: readonly CitystateItem[]
  readonly ancientWonders: readonly WonderItem[]
  readonly medievalWonders: readonly WonderItem[]
  readonly modernWonders: readonly WonderItem[]
  readonly infantry: readonly InfantryItem[]
  readonly artillery: readonly ArtilleryItem[]
  readonly mounted: readonly MountedItem[]
  readonly aircraft: readonly AircraftItem[]
  readonly techs: readonly TechItem[]
  readonly socialPolicies: readonly SocialPolicyItem[]
  readonly rng: Rng
  readonly itemCounter: number
}

const TECH_SHEET_BY_LEVEL = {
  1: 'LEVEL_1_TECH',
  2: 'LEVEL_2_TECH',
  3: 'LEVEL_3_TECH',
  4: 'LEVEL_4_TECH',
  5: 'LEVEL_5_TECH',
} as const

/** Java: `Tech.getSheetName()` — the sheet name follows from the level. */
export function techSheetName(level: 1 | 2 | 3 | 4 | 5): TechItem['sheetName'] {
  return TECH_SHEET_BY_LEVEL[level]
}

const WONDER_SHEET_NAME: Readonly<Record<WonderItem['type'], WonderItem['sheetName']>> = {
  Ancient: 'ANCIENT_WONDERS',
  Medieval: 'MEDIEVAL_WONDERS',
  Modern: 'MODERN_WONDERS',
}

function expand<T extends { readonly count: number }>(specs: readonly T[]): T[] {
  return specs.flatMap((spec) => Array.from({ length: spec.count }, () => spec))
}

export function readDeck(data: GameData, rng: Rng, startCounter: number): Deck {
  const build = new ItemBuilder(rng, startCounter)

  const base = (sheetName: Item['sheetName'], description: string | null) => ({
    id: build.nextId(),
    itemNumber: 0,
    sheetName,
    description,
    used: false,
    // Every item starts hidden
    hidden: true,
    ownerId: null,
  })

  // Deck order and shuffle order match the original port so seeded games stay identical.
  const civs = build.shuffle(
    data.civs.map((entry): CivItem => ({
      ...base('CIV', entry.description),
      sheetName: 'CIV',
      kind: 'civ',
      name: entry.name,
      type: null,
      // The starting tech gets its itemNumber here and is not overwritten later
      startingTech: {
        id: build.nextId(),
        itemNumber: build.nextItemNumber(),
        sheetName: techSheetName(LEVEL_1),
        kind: 'tech',
        name: entry.startingTech,
        type: null,
        description: null,
        level: LEVEL_1,
        used: false,
        hidden: true,
        ownerId: null,
      },
    })),
  )

  const cultureI = build.shuffle(
    expand(data.cultureCards.filter((card) => card.stage === 1)).map((card): CultureIItem => ({
      ...base('CULTURE_1', card.description),
      sheetName: 'CULTURE_1',
      kind: 'cultureI',
      name: card.name,
      type: null,
    })),
  )

  const cultureII = build.shuffle(
    expand(data.cultureCards.filter((card) => card.stage === 2)).map((card): CultureIIItem => ({
      ...base('CULTURE_2', card.description),
      sheetName: 'CULTURE_2',
      kind: 'cultureII',
      name: card.name,
      type: null,
    })),
  )

  const cultureIII = build.shuffle(
    expand(data.cultureCards.filter((card) => card.stage === 3)).map((card): CultureIIIItem => ({
      ...base('CULTURE_3', card.description),
      sheetName: 'CULTURE_3',
      kind: 'cultureIII',
      name: card.name,
      type: null,
    })),
  )

  const greatPersons = build.shuffle(
    data.greatPersons.map((entry): GreatPersonItem => ({
      ...base('GREAT_PERSON', entry.description),
      sheetName: 'GREAT_PERSON',
      kind: 'greatperson',
      name: entry.name,
      type: entry.type,
    })),
  )

  const huts = build.shuffle(
    expand(data.huts).map((entry): HutItem => ({
      ...base('HUTS', null),
      sheetName: 'HUTS',
      kind: 'hut',
      name: entry.name,
      type: null,
    })),
  )

  const villages = build.shuffle(
    expand(data.villages).map((entry): VillageItem => ({
      ...base('VILLAGES', null),
      sheetName: 'VILLAGES',
      kind: 'village',
      name: entry.name,
      type: null,
    })),
  )

  const tiles = build.shuffle(
    data.tiles.map((name): TileItem => ({
      ...base('TILES', null),
      sheetName: 'TILES',
      kind: 'tile',
      name,
      type: null,
    })),
  )

  const cityStates = build.shuffle(
    data.cityStates.map((entry): CitystateItem => ({
      ...base('CITY_STATES', entry.image),
      sheetName: 'CITY_STATES',
      kind: 'citystate',
      name: entry.name,
      type: null,
    })),
  )

  const readWondersByType = (type: WonderItem['type']): WonderItem[] => {
    const sheetName = WONDER_SHEET_NAME[type]
    return build.shuffle(
      data.wonders
        .filter((entry) => entry.type === type)
        .map((entry): WonderItem => ({
          ...base(sheetName, entry.description),
          sheetName,
          kind: 'wonder',
          name: entry.name,
          type: entry.type,
        })),
    )
  }

  const ancientWonders = readWondersByType('Ancient')
  const medievalWonders = readWondersByType('Medieval')
  const modernWonders = readWondersByType('Modern')

  const readUnits = <T extends UnitItem>(
    specs: readonly UnitCardSpec[],
    sheetName: T['sheetName'],
    kind: T['kind'],
  ): T[] =>
    build.shuffle(
      expand(specs).map((spec) => ({
        ...base(sheetName, null),
        sheetName,
        kind,
        attack: spec.attack,
        health: spec.health,
        // Every unit starts at level 0
        level: 0,
        killed: false,
        inBattle: false,
      }) as T),
    )

  const infantry = readUnits<InfantryItem>(data.infantry, 'INFANTRY', 'infantry')
  const artillery = readUnits<ArtilleryItem>(data.artillery, 'ARTILLERY', 'artillery')
  const mounted = readUnits<MountedItem>(data.mounted, 'MOUNTED', 'mounted')
  const aircraft = readUnits<AircraftItem>(data.aircraft, 'AIRCRAFT', 'aircraft')

  // Techs are not shuffled — the player picks — and stay sorted by level.
  // Level 5 Space Flight gets a fresh TechItem instance per game.
  const techs = [...data.techs]
    .sort((a, b) => a.level - b.level)
    .map((entry): TechItem => {
      const sheetName = techSheetName(entry.level)
      return {
        ...base(sheetName, null),
        sheetName,
        kind: 'tech',
        name: entry.name,
        type: null,
        level: entry.level,
      }
    })

  const socialPolicies = build.shuffle(
    data.socialPolicies.map((entry): SocialPolicyItem => ({
      ...base('SOCIAL_POLICY', entry.description),
      sheetName: 'SOCIAL_POLICY',
      kind: 'socialpolicy',
      name: entry.name,
      type: null,
      flipside: entry.flipside,
    })),
  )

  const [finalRng, finalCounter] = build.state
  return {
    civs,
    cultureI,
    cultureII,
    cultureIII,
    greatPersons,
    huts,
    villages,
    tiles,
    cityStates,
    ancientWonders,
    medievalWonders,
    modernWonders,
    infantry,
    artillery,
    mounted,
    aircraft,
    techs,
    socialPolicies,
    rng: finalRng,
    itemCounter: finalCounter,
  }
}
