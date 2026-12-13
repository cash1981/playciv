/**
 * The coin sources on the status board: one counter per source per player.
 *
 * New in this port. Neither `old-civ-rest` nor `old-civ-web` modelled coin
 * sources — the old shared spreadsheet kept one `coins` number per player and
 * the players summed the individual sources by hand ("3 coins on CoL"). The
 * fifteen rows below are the human's reference sheet
 * (`Civ_Tech_FF-WW.-1.jpg`), plus Education from its card text. The "Up to 4"
 * techs hold coin tokens, the
 * "1 coin" rows are a single printed coin each, and `Sheet` (culture cards,
 * loot, villages, …) and Panama Canal have no printed limit.
 *
 * The counters are bookkeeping, like the rest of the status board: no card
 * effect is applied and nothing beyond the printed limit is enforced.
 *
 * Issue #158: most sources only exist while the card or card-like thing that
 * holds them does — a tech is researched and revealed, a social policy is
 * chosen, the Democracy government is in play, the Panama Canal wonder is on
 * the table. Panama tokens are stored on the wonder piece. {@link techCoinSource}
 * and {@link socialPolicyCoinSource} are the
 * name → source mapping the engine and the client share, and the three
 * reducers that invalidate a source reset its counter instead of leaving a
 * hidden value behind. See `docs/agents/decisions.md` ("Coins, wonders and blockade").
 *
 * Issue #241: the Great People counter is derived. It is worked out from the
 * Builder, Merchant and Humanitarian tokens on the board by
 * {@link coinSourcesOf}, so the stored value is ignored on read. The Panama
 * Canal row is derived from the wonder piece and shown as 0 while the wonder
 * is blockaded or unowned.
 */

import { blockadedGreatPersonTypes, greatPersonCoinsOf, isBlockaded, isOwnWonderBlockaded, pieceCityOwnerColor } from './blockade.js'
import { isMapCell } from './board.js'
import type { BoardPiece } from './board.js'
import { cityFootprintsOf, enemyFigureAtCheckFor, mapCellOf } from './blockade.js'
import { figuresOnMap } from './sot.js'
import { squareIconsOfCell } from './tile-icons.js'
import type { GameState, Playerhand } from './state.js'

export interface CoinSource {
  readonly key: string
  /** The card or pile this counter belongs to, as printed on the reference sheet. */
  readonly label: string
  /** The reference sheet's second column, shown under the label. */
  readonly help: string
  /** How many coins the source can hold; `null` means no limit. */
  readonly max: number | null
}

/** The order here is the order the Coins tab renders. */
export const COIN_SOURCES = [
  { key: 'codeOfLaws', label: 'Code of Laws (I)', help: 'Up to 4 for winning battles', max: 4 },
  { key: 'pottery', label: 'Pottery (I)', help: 'Up to 4 for any 2 resource tokens each', max: 4 },
  { key: 'civilService', label: 'Civil Service (II)', help: '1 coin', max: 1 },
  {
    key: 'democracy',
    label: 'Democracy (II)',
    help: 'Up to 4 for spending 6 trade during City Management',
    max: 4,
  },
  {
    key: 'printingPress',
    label: 'Printing Press (II)',
    help: 'Up to 4 for spending 5 culture during City Management',
    max: 4,
  },
  { key: 'bureaucracy', label: 'Bureaucracy (II)', help: '1 coin', max: 1 },
  { key: 'railroad', label: 'Railroad (III)', help: '1 coin', max: 1 },
  { key: 'education', label: 'Education (III)', help: '1 coin each time you build a wonder (up to 4)', max: 4 },
  { key: 'computers', label: 'Computers (IV)', help: '1 coin', max: 1 },
  { key: 'bank', label: 'Bank (Building)', help: '1 per controlled, unblocked Bank; use Sheet for manual adjustments', max: null },
  {
    key: 'adamSmith',
    label: 'Adam Smith',
    help: '1 coin while revealed, usable and in hand; additional to Merchant token coins',
    max: 1,
  },
  { key: 'democracyGovernment', label: 'Democracy (Govt)', help: '1 coin', max: 1 },
  // Derived from the board (issue #241), so it is read-only and has no printed
  // limit: three tokens in three cities give 3. `setCoinSource` refuses it.
  {
    key: 'greatPeople',
    label: 'Great People',
    help: "Builder, Merchant and Humanitarian on the map in your cities' outskirts",
    max: null,
  },
  { key: 'terrain', label: 'Terrain', help: 'Each terrain spot with a coin provides 1 coin; counted from the map where the tile is read, otherwise by hand', max: null },
  {
    key: 'panamaCanal',
    label: 'Panama Canal',
    help: 'Start of Turn: Add 1 coin to this wonder',
    // No limit, per the human: "Det er ingen grenser på coins på panama canal wonder."
    max: null,
  },
  { key: 'organizedReligion', label: 'Organized Religion', help: '1 coin', max: 1 },
  {
    key: 'sheet',
    label: 'Sheet',
    help: 'Coins from culture cards, loot or village etc.',
    max: null,
  },
] as const satisfies readonly CoinSource[]

export type CoinSourceKey = (typeof COIN_SOURCES)[number]['key']

/** One counter per source, for one player. */
export type CoinSources = Readonly<Record<CoinSourceKey, number>>

/** The state a fresh game starts in: every counter at zero. */
export const EMPTY_COIN_SOURCES: CoinSources = {
  codeOfLaws: 0,
  pottery: 0,
  civilService: 0,
  democracy: 0,
  printingPress: 0,
  bureaucracy: 0,
  railroad: 0,
  education: 0,
  computers: 0,
  bank: 0,
  adamSmith: 0,
  democracyGovernment: 0,
  greatPeople: 0,
  terrain: 0,
  panamaCanal: 0,
  organizedReligion: 0,
  sheet: 0,
}

const BY_KEY: ReadonlyMap<string, CoinSource> = new Map(
  COIN_SOURCES.map((source) => [source.key, source] as const),
)

/**
 * The tech cards that hold coin tokens, by printed tech name. The player's
 * chosen tech is a copy of the catalogue entry, so the name is the identity.
 */
const TECH_COIN_SOURCES: ReadonlyMap<string, CoinSourceKey> = new Map([
  ['Code of Laws', 'codeOfLaws'],
  ['Pottery', 'pottery'],
  ['Civil Service', 'civilService'],
  ['Democracy', 'democracy'],
  ['Printing Press', 'printingPress'],
  ['Bureaucracy', 'bureaucracy'],
  ['Railroad', 'railroad'],
  ['Computers', 'computers'],
  ['Education', 'education'],
])

/**
 * The coin source a tech's card holds, or `undefined` for every other tech.
 * `removeTech` clears the source, and the Coins tab only offers it to a player
 * who has the tech revealed.
 */
export function techCoinSource(techName: string): CoinSourceKey | undefined {
  return TECH_COIN_SOURCES.get(techName)
}

/**
 * The coin source a social policy holds. Organized Religion is the only policy
 * on the reference sheet that gains a coin; its flipside, Natural Religion,
 * prints a different effect and does not.
 */
export function socialPolicyCoinSource(policyName: string): CoinSourceKey | undefined {
  return policyName === 'Organized Religion' ? 'organizedReligion' : undefined
}

/**
 * The counter value a card gives the moment it is revealed: 1 for a source that
 * prints a flat "1 coin" (Civil Service, Bureaucracy, Railroad, Computers and
 * Organized Religion), 0 for every other. The five techs that print "up to 4"
 * are earned by playing, so they start empty. Hidden cards give nothing, since
 * the counters are public and would show which card the player holds.
 */
export function coinOnReveal(key: CoinSourceKey): number {
  return FLAT_REVEAL_COIN_SOURCES.has(key) ? 1 : 0
}

const FLAT_REVEAL_COIN_SOURCES: ReadonlySet<CoinSourceKey> = new Set([
  'civilService',
  'bureaucracy',
  'railroad',
  'computers',
  'democracyGovernment',
  'organizedReligion',
])

/**
 * The sources the Coins table always offers for manual bookkeeping. Terrain
 * refers to public board pieces, Bank/Great Person coins are derived, and
 * Sheet is the catch-all the human asked for. Adam Smith is derived and only
 * appears once his card is revealed and usable (issue #310). The other rows are conditional;
 * see `techCoinSource`, `socialPolicyCoinSource` and `docs/agents/decisions.md` ("Coins, wonders and blockade").
 */
export const ALWAYS_AVAILABLE_COIN_SOURCES: readonly CoinSourceKey[] = [
  'bank',
  'greatPeople',
  'terrain',
  'sheet',
]

/**
 * Owners whose copy of a wonder is usable: explicitly owned and not blocked.
 * The caller supplies the board-derived blockade list, so the same rule is
 * used by engine validation and the player's public status table.
 */
export function activeWonderOwnerIds(
  pieces: readonly BoardPiece[],
  assetId: string,
  blockadedIds: readonly string[],
): ReadonlySet<string> {
  const blockaded = new Set(blockadedIds)
  return new Set(
    pieces
      .filter((piece) =>
        piece.category === 'wonder' &&
        piece.assetId === assetId &&
        piece.ownerId != null &&
        !blockaded.has(piece.id),
      )
      .map((piece) => piece.ownerId)
      .filter((owner): owner is string => owner != null),
  )
}

/** A copy of the counters with one source set to `value`. */
export function withCoinSource(
  sources: CoinSources,
  key: CoinSourceKey,
  value: number,
): CoinSources {
  return { ...sources, [key]: value } as CoinSources
}

/**
 * The source for a key, or `undefined` when the key is unknown. A key arriving
 * from a request body is untrusted, so this returns rather than throws; the
 * engine has no exceptions.
 */
export function findCoinSource(key: string): CoinSource | undefined {
  return BY_KEY.get(key)
}

const PANAMA_CANAL_ASSET_ID = 'wonders/panamacanal'

/**
 * A player's counters with the derived rows filled in from the board (issue
 * #241). Use this wherever the counters are read. The stored `greatPeople`
 * value is ignored. The Panama Canal's coins stay on its board piece while an
 * enemy figure blockades the wonder but are not counted (FAQ 2.0 p. 4), so the
 * row reads 0 until it is released; clearing its owner hides the tokens too.
 */
export function coinSourcesOf(state: GameState, player: Playerhand): CoinSources {
  const panamaIsBlockaded = isOwnWonderBlockaded(state, player, PANAMA_CANAL_ASSET_ID)
  const educationIsRevealed = player.techsChosen.some(
    (tech) => tech.name === 'Education' && !tech.hidden,
  )
  const panamaCanal = state.board.pieces
    .filter((piece) =>
      piece.category === 'wonder' &&
      piece.assetId === PANAMA_CANAL_ASSET_ID &&
      piece.ownerId === player.playerId &&
      !panamaIsBlockaded,
    )
    .reduce((total, piece) => total + (piece.coinTokens ?? 0), 0)
  const cityColor = player.color?.toLowerCase()
  const banks = cityColor === undefined || cityColor === null
    ? 0
    : state.board.pieces.filter((piece) =>
        piece.category === 'building' &&
        piece.assetId === 'buildings/bank' &&
        pieceCityOwnerColor(state, piece) === cityColor &&
        !isBlockaded(state, piece),
      ).length
  const smithIsUsable = player.items.some(
    (item) => item.kind === 'greatperson' && item.name === 'Adam Smith' && !item.hidden,
  ) && !blockadedGreatPersonTypes(state, player).includes('Merchant or Explorer')
  return {
    ...player.stats.coinSources,
    bank: Math.max(player.stats.coinSources.bank, banks),
    adamSmith: smithIsUsable ? 1 : 0,
    greatPeople: greatPersonCoinsOf(state, player),
    terrain: Math.max(player.stats.coinSources.terrain, terrainCoinsOf(state, player)),
    education: educationIsRevealed ? player.stats.coinSources.education : 0,
    panamaCanal,
  }
}

/**
 * The printed coin icons the player controls: the squares in the outskirts of their cities and the squares their
 * scouts stand in (base rules p. 26, "Coins on the Map"), each square once and none under an enemy figure. Only the
 * tiles whose coins have been read count (`tile-icons.json`: the civilization tiles); the counter's stored value
 * stays a floor for the rest, so a coin entered by hand is never lost.
 */
export function terrainCoinsOf(state: GameState, player: Playerhand): number {
  const colour = player.color?.toLowerCase()
  if (colour === undefined) return 0
  const footprints = cityFootprintsOf(state, colour)
  // A scout's square may lie outside every city, so the blockade is asked of the square, not of a footprint.
  const blockaded = enemyFigureAtCheckFor(state, colour)
  const cells = [
    ...footprints.flatMap((footprint) => footprint.outskirts),
    ...figuresOnMap(state, player, 'scout').flatMap((scout) => {
      const at = mapCellOf(state.board, scout)
      return at === null ? [] : [at]
    }),
  ]
  const squares = new Set<string>()
  for (const cell of cells) {
    if (!isMapCell(state.board, cell.column, cell.row) || blockaded(cell)) continue
    if ((squareIconsOfCell(state.board, cell)?.coin ?? 0) > 0) squares.add(`${cell.column}:${cell.row}`)
  }
  return squares.size
}

/** What a player's counters add up to — the total the status table shows. */
export function totalCoins(sources: CoinSources): number {
  let total = 0
  for (const source of COIN_SOURCES) total += sources[source.key]
  return total
}
