/**
 * A fair match to measure the computer with (issue #195): both seats play the same civilization, and the map is the same from
 * both sides. Each map tile lies twice, on two squares that mirror each other, and the hut or village on a printed square of a
 * tile holds the same for whoever takes it on either copy. Another seed gives other tiles.
 *
 * What is drawn into a hand otherwise (culture cards, great people, units) is still the luck of the seed, which is why a seed
 * is also played with the strategies swapped.
 *
 * It is a tool for the benchmark: no game anyone plays has two of a civilization. The engine is left as it is, and does not
 * know which tile a square will get, so neither does the computer: a move is made first, and when it turned out to lay a tile or
 * take a token, the deck is put in order and the same move made again.
 *
 * A relic is not doubled (it exists once), so a tile with one is not dealt. Russia and Spain have a white figure each: the
 * harness names the owner of every white figure as it appears, which is what lets the engine tell the two of them apart.
 */
import { createHash } from 'node:crypto'

// `choose` first: it loads the engine in an order that has no cycle
import type { computerStep } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { TOKEN_ASSET_IDS } from '../src/actions/tile-tokens.js'
import { placeUnchecked } from '../src/actions/board.js'
import { civTileAssetId, findBoardAsset, slotOrigin, startingCorner, tileAssetIdForNumber, whiteFigureCivilization } from '../src/board.js'
import type { Board, BoardPiece, BoardSlot } from '../src/board.js'
import type { CivItem, Item, TileItem } from '../src/item.js'
import { ok } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'
import { tileHasRelic, tileTokenSquares } from '../src/tile-icons.js'
import { settleVictory } from '../src/victory.js'

export const MIRRORABLE = [
  'Americans', 'Arabs', 'Aztecs', 'Chinese', 'Egyptians', 'England', 'French', 'Germans', 'Greeks', 'Indians', 'Japanese', 'Mongols',
  'Romans', 'Russians', 'Spanish', 'Zulu',
] as const

/** The civilization of the seed's game: the one asked for, or one the seed settles. */
export function mirrorCivilization(seed: string, asked?: string): string {
  if (asked !== undefined) {
    if (!(MIRRORABLE as readonly string[]).includes(asked)) {
      throw new Error(`${JSON.stringify(asked)} cannot be mirrored; use one of ${MIRRORABLE.join(', ')}`)
    }
    return asked
  }
  return MIRRORABLE[createHash('sha256').update(`mirror:${seed}`).digest().readUInt32BE(0) % MIRRORABLE.length]!
}

/** The squares a tile can be explored to, as pairs that mirror each other through the middle of the map. */
export function mirroredSlots(board: Board): readonly (readonly [BoardSlot, BoardSlot])[] {
  const same = (a: BoardSlot, b: { readonly x: number; readonly y: number }): boolean => a.x === b.x && a.y === b.y
  const open = board.slots.filter((slot) => !board.startSlots.some((start) => same(slot, start)))
  return open.flatMap((slot, index) => {
    const other = open.findIndex((candidate) => same(candidate, { x: board.columns - 4 - slot.x, y: board.rows - 4 - slot.y }))
    if (other < 0) throw new Error('The map is not the same from both sides')
    return index < other ? [[slot, open[other]!] as const] : []
  })
}

type Sheet = 'TILES' | 'HUTS' | 'VILLAGES'
/** A tile, and what the hut or village on each of its printed squares holds, as the ids of the two copies of each. */
export interface MirrorPlan {
  readonly slots: readonly (readonly [BoardSlot, BoardSlot])[]
  /** By pair and then by side: the id of the tile card. */
  readonly tiles: readonly (readonly [string, string])[]
  /** By pair, then by the token's place among the tile's huts and villages, then by side. */
  readonly tokens: readonly (readonly (readonly [string, string])[])[]
}

const HOLDS: Readonly<Record<string, Sheet>> = { [TOKEN_ASSET_IDS.hut]: 'HUTS', [TOKEN_ASSET_IDS.village]: 'VILLAGES' }

/** The huts and villages printed on a tile, in the order they are laid. */
const tokenSheets = (tileNumber: number): readonly Sheet[] =>
  tileTokenSquares(tileAssetIdForNumber(tileNumber) ?? '').flatMap(({ assetId }) => {
    const sheet = findBoardAsset(assetId) === undefined ? undefined : HOLDS[assetId]
    return sheet === undefined ? [] : [sheet]
  })

const hasRelic = (item: Item): boolean =>
  item.kind === 'tile' && tileHasRelic(tileAssetIdForNumber(Number(item.name)) ?? '')

/** The dealt game with that civilization in both hands, and the tiles, huts and villages of the map doubled. */
export function mirrored(dealt: GameState, civilization: string): { readonly state: GameState; readonly plan: MirrorPlan } {
  const everywhere = [...dealt.items, ...dealt.players.flatMap((player) => player.items)]
  const card = everywhere.find((item): item is CivItem => item.kind === 'civ' && item.name === civilization)
  if (card === undefined) throw new Error(`There is no ${civilization} card to deal`)
  let counter = dealt.itemCounter
  const copy = <T extends Item>(item: T): T => ({ ...item, id: `${item.id}-mirror`, itemNumber: ++counter })
  const second = { ...copy(card), startingTech: { ...card.startingTech, itemNumber: ++counter } }
  const cards = [card, second]
  const released = dealt.players.flatMap((player) => player.items.filter((item) => item.kind === 'civ' && item.id !== card.id))
  let items: readonly Item[] = [
    ...dealt.items.filter((item) => item.id !== card.id),
    ...released.map((item) => ({ ...item, ownerId: null, hidden: false })),
  ]

  const slots = mirroredSlots(dealt.board)
  const taken = new Set<string>()
  const doubled = (sheet: Sheet): readonly [string, string] => {
    const item = items.find((candidate) => candidate.sheetName === sheet && !taken.has(candidate.id) && !hasRelic(candidate))
    if (item === undefined) throw new Error(`The ${sheet} deck is too small for a mirrored map`)
    const twin = copy(item)
    taken.add(item.id).add(twin.id)
    items = [...items, twin]
    return [item.id, twin.id]
  }
  const tiles = slots.map(() => doubled('TILES'))
  const tokens = tiles.map(([id]) => tokenSheets(Number(items.find((item): item is TileItem => item.id === id)!.name)).map(doubled))

  return {
    state: {
      ...dealt,
      itemCounter: counter,
      items,
      players: dealt.players.map((player, seat) => ({
        ...player,
        items: [...player.items.filter((item) => item.kind !== 'civ'), { ...cards[seat]!, ownerId: player.playerId, hidden: true }],
      })),
    },
    plan: { slots, tiles, tokens },
  }
}

/** The state with these cards first in their decks, in this order. */
const onTop = (state: GameState, ids: readonly string[]): GameState => {
  const first = ids.flatMap((id) => state.items.find((item) => item.id === id) ?? [])
  return { ...state, items: [...first, ...state.items.filter((item) => !first.includes(item))] }
}

/** The game lays one starting tile for a civilization, so the second player's is laid here, in their own corner. */
function withStartTile(state: GameState, playerId: string): GameState {
  const player = findPlayer(state, playerId)
  const assetId = player?.civilization == null ? undefined : civTileAssetId(player.civilization.name)
  if (player === undefined || assetId === undefined) return state
  const corner = startingCorner(state.board, player.playernumber)
  if (state.board.pieces.some((piece) => piece.category === 'civtile' && piece.x === corner.x && piece.y === corner.y)) return state
  // Setup finds a starting tile by its artwork and takes the newest: this one, while the second player sets up
  return placeUnchecked(state, { playerId, assetId, x: corner.x, y: corner.y, rotation: corner.rotation }) ?? state
}

/** A white figure that has just appeared is the one's who made the move. */
function withOwners(before: GameState, after: GameState, playerId: string): GameState {
  const known = new Set(before.board.pieces.map((piece) => piece.id))
  const fresh = (piece: BoardPiece): boolean => !known.has(piece.id) && piece.ownerId == null && whiteFigureCivilization(piece.assetId) !== undefined
  if (!after.board.pieces.some(fresh)) return after
  return { ...after, board: { ...after.board, pieces: after.board.pieces.map((piece) => (fresh(piece) ? { ...piece, ownerId: playerId } : piece)) } }
}

/**
 * What plays the two seats of one game, so that the tiles and tokens they meet are the ones the map has on that square. They
 * share what is known of the map: a seat may take a token on a tile the other one laid.
 */
export function mirrorSteps(
  plan: () => MirrorPlan,
  steps: readonly [typeof computerStep, typeof computerStep],
): readonly [typeof computerStep, typeof computerStep] {
  /** By the id of a hut or village piece: the cards of the two copies of it, and the side this one is on. */
  const held = new Map<string, { readonly cards: readonly [string, string]; readonly side: 0 | 1 }>()

  /** The pair and side of the square a new tile was laid on. */
  const placeOf = (board: Board, tile: BoardPiece): { readonly pair: number; readonly side: 0 | 1 } | undefined => {
    for (const [pair, both] of plan().slots.entries()) {
      for (const side of [0, 1] as const) {
        const [x, y] = slotOrigin(board, both[side])
        if (tile.x === x && tile.y === y) return { pair, side }
      }
    }
    return undefined
  }

  const mirroredStep = (step: typeof computerStep): typeof computerStep => (state, playerId, at, weights, effort, budget) => {
    const result = step(state, playerId, at, weights, effort, budget)
    if (!result.ok || result.value.move === null) return result
    const { move, state: after } = result.value
    if (move.kind === 'revealCivilization') return ok({ state: withStartTile(withOwners(state, after, playerId), playerId), move })

    const known = new Set(state.board.pieces.map((piece) => piece.id))
    const laid = after.board.pieces.filter((piece) => piece.category === 'tile' && !known.has(piece.id))
    const collected = new Set((state.tokenCollections ?? []).map((collection) => collection.historyId))
    // Cards the move puts under tokens without taking them (Zheng He) are drawn in the order they are listed
    const under = new Set((state.underTokens ?? []).map((token) => token.pieceId))
    const pieces = [
      ...(after.underTokens ?? []).filter((token) => !under.has(token.pieceId)),
      ...(after.tokenCollections ?? []).filter((collection) => !collected.has(collection.historyId)),
    ]
    const cards = pieces.flatMap(({ pieceId }) => {
      const token = held.get(pieceId)
      return token === undefined ? [] : [token.cards[token.side]]
    })
    const places = laid.flatMap((tile) => {
      const place = placeOf(after.board, tile)
      return place === undefined ? [] : [{ tile, ...place }]
    })
    if (places.length === 0 && cards.length === 0) return ok({ state: withOwners(state, after, playerId), move })

    const stacked = onTop(state, [...places.map(({ pair, side }) => plan().tiles[pair]![side]), ...cards])
    const again = applyComputerMove(stacked, playerId, move, at)
    if (!again.ok) return again
    const next = withOwners(state, settleVictory(stacked, again.value), playerId)
    // The huts and villages of a tile laid now, in the order they were laid, which is the order of its printed squares
    for (const { tile, pair, side } of places) {
      const now = next.board.pieces.find((piece) => piece.category === 'tile' && piece.x === tile.x && piece.y === tile.y)
      const tokens = next.board.pieces.filter((piece) => piece.tileId === now?.id && HOLDS[piece.assetId] !== undefined)
      tokens.forEach((piece, index) => {
        const cardsOf = plan().tokens[pair]![index]
        if (cardsOf !== undefined) held.set(piece.id, { cards: cardsOf, side })
      })
    }
    return ok({ state: next, move })
  }

  return [mirroredStep(steps[0]), mirroredStep(steps[1])]
}
