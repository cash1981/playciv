import { columnLabel, findPiece, tileAssetIdForNumber } from '../board.js'
import type { EngineError } from '../errors.js'
import { shuffle } from '../random.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import { activeTurnStatus, usesTileChoice } from '../state.js'
import type { GameState } from '../state.js'
import { exploreSquare } from './explore.js'
import { exploreGroup } from './travel-group.js'
import type { ExploreGroupInput } from './travel-group.js'

export const TILE_CHOICE_RULE = {
  automation: 'tileChoice',
  title: 'Every exploration: choose 1 of 2 tiles',
  description: 'Each time you explore, privately choose one of two tiles. The other is shuffled back. Each figure spends 1 movement. If only one tile remains, it is placed automatically.',
} as const

export interface TileOffer {
  readonly playerId: string
  readonly pieceIds: readonly string[]
  readonly column: number
  readonly row: number
  readonly ids: readonly [string, string]
  readonly preview: {
    readonly offerId: number
    readonly square: string
    readonly rotation: number
    readonly assets: readonly [string, string]
  }
}

type Outcome = Result<GameState, EngineError>
const refuse = (reason: string): Outcome => err({ kind: 'FIGURE_MOVE_ILLEGAL', reason })

function explore(state: GameState, input: ExploreGroupInput): Outcome {
  const pieceId = input.pieceIds[0]
  if (pieceId === undefined) return refuse('Choose a figure first.')
  return input.pieceIds.length === 1 ? exploreSquare(state, { ...input, pieceId }) : exploreGroup(state, input)
}

function moving(state: GameState, playerId: string): boolean {
  const turn = activeTurnStatus(state)
  return state.active && turn?.playerId === playerId && turn.phase === 'MOVEMENT' && turn.stage !== 'setup'
}

/** How the tile that `after` laid is turned, or `undefined` when it laid none. */
function laidRotation(before: GameState, after: GameState): number | undefined {
  const change = after.board.history.slice(before.board.history.length)
    .find(entry => entry.change.kind === 'place' && entry.change.piece.category === 'tile')?.change
  return change?.kind === 'place' ? change.piece.rotation : undefined
}

/**
 * Whether going from `before` to `after` spoils the open offer: the explorer's turn, the offered cards, the figures or
 * the target square. Anything else on the board is free to change while somebody chooses.
 */
export function breaksTileOffer(before: GameState, after: GameState): boolean {
  const offer = before.pendingTileOffer
  if (offer === undefined) return false
  const { playerId, pieceIds, column, row } = offer
  const stands = (state: GameState): boolean => {
    const tiles = state.items.filter(item => item.sheetName === 'TILES')
    if (!moving(state, playerId) || tiles[0]?.id !== offer.ids[0] || tiles[1]?.id !== offer.ids[1]) return false
    if (pieceIds.some(id => JSON.stringify(findPiece(state.board, id)) !== JSON.stringify(findPiece(before.board, id)))) return false
    const trial = explore(state, { playerId, pieceIds, column, row })
    return trial.ok && laidRotation(state, trial.value) === offer.preview.rotation
  }
  return stands(before) && !stands(after)
}

/** Shared entry for solo and group explorations, including a walk followed by exploration. */
export function beginExploration(state: GameState, input: ExploreGroupInput): Outcome {
  if (!usesTileChoice(state)) return explore(state, input)
  if (state.pendingTileOffer !== undefined) return refuse('Finish the open tile choice first.')
  if (!moving(state, input.playerId)) return refuse('Explore during your Movement phase.')

  // Dry run the usual legality, group and rotation logic. No cost, history, token or Spanish credit is committed yet.
  const trial = explore(state, input)
  if (!trial.ok) return trial
  const [one, two] = state.items.filter(item => item.sheetName === 'TILES')
  if (!one || !two) return trial
  const a = tileAssetIdForNumber(Number(one.name))
  const b = tileAssetIdForNumber(Number(two.name))
  const rotation = laidRotation(state, trial.value)
  if (!a || !b || rotation === undefined) return refuse('Missing map tile artwork.')
  const { playerId, column, row, pieceIds } = input
  const pending: TileOffer = {
    playerId, column, row, pieceIds, ids: [one.id, two.id],
    preview: { offerId: state.rev, square: columnLabel(column) + (row + 1), rotation, assets: [a, b] },
  }
  return ok({ ...state, pendingTileOffer: pending })
}

export function chooseTile(state: GameState, playerId: string, offerId: number, choice: number, at?: string): Outcome {
  const { pendingTileOffer: offer, ...restOfState } = state
  if (!offer || offer.playerId !== playerId || !moving(state, playerId)) return refuse('No tile choice for you.')
  // A late retry from another tab must never resolve the next exploration.
  if (offer.preview.offerId !== offerId) return refuse('This tile choice has expired.')
  if (choice !== 0 && choice !== 1) return refuse('Choose one of the two tiles.')
  const tiles = state.items.filter(item => item.sheetName === 'TILES')
  if (tiles[0]?.id !== offer.ids[0] || tiles[1]?.id !== offer.ids[1]) return refuse('The offered tiles have changed.')
  // Shuffle only the remaining tile cards. Unrelated decks keep their exact order.
  const chosen = tiles[choice]
  if (!chosen) return refuse('No such tile in this offer.')
  const [rest, rng] = shuffle(tiles.filter(item => item !== chosen), state.rng)
  const reordered = [chosen, ...rest]
  let i = 0
  const items = state.items.map(item => item.sheetName === 'TILES' ? reordered[i++] ?? item : item)
  const { column, row, pieceIds } = offer
  return explore({ ...restOfState, items, rng },
    { playerId, pieceIds, column, row, ...(at === undefined ? {} : { at }) })
}
