/**
 * Port of `PBFTestAction.createNewGame` — the fixture the old tests ran
 * against, and therefore the reference for this port.
 *
 * `GameAction.createNewGame` in the production code puts the same items in the
 * pbf. The only difference is the order they are added in, which only affects
 * the `itemNumber` each item gets. The order below follows PBFTestAction.
 */

import { DEFAULT_TIME_CONTROL, newClock } from './clock.js'
import type { TimeControl } from './clock.js'

import type { ComputerLevel } from './computer/level.js'
import { createBoardForPlayers, tileAssetIdForNumber } from './board.js'
import { CITY_STATES } from './data/city-states.js'
import { CULTURE_CARDS } from './data/culture-cards.js'
import type { CultureEventReference } from './data/culture-cards.js'
import { GREAT_PERSONS } from './data/great-persons.js'
import type { GreatPersonReference } from './data/great-persons.js'
import { HUTS } from './data/huts.js'
import { WAW_GAME_DATA } from './data/index.js'
import type { GameData } from './data/index.js'
import { VILLAGES } from './data/villages.js'
import { WONDERS } from './data/wonders.js'
import type { CityStateReference, HutVillageReference, WonderReference } from './gamedata.js'
import { readDeck } from './gamedata.js'
import type { CivItem, Item, SocialPolicyItem, TechItem } from './item.js'
import type { Rng } from './random.js'
import { nextIntBetween, nextId, seedFrom, shuffle } from './random.js'
import { deriveLogSecret } from './log.js'
import type { GameState, GameType, HouseRule, Playerhand } from './state.js'
import { hasHouseRule } from './house-rules.js'
import { tileHasRelic } from './tile-icons.js'
import { DEFAULT_PLAYER_STATS } from './state.js'
import { DEFAULT_GOVERNMENT } from './government.js'
import type { GamePace } from './game-pace.js'

/** Every great person's printed text in print order, for the menu reference. */
export const GREAT_PERSON_REFERENCE: readonly GreatPersonReference[] = GREAT_PERSONS

/** Every unique culture event card across stages I–III in print order with deck counts. */
export const CULTURE_EVENT_REFERENCE: readonly CultureEventReference[] = CULTURE_CARDS

const tokenImage = (name: string): string => `${name.replace(/ /g, '')}.png`

/** Every unique hut token in print order with deck counts, rule text and image filename. */
export const HUT_REFERENCE: readonly HutVillageReference[] = HUTS.map((entry) => ({
  name: entry.name,
  count: entry.count,
  description: entry.description,
  image: tokenImage(entry.name),
}))

/** Every unique village token in print order with deck counts, rule text and image filename. */
export const VILLAGE_REFERENCE: readonly HutVillageReference[] = VILLAGES.map((entry) => ({
  name: entry.name,
  count: entry.count,
  description: entry.description,
  image: tokenImage(entry.name),
}))

/** Every city-state tile in print order with its printed bonus and image filename. */
export const CITY_STATE_REFERENCE: readonly CityStateReference[] = CITY_STATES.map((entry) => ({
  name: entry.name,
  image: `${entry.image}.png`,
}))

const GAMEDATA: Readonly<Record<GameType, GameData>> = {
  WAW: WAW_GAME_DATA,
}

/** Every wonder's name, era and printed text in print order, for the menu reference. */
export const WONDER_REFERENCE: readonly WonderReference[] = WONDERS.map(
  ({ name, type, description }): WonderReference => ({ name, type, description }),
)

/**
 * Every wonder's printed text, by name — a player aid. Unlike `TECH_TEXT`
 * (`packages/web/src/views/techText.ts`, transcribed from the tech reference
 * sheet), wonder descriptions live directly in `src/data/wonders.ts`.
 */
export const WONDER_DESCRIPTIONS: Readonly<Record<string, string>> = Object.fromEntries(
  WONDERS
    .filter((entry) => entry.description !== '')
    .map((entry): readonly [string, string] => [entry.name, entry.description]),
)

/** The level a wonder is printed at: Ancient is 1, Medieval 2, Modern 3. */
const WONDER_LEVEL_BY_TYPE: Readonly<Record<WonderReference['type'], 1 | 2 | 3>> = {
  Ancient: 1,
  Medieval: 2,
  Modern: 3,
}

/** Every wonder's level by name, computed once from `src/data/wonders.ts`. */
export const WONDER_LEVELS: Readonly<Record<string, 1 | 2 | 3>> = Object.fromEntries(
  WONDERS.map((entry): readonly [string, 1 | 2 | 3] => [
    entry.name,
    WONDER_LEVEL_BY_TYPE[entry.type],
  ]),
)

/** A wonder's name without a leading "The", so "The Pyramids" files under P. */
const wonderSortName = (name: string): string => name.replace(/^The /, '')

/**
 * Orders wonders by level (1, 2, 3) and alphabetically within a level. A name
 * the sheet does not know sorts after the known ones, alphabetically.
 */
export function compareWonderNames(a: string, b: string): number {
  const levelA = WONDER_LEVELS[a] ?? Number.POSITIVE_INFINITY
  const levelB = WONDER_LEVELS[b] ?? Number.POSITIVE_INFINITY
  if (levelA !== levelB) return levelA < levelB ? -1 : 1
  return wonderSortName(a).localeCompare(wonderSortName(b), 'en')
}

export interface NewPlayer {
  readonly playerId: string
  readonly username: string
  readonly email?: string
  readonly color?: string
  readonly gameCreator?: boolean
  readonly yourTurn?: boolean
}

export interface CreateGameOptions {
  readonly name: string
  readonly numOfPlayers: number
  readonly gameType?: GameType
  /** Seed for shuffling and itemNumber. A string gives the same game every time. */
  readonly seed: Rng | string
  readonly players?: readonly NewPlayer[]
  /**
   * Keys the numbers in the public log for hidden techs and social policies.
   * The server passes a random value. Without one it is derived from the seed,
   * which is enough for tests but as guessable as the seed itself.
   */
  readonly secret?: string
  /**
   * When the game was created. The engine is pure, so the caller passes the
   * timestamp; `null` when it has none (the old client never carried one).
   */
  readonly createdAt?: string | null
  /**
   * House rules (issue #402). The caller supplies the ids and public wording, fixed for the life of the game.
   */
  readonly houseRules?: readonly HouseRule[]
  /** Expected play pace (issue #448). Pure metadata; defaults to `null` when unspecified. */
  readonly pace?: GamePace | null
  /** A live game (issue #473). Turn-based when left out. */
  readonly live?: boolean
  /** The clock of a live game; 60 minutes plus one per phase when left out. */
  readonly timeControl?: TimeControl
  /** A game that counts nowhere in the highscore. Rated when left out. */
  readonly unrated?: boolean
  /** A game against the computer (issue #195). It takes its seat by `joinGame`, like anybody. */
  readonly vsComputer?: boolean
  /** Against the computer: ask the person which civilizations to play before any card is dealt. */
  readonly askCivilizations?: boolean
  /** How hard the computer plays; normal when left out. Only a game against it keeps one. */
  readonly computerLevel?: ComputerLevel
  /** The reputation needed to join; only a live game keeps it. */
  readonly minReputation?: number
}

export function emptyPlayerhand(player: NewPlayer, playernumber: number): Playerhand {
  return {
    playerId: player.playerId,
    username: player.username,
    email: player.email ?? null,
    color: player.color ?? null,
    playernumber,
    gameCreator: player.gameCreator ?? false,
    yourTurn: player.yourTurn ?? false,
    civilization: null,
    items: [],
    techsChosen: [],
    pyramidPlacements: [],
    barbarians: [],
    battlehand: [],
    socialPolicies: [],
    playerTurns: [],
    gamenote: null,
    stats: DEFAULT_PLAYER_STATS,
    government: DEFAULT_GOVERNMENT,
    pendingRewards: [],
    techGrants: [],
    techRevealTurns: {},
    researchTurns: {},
    archimedesCulture: {},
    wonderDiscount: 0,
    freeAdvances: 0,
    freeAdvancesTurn: 0,
    hensonWounds: 0,
    curieSubstitute: null,
  }
}

export function createGame(options: CreateGameOptions): GameState {
  const gameType = options.gameType ?? 'WAW'
  const data = GAMEDATA[gameType]

  const seed = typeof options.seed === 'string' ? seedFrom(options.seed) : options.seed

  // Java started the counter at a random 1-20. The numbers now run from 1 and are shuffled below, so the draw is kept
  // only to leave the rest of the seeded stream as it was.
  const [, afterOffset] = nextIntBetween(seed, 1, 20)
  const [gameId, afterId] = nextId(afterOffset)

  const deck = readDeck(data, afterId, 0)

  // This order decides the itemNumber, and follows PBFTestAction
  const items: Item[] = [
    ...deck.mounted,
    ...deck.aircraft,
    ...deck.artillery,
    ...deck.infantry,
    ...deck.civs,
    ...deck.cultureI,
    ...deck.cultureII,
    ...deck.cultureIII,
    ...deck.greatPersons,
    ...deck.huts,
    ...deck.villages,
    ...deck.tiles,
    ...deck.cityStates,
    ...deck.ancientWonders,
    ...deck.medievalWonders,
    ...deck.modernWonders,
  ]

  // Java: items, then techs, then socialPolicies — all from the same counter
  let counter = deck.itemCounter
  const numbered = <T extends Item>(list: readonly T[]): T[] =>
    list.map((item) => {
      counter += 1
      return { ...item, itemNumber: counter }
    })

  const numberedItems = numbered(items)
  const numberedTechs = numbered<TechItem>(deck.techs)
  const numberedPolicies = numbered<SocialPolicyItem>(deck.socialPolicies)

  // The numbers are an ordinary count from 1, but handed out in a random order for each game. A number says nothing
  // about the card it is on (the catalogue order) or where it sits in a deck, and the same card has another number in
  // another game. Items made later (`itemCounter + 1`) carry on from the end.
  const [labels, afterLabels] = shuffle(
    Array.from({ length: counter }, (_, index) => index + 1),
    deck.rng,
  )
  const relabel = (itemNumber: number): number => labels[itemNumber - 1] ?? itemNumber

  // House rules that change the decks (issue #477). The cards are numbered and shuffled first and left out after,
  // so a game with a rule draws the rest in the order the same seed gives without it.
  const rules = { houseRules: options.houseRules ?? [] }
  const banned = (item: Item): boolean => {
    if (item.kind === 'greatperson') return hasHouseRule(rules, 'noMarieCurie') && item.name === 'Marie Curie'
    if (item.kind !== 'tile') return false
    if (hasHouseRule(rules, 'noTile13') && item.name === '13') return true
    const assetId = tileAssetIdForNumber(Number(item.name))
    return hasHouseRule(rules, 'noRelics') && assetId !== undefined && tileHasRelic(assetId)
  }
  /** Indian starting tech: Mysticism instead of Agriculture, under the same ids. The metropolis is setup's, unchanged. */
  const startingTechOf = (civ: CivItem): TechItem =>
    hasHouseRule(rules, 'indiaMysticism') && civ.name === 'Indians' ? { ...civ.startingTech, name: 'Mysticism' } : civ.startingTech

  return {
    id: gameId,
    name: options.name,
    gameType,
    createdAt: options.createdAt ?? null,
    numOfPlayers: options.numOfPlayers,
    houseRules: options.houseRules ?? [],
    pace: options.pace ?? null,
    ...(options.unrated === true ? { unrated: true } : {}),
    ...(options.vsComputer === true ? { vsComputer: true } : {}),
    ...(options.vsComputer === true && options.askCivilizations === true ? { civChoiceOpen: true as const } : {}),
    ...(options.vsComputer === true && options.computerLevel !== undefined && options.computerLevel !== 'normal' ? { computerLevel: options.computerLevel } : {}),
    ...(options.live === true
      ? { live: true, clock: newClock(options.timeControl ?? DEFAULT_TIME_CONTROL) }
      : {}),
    ...(options.live === true && options.minReputation !== undefined ? { minReputation: options.minReputation } : {}),
    active: true,
    winner: null,
    items: numberedItems
      .filter((item) => !banned(item))
      .map((item) =>
        item.kind === 'civ'
          ? { ...item, itemNumber: relabel(item.itemNumber), startingTech: { ...startingTechOf(item), itemNumber: relabel(item.startingTech.itemNumber) } }
          : { ...item, itemNumber: relabel(item.itemNumber) },
      ),
    discardedItems: [],
    withdrawnPlayers: [],
    publicTurns: {},
    // Each player count gets the board the rulebooks draw: the half-height
    // 16 × 8 for two, the stepped pyramid for three, the holed 28 × 18 for
    // five, and the full 16 × 16 for one and four.
    board: createBoardForPlayers(options.numOfPlayers),
    players: (options.players ?? []).map((player, index) =>
      emptyPlayerhand(player, index + 1),
    ),
    techs: numberedTechs.map((tech) => ({ ...tech, itemNumber: relabel(tech.itemNumber) })),
    socialPolicies: numberedPolicies.map((policy) => ({ ...policy, itemNumber: relabel(policy.itemNumber) })),
    log: [],
    assistedActions: [],
    cancellations: { floorTurn: 1, sealedThrough: 0, events: [], requests: [] },
    tradeOffers: [],
    rng: afterLabels,
    logSecret: options.secret ?? deriveLogSecret(seed, gameId),
    itemCounter: counter,
    wondersDealt: false,
    chatOrdersStartTurn: 1,
    startPlayerId: null,
    // Nothing to copy: a new game writes its orders to the timeline itself
    legacyOrdersCopied: true,
    legacyRevealsCopied: true,
    spanishMovementMigrated: true,
    turnStarters: {},
    battle: null,
    endedBattle: null,
    rev: 0,
  }
}
