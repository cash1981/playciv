/** The mirrored match the benchmark measures with (`scripts/mirror.ts`). */
import { describe, expect, it } from 'vitest'

import { argsFor, parseBenchmarkArgs, playBenchmarkGame } from '../scripts/benchmark-computer.js'
import { MIRRORABLE, mirrorCivilization, mirrorSteps, mirrored } from '../scripts/mirror.js'
import type { MirrorPlan } from '../scripts/mirror.js'
import { dealStartingCivs } from '../src/actions/draw.js'
import { mapCellOf } from '../src/blockade.js'
import { TOKEN_ASSET_IDS } from '../src/actions/tile-tokens.js'
import { WHITE_SCOUT_ID, slotOrigin, tileAssetIdForNumber, whiteFigureIsOf } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { computerStep } from '../src/computer/choose.js'
import { selfPlay } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { createGame } from '../src/create-game.js'
import type { GameState } from '../src/state.js'
import { displayedSquare } from '../src/terrain.js'
import { tileHasRelic, tileTokenSquares } from '../src/tile-icons.js'

const weights = [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS] as const

interface Played {
  readonly state: GameState
  readonly plan: MirrorPlan
  readonly dealt: GameState
  /** By the corner of a tile: who explored it. */
  readonly explorers: ReadonlyMap<string, string>
  /** Every white figure that was on a map square at any time: one is gone once it has founded a city. */
  readonly white: readonly BoardPiece[]
}

/** A mirrored game played for a number of turns, with the tiles it was dealt. */
function play(seed: string, maxTurns: number, civilization = 'Germans'): Played {
  let plan: MirrorPlan | undefined
  let dealt: GameState | undefined
  const steps = mirrorSteps(() => plan!, [computerStep, computerStep])
  const explorers = new Map<string, string>()
  const white = new Map<string, BoardPiece>()
  const game = selfPlay({
    seed,
    weights,
    maxTurns,
    prepare: (state) => {
      const set = mirrored(state, mirrorCivilization(seed, civilization))
      plan = set.plan
      dealt = set.state
      return set.state
    },
    step: (state, seat, playerId) => {
      const result = steps[seat]!(state, playerId, undefined, weights[seat]!, 'full')
      if (result.ok) {
        for (const piece of result.value.state.board.pieces) {
          const corner = `${piece.x},${piece.y}`
          if (piece.category === 'tile' && !explorers.has(corner)) explorers.set(corner, playerId)
          if (piece.assetId.startsWith('figures/white') && mapCellOf(result.value.state.board, piece) !== null) white.set(piece.id, piece)
        }
      }
      return result
    },
  })
  expect(game.stuck).toBeNull()
  return { state: game.state, plan: plan!, dealt: dealt!, explorers, white: [...white.values()] }
}

const tileName = (state: GameState, id: string): string => {
  const item = [...state.items, ...state.discardedItems].find((candidate) => candidate.id === id)
  return item !== undefined && item.kind === 'tile' ? item.name : ''
}

/**
 * What the plan put under the token that lay on a square such as "J6", and who explored its tile. Nothing for a square
 * with no printed token of the plan's (a home tile, or an empty square): a culture card put that village there.
 */
function planned({ state, plan, explorers }: Played, square: string): { readonly card: string; readonly explorer: string } | undefined {
  const column = square.charCodeAt(0) - 65
  const row = Number(square.slice(1)) - 1
  for (const [pair, both] of plan.slots.entries()) {
    for (const side of [0, 1] as const) {
      const slot = both[side]
      if (column < slot.x || column >= slot.x + 4 || row < slot.y || row >= slot.y + 4) continue
      const [x, y] = slotOrigin(state.board, slot)
      const tile = state.board.pieces.find((piece) => piece.category === 'tile' && piece.x === x && piece.y === y)!
      const index = tileTokenSquares(tile.assetId)
        .filter(({ assetId }) => assetId === TOKEN_ASSET_IDS.hut || assetId === TOKEN_ASSET_IDS.village)
        .findIndex((printed) => {
          const [down, across] = displayedSquare(printed.row, printed.column, tile.rotation)
          return down === row - slot.y && across === column - slot.x
        })
      return index < 0 ? undefined : { card: plan.tokens[pair]![index]![side], explorer: explorers.get(`${x},${y}`)! }
    }
  }
  return undefined
}

describe('a mirrored match', () => {
  it('lays the same tiles on the squares that mirror each other, and others in the next game', () => {
    const { plan, dealt } = play('mirror-one', 0)
    expect(plan.slots).toHaveLength(3)
    for (const [first, second] of plan.tiles) expect(tileName(dealt, first)).toBe(tileName(dealt, second))
    const names = (seeded: Played) => seeded.plan.tiles.map(([id]) => tileName(seeded.dealt, id))
    expect(names(play('mirror-two', 0))).not.toEqual(names(play('mirror-one', 0)))
  })

  it('deals no tile with a relic, which could not lie twice', () => {
    for (let seed = 0; seed < 30; seed++) {
      const game = createGame({
        name: `${seed}`,
        numOfPlayers: 2,
        seed: `${seed}`,
        players: [
          { playerId: 'a', username: 'A', color: 'Red' },
          { playerId: 'b', username: 'B', color: 'Blue' },
        ],
      })
      const { state, plan } = mirrored(dealStartingCivs(game), 'Germans')
      for (const [id] of plan.tiles) expect(tileHasRelic(tileAssetIdForNumber(Number(tileName(state, id)))!)).toBe(false)
    }
  })

  it('draws the tile its square has, and the card under a token, whoever gets there', () => {
    let crossings = 0
    for (const seed of ['mirror-one', 'mirror-two', 'mirror-three', 'mirror-four']) {
      const game = play(seed, 30)
      for (const tile of game.state.board.pieces.filter((piece) => piece.category === 'tile')) {
        const pair = game.plan.slots.findIndex((both) =>
          both.some((slot) => tile.x === slotOrigin(game.state.board, slot)[0] && tile.y === slotOrigin(game.state.board, slot)[1]))
        expect(pair).toBeGreaterThanOrEqual(0)
        expect(tile.assetId).toBe(tileAssetIdForNumber(Number(tileName(game.dealt, game.plan.tiles[pair]![0]))))
      }
      expect(game.state.tokenCollections?.length).toBeGreaterThan(0)
      // Only the first token taken from a square is the plan's: a culture card may put a new village there afterwards
      const taken = new Set<string>()
      for (const collection of game.state.tokenCollections ?? []) {
        if (taken.has(collection.square)) continue
        taken.add(collection.square)
        const token = planned(game, collection.square)
        if (token === undefined) continue
        expect(collection.itemId).toBe(token.card)
        if (token.explorer !== collection.playerId) crossings++
      }
    }
    // A token on a tile the other seat explored is the case a memory of each seat's own would miss
    expect(crossings).toBeGreaterThan(0)
  }, 600_000)

  it.each(['Spanish', 'Russians'])('gives both of two %s a white figure of their own', (civilization) => {
    const { state, white } = play('mirror-one', 6, civilization)
    expect(white.map((piece) => piece.ownerId).sort()).toEqual(state.players.map((player) => player.playerId).sort())
    for (const piece of white) {
      expect(state.players.filter((player) => whiteFigureIsOf(player, piece)).map((player) => player.playerId)).toEqual([piece.ownerId])
    }
  }, 300_000)

  it('leaves a white figure that names no one to its civilization, as in every real game', () => {
    const piece = { assetId: WHITE_SCOUT_ID }
    expect(whiteFigureIsOf({ playerId: 'a', civilization: { name: 'Spanish' } }, piece)).toBe(true)
    expect(whiteFigureIsOf({ playerId: 'a', civilization: { name: 'Germans' } }, piece)).toBe(false)
  })

  it('has both seats play the civilization', () => {
    const [spec] = parseBenchmarkArgs(['--seed', 'mirror-one', '--seats', 'ab', '--mirror', '--civilization', 'Germans']).games
    const least = { effort: 'least', weights: DEFAULT_WEIGHTS } as const
    expect(playBenchmarkGame(spec!, [least, least], 2, { civilization: 'Germans' }).civilizations).toEqual(['Germans', 'Germans'])
  }, 120_000)

  it('takes every civilization, and no other name', () => {
    expect(MIRRORABLE).toHaveLength(16)
    expect(() => parseBenchmarkArgs(['--mirror', '--civilization', 'Atlanteans'])).toThrow('cannot be mirrored')
  })

  it('reads how far each side looks, for the effort that looks ahead', () => {
    expect(parseBenchmarkArgs(['--a', 'deep', '--a-plan', '6,4,3']).budgets).toEqual([{ lines: 6, further: 4, guesses: 3 }, { lines: 3, further: 2, guesses: 2 }])
    expect(() => parseBenchmarkArgs(['--a', 'deep', '--a-plan', '6,4'])).toThrow('lines,further,guesses')
    expect(() => parseBenchmarkArgs(['--a-plan', '6,4,3'])).toThrow('--a-plan is for --a deep')
  })

  it('gives each process the same arguments with its own seeds', () => {
    expect(argsFor(['--mirror', '--pairs', '4', '--jobs=2', '--a', 'deep', '--seed-prefix', 'x'], ['-x-0', 'y']))
      .toEqual(['--mirror', '--a', 'deep', '--seed=-x-0', '--seed=y'])
  })
})
