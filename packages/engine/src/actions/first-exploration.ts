import { tileAssetIdForNumber, columnLabel } from '../board.js'
import type { EngineError } from '../errors.js'
import { shuffle } from '../random.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import { activeTurnStatus } from '../state.js'
import type { GameState } from '../state.js'
import { exploreSquare } from './explore.js'
import { exploreGroup } from './travel-group.js'
import type { ExploreGroupInput } from './travel-group.js'

export const FIRST_TILE_CHOICE_RULE = {
  automation: 'firstTileChoice',
  title: 'First exploration: choose 1 of 2 tiles',
  description: 'On your first exploration in Movement, privately choose one of two tiles. The other is shuffled back. Each figure spends 1 movement. Later explorations reveal one tile.',
} as const

export interface TileOffer {
  readonly playerId: string
  readonly pieceIds: readonly string[]
  readonly column: number
  readonly row: number
  readonly ids: readonly [string, string]
  readonly preview: {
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

/** Shared entry for solo and group explorations, including a walk followed by exploration. */
export function beginExploration(state: GameState, input: ExploreGroupInput): Outcome {
  const rule = state.firstTileChoice
  if (rule === undefined) return explore(state, input)
  if (rule.pending !== undefined) return refuse('Finish the open tile choice first.')
  if (!moving(state, input.playerId)) return refuse('Explore during your Movement phase.')
  if (rule.used.includes(input.playerId)) return explore(state, input)

  // Dry run the usual legality, group and rotation logic. No cost, history, token or Spanish credit is committed yet.
  const trial = explore(state, input)
  if (!trial.ok) return trial
  const [one, two] = state.items.filter(item => item.sheetName === 'TILES')
  if (!one || !two) return ok({ ...trial.value, firstTileChoice: { used: [...rule.used, input.playerId] } })
  const a = tileAssetIdForNumber(Number(one.name))
  const b = tileAssetIdForNumber(Number(two.name))
  const placement = trial.value.board.history.slice(state.board.history.length)
    .find(entry => entry.change.kind === 'place' && entry.change.piece.category === 'tile')?.change
  if (!a || !b || placement?.kind !== 'place') return refuse('Missing map tile artwork.')
  const { playerId, column, row, pieceIds } = input
  const pending: TileOffer = {
    playerId, column, row, pieceIds, ids: [one.id, two.id],
    preview: { square: columnLabel(column) + (row + 1), rotation: placement.piece.rotation, assets: [a, b] },
  }
  return ok({ ...state, firstTileChoice: { ...rule, pending } })
}

export function chooseFirstTile(state: GameState, playerId: string, choice: number, at?: string): Outcome {
  const rule = state.firstTileChoice
  const offer = rule?.pending
  if (!rule || !offer || offer.playerId !== playerId || !moving(state, playerId)) return refuse('No tile choice for you.')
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
  return explore({ ...state, items, rng, firstTileChoice: { used: [...rule.used, playerId] } },
    { playerId, pieceIds, column, row, ...(at === undefined ? {} : { at }) })
}
