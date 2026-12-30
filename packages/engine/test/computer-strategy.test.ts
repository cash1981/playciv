/** What a player who knows the game advised the computer (human, 2026-12-26), one test for each piece. */

import { beforeAll, describe, expect, it } from 'vitest'

import { chooseComputerMove, computerStep, computerToMove } from '../src/computer/choose.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { evaluate, readMap } from '../src/computer/evaluate.js'
import { cultureCellCenter } from '../src/board.js'
import { cultureMarkerOf } from '../src/culture-track.js'
import type { Item } from '../src/item.js'
import { movePiece, placePiece, removePiece } from '../src/actions/board.js'
import { resolveAutoVillage } from '../src/actions/village-reward.js'
import { draw } from '../src/actions/draw.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { mapCellOf } from '../src/blockade.js'
import { greatPersonSquaresOf, squareCentre } from '../src/build-options.js'
import { unwrap } from '../src/result.js'
import { turnHolder, turnStatus } from '../src/turn.js'
import { movementOf } from '../src/movement.js'
import { selfPlay } from '../src/computer/self-play.js'
import {
  citiesFirst, coinSafety, cultureStepsWorth, earlyCityWorth, guardedFear, openingWorth, techPathWorth,
} from '../src/computer/strategy.js'
import type { TriedMove } from '../src/computer/strategy.js'
import { buildMoves, phaseMoves, phaseToPlay } from '../src/computer/candidates.js'
import { foundCityCheck, foundingFiguresOf } from '../src/city-founding.js'
import { findBoardAsset } from '../src/board.js'
import { ownCityPieces } from '../src/city-founding.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { Weights } from '../src/computer/weights.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'

const tech = (name: string, level: number) => ({ name, level })
const weights: Weights = { ...DEFAULT_WEIGHTS, openingTrade: 2, earlyCity: 9, techPath: 5, lootRisk: 0.5, techFirst: 0.6, guard: 0.5 }

describe('the advice, piece by piece', () => {
  it('wants trade in the opening, double up to what setup should give, and then no longer', () => {
    const at = (trade: number, turn = 1) => openingWorth(turn, trade, [], weights)
    expect(at(3) - at(2)).toBe(2 * (at(4) - at(3)))
    expect(at(6)).toBeGreaterThan(at(3))
    expect(at(7)).toBe(at(6))
    expect(at(6, 4)).toBe(0)
  })

  it('makes up for a weak start with a policy that brings trade or coins', () => {
    for (const name of ['Expansionsim', 'Organized Religion']) {
      expect(openingWorth(1, 2, [name], weights)).toBeGreaterThan(openingWorth(1, 2, [], weights))
      expect(openingWorth(1, 3, [name], weights)).toBe(openingWorth(1, 3, [], weights))
    }
  })

  it('wants cities early, up to three', () => {
    expect(earlyCityWorth(2, 2, weights)).toBeGreaterThan(earlyCityWorth(2, 1, weights))
    expect(earlyCityWorth(2, 4, weights)).toBe(earlyCityWorth(2, 3, weights))
    expect(earlyCityWorth(9, 3, weights)).toBe(0)
  })

  it('takes Irrigation as the first level 2 tech, and values incense with Chivalry and Metal Casting', () => {
    const base = [tech('Pottery', 1), tech('Currency', 1), tech('Writing', 1)]
    const worth = (name: string, level: number, incense = false) => techPathWorth([...base, tech(name, level)], incense, weights) - techPathWorth(base, incense, weights)
    expect(worth('Irrigation', 2)).toBeGreaterThan(0)
    expect(worth('Democracy', 2)).toBeLessThan(0)
    expect(worth('Metalworking', 1)).toBeGreaterThan(0)
    const withIrrigation = [...base, tech('Irrigation', 2)]
    expect(techPathWorth([...withIrrigation, tech('Democracy', 2)], false, weights)).toBe(techPathWorth(withIrrigation, false, weights))
    expect(worth('Chivalry', 2, true)).toBeGreaterThan(worth('Chivalry', 2, false))
    expect(worth('Metal Casting', 3, true)).toBeGreaterThan(worth('Metal Casting', 3, false))
  })

  it('counts on its coins less the likelier they are to be looted', () => {
    expect(coinSafety(0, weights)).toBe(1)
    expect(coinSafety(0.8, weights)).toBeLessThan(coinSafety(0.2, weights))
  })

  it('holds the costly culture steps back until it has a level 3 tech', () => {
    expect(cultureStepsWorth(3, false, weights)).toBe(3)
    expect(cultureStepsWorth(12, false, weights)).toBeLessThan(12)
    expect(cultureStepsWorth(12, true, weights)).toBe(12)
  })

  it('fears an attack more the nearer it is to a culture victory', () => {
    expect(guardedFear(0, weights)).toBe(weights.fear)
    expect(guardedFear(18, weights)).toBeGreaterThan(guardedFear(9, weights))
  })

  it('switches off completely with its numbers at 0', () => {
    const off = { ...weights, openingTrade: 0, earlyCity: 0, techPath: 0, lootRisk: 0, techFirst: 0, guard: 0 }
    expect(openingWorth(1, 6, ['Expansionsim'], off)).toBe(0)
    expect(earlyCityWorth(1, 3, off)).toBe(0)
    expect(techPathWorth([tech('Irrigation', 2)], true, off)).toBe(0)
    expect(coinSafety(1, off)).toBe(1)
    expect(cultureStepsWorth(12, false, off)).toBe(12)
    expect(guardedFear(18, off)).toBe(off.fear)
  })
})

describe('the computer acting on the advice', () => {
  /** The first movement of a game: the capital stands, and nothing else has happened. */
  let early: { state: GameState; playerId: string }
  beforeAll(() => {
    selfPlay({
      seed: 'advice-early',
      weights: [weights, weights],
      maxTurns: 1,
      step: (state, _seat, playerId) => {
        if (early === undefined && phaseToPlay(state, playerId) === 'MOVEMENT') early = { state, playerId }
        return computerStep(state, playerId, undefined, weights)
      },
    })
  }, 120_000)

  const changed = (state: GameState, playerId: string, change: (player: Playerhand) => Partial<Playerhand>): GameState => ({
    ...state,
    players: state.players.map((player) => (player.playerId === playerId ? { ...player, ...change(player) } : player)),
  })
  /** What one piece of advice adds to the position: its worth with the advice less its worth without that piece. */
  const added = (state: GameState, playerId: string, off: Partial<Weights>): number => {
    const map = readMap(state.board)
    return evaluate(state, playerId, weights, map) - evaluate(state, playerId, { ...weights, ...off }, map)
  }
  /** These techs, with the turn's research done, so that no promise of the next one is counted. */
  const knowing = (names: readonly string[]): GameState => {
    const { state, playerId } = early
    const techs = names.map((name) => ({ ...state.techs.find((tech) => tech.name === name)!, hidden: false, ownerId: playerId }))
    return changed(state, playerId, () => ({ techsChosen: techs, researchTurns: { [names[0]!]: turnStatus(state).currentTurn } }))
  }
  const onStep = (state: GameState, playerId: string, step: number): GameState => {
    const marker = cultureMarkerOf(state, findPlayer(state, playerId)!)!.piece
    const { x } = cultureCellCenter(state.board, step)
    return { ...state, board: { ...state.board, pieces: state.board.pieces.map((piece) => (piece.id === marker.id ? { ...piece, x: x - piece.width / 2 } : piece)) } }
  }

  it('values the trade and the cities of the opening', () => {
    expect(added(early.state, early.playerId, { openingTrade: 0 })).toBeGreaterThan(0)
    expect(added(early.state, early.playerId, { earlyCity: 0 })).toBeGreaterThan(0)
  })

  it('values Irrigation as the first level 2 tech, and marks down another one without it', () => {
    const first = ['Pottery', 'Writing', 'Currency']
    expect(added(knowing([...first, 'Irrigation']), early.playerId, { techPath: 0 })).toBeGreaterThan(0)
    expect(added(knowing([...first, 'Democracy']), early.playerId, { techPath: 0 })).toBeLessThan(0)
  })

  it('values its incense techs the same after it has spent its incense, so it does spend it', () => {
    const state = knowing(['Pottery', 'Writing', 'Irrigation', 'Chivalry'])
    const hut = { ...state.items.find((item) => item.sheetName === 'HUTS')!, name: 'Incense', hidden: true, ownerId: early.playerId } as Item
    const holding = changed(state, early.playerId, (player) => ({ items: [...player.items, hut] }))
    // No incense beside the capital either, so the token is the only incense there is
    const withoutAccess = techPathWorth(findPlayer(state, early.playerId)!.techsChosen, false, weights)
    expect(added(holding, early.playerId, { techPath: 0 })).toBeCloseTo(withoutAccess)
    expect(added(state, early.playerId, { techPath: 0 })).toBeCloseTo(withoutAccess)
  })

  it('counts on its coins less when they can be looted', () => {
    const rich = changed(early.state, early.playerId, (player) => ({ stats: { ...player.stats, coinSources: { ...player.stats.coinSources, bank: 9 } } }))
    expect(added(rich, early.playerId, { lootRisk: 0 })).toBeLessThan(0)
  })

  it('holds the culture that costs trade back until it has a level 3 tech, and fears an attack more the further it is', () => {
    const far = onStep(early.state, early.playerId, 12)
    expect(added(far, early.playerId, { techFirst: 0 })).toBeLessThan(0)
    expect(added(far, early.playerId, { guard: 0 })).toBeLessThan(0)
  })

  /** The computer draws a card of this type: its marker lands in its own area. */
  const drawn = (type: string): { state: GameState; pieceId: string } => {
    const { state, playerId } = early
    const only = { ...state, items: state.items.filter((item) => item.kind !== 'greatperson' || item.type === type) }
    const after = unwrap(draw(only, { playerId, sheetName: 'GREAT_PERSON', confirmedOutOfTurn: true }))
    const known = new Set(state.board.pieces.map((piece) => piece.id))
    return { state: after, pieceId: after.board.pieces.find((piece) => !known.has(piece.id))!.id }
  }
  const cellOf = (state: GameState, pieceId: string) => mapCellOf(state.board, state.board.pieces.find((piece) => piece.id === pieceId)!)

  /** The start of the computer's next turn, past the other player's if they begin it. */
  const nextStartOfTurn = (state: GameState): GameState => {
    const { playerId } = early
    const turnNumber = turnStatus(state).currentTurn
    const next = state.players.reduce(
      (game, player) => unwrap(markPhasesDone(game, { playerId: player.playerId, turnNumber, upToPhase: 'RESEARCH' })),
      state,
    )
    const holder = turnHolder(next)!.playerId
    return holder === playerId ? next : unwrap(markPhasesDone(next, { playerId: holder, turnNumber: turnStatus(next).currentTurn, upToPhase: 'SOT' }))
  }

  it('puts a new Great Person on an empty square of its city at once', () => {
    const { state, pieceId } = drawn('General')
    const { playerId } = early
    expect(cellOf(state, pieceId)).toBeNull()
    expect(computerToMove(state, playerId)).toBe(true)
    const move = chooseComputerMove(state, playerId, weights)!
    expect(move).toMatchObject({ kind: 'placeGreatPerson', pieceId })
    const placed = unwrap(applyComputerMove(state, playerId, move))
    const empty = greatPersonSquaresOf(state, findPlayer(state, playerId)!).filter((square) => square.replaces === undefined)
    const cell = cellOf(placed, pieceId)!
    expect(empty.map(({ column, row }) => `${column},${row}`)).toContain(`${cell.column},${cell.row}`)
    expect(chooseComputerMove(placed, playerId, weights)?.kind).not.toBe('placeGreatPerson')
  }, 120_000)

  it('waits for the start of a turn to put back one that has been pushed off the map', () => {
    const { state, pieceId } = drawn('General')
    const { playerId } = early
    const placed = unwrap(applyComputerMove(state, playerId, chooseComputerMove(state, playerId, weights)!))
    const held = state.board.pieces.find((piece) => piece.id === pieceId)!
    const back = unwrap(movePiece(placed, { playerId, pieceId, x: held.x, y: held.y }))
    expect(phaseToPlay(back, playerId)).toBe('MOVEMENT')
    expect(chooseComputerMove(back, playerId, weights)?.kind).not.toBe('placeGreatPerson')
    const mine = nextStartOfTurn(back)
    expect(phaseToPlay(mine, playerId)).toBe('SOT')
    expect(chooseComputerMove(mine, playerId, weights)).toMatchObject({ kind: 'placeGreatPerson', pieceId })
  }, 120_000)

  it('keeps one there was no square for until a start of turn, also when a square is freed before', () => {
    const { playerId } = early
    const empty = greatPersonSquaresOf(early.state, findPlayer(early.state, playerId)!).filter((square) => square.replaces === undefined)
    // Two kinds of building, as the box holds only a few of each
    const full = empty.reduce((game, square, index) => {
      const centre = squareCentre(game.board, square)
      const assetId = index < 4 ? 'buildings/barracks' : 'buildings/library'
      return unwrap(placePiece(game, { playerId, assetId, x: centre.x - 20, y: centre.y - 20 }))
    }, early.state)
    const only = { ...full, items: full.items.filter((item) => item.kind !== 'greatperson' || item.type === 'General') }
    const gained = unwrap(draw(only, { playerId, sheetName: 'GREAT_PERSON', confirmedOutOfTurn: true }))
    expect(chooseComputerMove(gained, playerId, weights)?.kind).not.toBe('placeGreatPerson')
    const freed = unwrap(removePiece(gained, { playerId, pieceId: full.board.pieces.at(-1)!.id }))
    expect(phaseToPlay(freed, playerId)).toBe('MOVEMENT')
    expect(chooseComputerMove(freed, playerId, weights)?.kind).not.toBe('placeGreatPerson')
    expect(chooseComputerMove(nextStartOfTurn(freed), playerId, weights)?.kind).toBe('placeGreatPerson')
  }, 120_000)

  it('puts one from a village on the map at once, though the village token is taken off after it', () => {
    const { playerId } = early
    const only = { ...early.state, items: early.state.items.filter((item) => item.kind !== 'greatperson' || item.type === 'General') }
    const centre = squareCentre(only.board, { column: 0, row: 0 })
    const withToken = unwrap(placePiece(only, { playerId, assetId: 'resources/village', x: centre.x - 10, y: centre.y - 10 }))
    const piece = withToken.board.pieces.at(-1)!
    const card = withToken.items.find((item) => item.kind === 'village')!
    const worked = resolveAutoVillage(withToken, playerId, { piece, cell: { column: 0, row: 0 }, sheet: 'VILLAGES' }, card as never, 'greatperson', 'A1', undefined)!
    expect(worked.state.board.history.at(-1)!.change.kind).toBe('remove')
    expect(chooseComputerMove(worked.state, playerId, weights)?.kind).toBe('placeGreatPerson')
  }, 120_000)

  it('keeps the General when it may choose between Great Persons', () => {
    const { state, playerId } = early
    const cards = ['Scientist', 'General'].map(
      (type) => ({ ...state.items.find((item) => item.kind === 'greatperson' && item.type === type)!, ownerId: playerId, hidden: true }) as Item,
    )
    const offered = changed(state, playerId, (player) => ({
      items: [...player.items, ...cards],
      pendingRewards: [{ id: 'village:test', kind: 'greatPerson', level: 1, step: 1, candidateIds: cards.map((card) => card.id), keep: 1 }],
    }))
    expect(chooseComputerMove(offered, playerId, weights)).toMatchObject({ kind: 'action', action: 'chooseReward', payload: { itemId: cards[1]!.id } })
  }, 120_000)
})

describe('the order the figures move in while a city is missing', () => {
  /** The first movement moment of some game where `wanted` picks a move out of those the computer could make. */
  const momentWhere = (wanted: (state: GameState, playerId: string, tried: readonly TriedMove[]) => boolean) => {
    for (let game = 0; game < 40; game++) {
      let found: { state: GameState; playerId: string; tried: readonly TriedMove[] } | undefined
      selfPlay({
        seed: `advice-order-${game}`,
        weights: [weights, weights],
        maxTurns: 3,
        step: (state, _seat, playerId) => {
          if (found === undefined && phaseToPlay(state, playerId) === 'MOVEMENT') {
            const tried = phaseMoves(state, playerId, 'MOVEMENT').flatMap((move): TriedMove[] => {
              const next = applyComputerMove(state, playerId, move)
              return next.ok ? [{ move, score: 1, next: next.value }] : []
            })
            if (wanted(state, playerId, tried)) found = { state, playerId, tried }
          }
          return computerStep(state, playerId, undefined, weights)
        },
      })
      if (found !== undefined) return found
    }
    throw new Error('No game had such a moment')
  }

  const pieceOf = (state: GameState, id: string): string => state.board.pieces.find((piece) => piece.id === id)?.assetId ?? ''
  const movedBy = (state: GameState, move: TriedMove['move']): readonly string[] =>
    move.kind === 'travel' || move.kind === 'explore' ? move.pieceIds.map((id) => pieceOf(state, id)) : []
  const canFound = (state: GameState, playerId: string): boolean => {
    const player = findPlayer(state, playerId)
    return player !== undefined && foundingFiguresOf(state, player).some((figure) => foundCityCheck(state, player, figure).ok)
  }
  /** The figure that can found a city where the move took it: a move that only lets another one do so does not count. */
  const settlerThere = ({ move, next }: TriedMove, playerId: string): string | undefined => {
    const player = findPlayer(next, playerId)!
    return move.kind === 'travel'
      ? foundingFiguresOf(next, player).find((figure) => move.pieceIds.includes(figure.id) && foundCityCheck(next, player, figure).ok)?.id
      : undefined
  }
  const reaches = (option: TriedMove, playerId: string): boolean => settlerThere(option, playerId) !== undefined
  /** Whether the scout that got there still has somewhere to walk: without that, "it stays" proves nothing. */
  const couldWalkOn = (option: TriedMove, playerId: string): boolean => {
    const id = settlerThere(option, playerId)!
    return phaseMoves(option.next, playerId, 'MOVEMENT').some((move) => (move.kind === 'travel' || move.kind === 'explore') && move.pieceIds.includes(id))
  }

  const byArmy = (state: GameState, move: TriedMove['move'] | null | undefined): boolean =>
    move?.kind === 'explore' && movedBy(state, move).every((asset) => asset.endsWith('army'))
  const worth = (option: TriedMove, playerId: string): number => evaluate(option.next, playerId, weights, readMap(option.next.board))

  it('explores with the army before the scout moves, even when the scout move looks better', () => {
    // A moment where the position values alone would send the scout first, so that only the order can explain the exploration
    const { state, playerId, tried } = momentWhere((state, playerId, tried) => {
      if (canFound(state, playerId) || tried.some((option) => reaches(option, playerId)) || !tried.some(({ move }) => byArmy(state, move))) return false
      const [best] = [...tried].sort((a, b) => worth(b, playerId) - worth(a, playerId))
      return movedBy(state, best!.move).some((asset) => asset.endsWith('scout'))
    })
    expect(byArmy(state, chooseComputerMove(state, playerId, weights))).toBe(true)
    const liked = tried.map((option) => ({ ...option, score: movedBy(state, option.move).some((asset) => asset.endsWith('scout')) ? 100 : -1 }))
    const { urged } = citiesFirst(state, playerId, liked, 0, weights)
    expect(urged?.move.kind).toBe('explore')
    expect(movedBy(state, urged!.move).every((asset) => asset.endsWith('army'))).toBe(true)
    expect(citiesFirst(state, playerId, liked, 0, { ...weights, earlyCity: 0 })).toEqual({ tried: liked })
  }, 120_000)

  it('finishes the figure it has started before it moves another, which would end its move', () => {
    const started = (state: GameState): readonly string[] =>
      state.board.pieces.filter((piece) => {
        const movement = movementOf(piece, turnStatus(state).currentTurn)
        return movement !== null && !movement.locked && movement.used > 0
      }).map((piece) => piece.id)
    const ofThose = (move: TriedMove['move'] | null | undefined, ids: readonly string[]): boolean =>
      (move?.kind === 'travel' || move?.kind === 'explore') && move.pieceIds.every((id) => ids.includes(id))
    // A moment where the started figure still has somewhere worth going, and yet some other figure's move looks better
    const { state, playerId } = momentWhere((state, playerId, tried) => {
      const mine = started(state).filter((id) => findPlayer(state, playerId)!.color?.toLowerCase() === pieceOf(state, id).split('/').pop()!.replace(/army|scout/, ''))
      if (mine.length === 0) return false
      const stay = evaluate(state, playerId, weights, readMap(state.board))
      const [best] = [...tried].sort((a, b) => worth(b, playerId) - worth(a, playerId))
      return !ofThose(best?.move, mine) && tried.some((option) => option.move.kind === 'travel' && ofThose(option.move, mine) && worth(option, playerId) > stay + 1)
    })
    expect(ofThose(chooseComputerMove(state, playerId, weights), started(state))).toBe(true)
  }, 120_000)

  it('steps one army up to unexplored land and opens it, before the scout takes the city square it has', () => {
    const canExplore = (state: GameState, playerId: string) => phaseMoves(state, playerId, 'MOVEMENT').some((move) => byArmy(state, move))
    const stepsUp = ({ move, next }: TriedMove, state: GameState, playerId: string): boolean =>
      move.kind === 'travel' && move.pieceIds.length === 1 && movedBy(state, move)[0]!.endsWith('army') && canExplore(next, playerId)
    // No army can open anything from where it stands, one can after a step, and a scout has a place for a city in reach
    const { state, playerId, tried } = momentWhere((state, playerId, tried) =>
      !canFound(state, playerId) && !canExplore(state, playerId)
      && tried.some((option) => stepsUp(option, state, playerId)) && tried.some((option) => reaches(option, playerId)))
    const { urged } = citiesFirst(state, playerId, tried.map((option) => ({ ...option, score: reaches(option, playerId) ? 100 : -1 })), 0, weights)
    expect(urged !== undefined && stepsUp(urged, state, playerId)).toBe(true)
    expect(canExplore(urged!.next, playerId)).toBe(true)
  }, 120_000)

  it('takes the scout to a place for a city once there is nothing for an army to open, and leaves it there', () => {
    // A scout, as an army that may found cities itself is another matter
    const scoutReaches = (option: TriedMove, state: GameState, playerId: string): boolean =>
      reaches(option, playerId) && movedBy(state, option.move).every((asset) => asset.endsWith('scout')) && couldWalkOn(option, playerId)
    const { state, playerId, tried } = momentWhere((state, playerId, tried) =>
      !canFound(state, playerId) && tried.some((option) => scoutReaches(option, state, playerId)))
    const open = tried.filter((option) => scoutReaches(option, state, playerId))
    // An exploration with the army comes before even that: there may be a better place under it
    const exploring = tried.filter(({ move }) => byArmy(state, move))
    if (exploring.length > 0) expect(byArmy(state, citiesFirst(state, playerId, [...open, ...exploring], 0, weights).urged?.move)).toBe(true)
    const { urged } = citiesFirst(state, playerId, open, 0, weights)
    expect(urged && reaches(urged, playerId)).toBe(true)

    const there = urged!.next
    const scout = settlerThere(urged!, playerId)!
    const onwards = phaseMoves(there, playerId, 'MOVEMENT').map((move): TriedMove => ({ move, score: 1, next: there }))
    const ofTheScout = ({ move }: TriedMove): boolean => (move.kind === 'travel' || move.kind === 'explore') && move.pieceIds.includes(scout)
    expect(onwards.some(ofTheScout)).toBe(true)
    expect(citiesFirst(there, playerId, onwards, 0, weights).tried.some(ofTheScout)).toBe(false)

    // Under the Republic an army on the same place could found the city too: one of them waiting is enough
    const figure = there.board.pieces.find((piece) => piece.id === scout)!
    const army = there.board.pieces.find((piece) => piece.assetId === figure.assetId.replace('scout', 'army'))!
    const republic: GameState = {
      ...there,
      players: there.players.map((player) => (player.playerId === playerId ? { ...player, government: 'Republic' } : player)),
      board: { ...there.board, pieces: there.board.pieces.map((piece) => (piece.id === army.id ? { ...piece, x: figure.x, y: figure.y } : piece)) },
    }
    const armyMove: TriedMove = { move: { kind: 'travel', pieceIds: [army.id], column: 0, row: 0, route: [] }, score: 1, next: republic }
    expect(citiesFirst(republic, playerId, [armyMove], 0, weights).tried).toEqual([armyMove])
  }, 120_000)
})

describe('scouts once the cities are founded', () => {
  const buildsScout = (state: GameState, playerId: string): boolean =>
    buildMoves(state, findPlayer(state, playerId)!).some((move) =>
      move.kind === 'action' && (move.payload as { readonly item?: { readonly kind: string } }).item?.kind === 'scout')

  /** The player with one city more: on the first square of the map where the piece counts as one. */
  const withCity = (state: GameState, playerId: string, piece: 'city2' | 'metropolis2'): GameState => {
    const count = (each: GameState): number => ownCityPieces(each, findPlayer(each, playerId)!).length
    const assetId = `cities/${findPlayer(state, playerId)!.color!.toLowerCase()}${piece}`
    const asset = findBoardAsset(assetId)!
    for (let row = 0; row < 20; row++) {
      for (let column = 0; column < 20; column++) {
        const centre = squareCentre(state.board, { column, row })
        const placed = placePiece(state, { playerId, assetId, x: centre.x - asset.width / 2, y: centre.y - asset.height / 2 })
        if (placed.ok && count(placed.value) > count(state)) return placed.value
      }
    }
    throw new Error(`no square for ${assetId}`)
  }

  it('may be built with two cities, and not with three', () => {
    let moment: { readonly state: GameState; readonly playerId: string } | undefined
    selfPlay({
      seed: 'spare-scout',
      weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS],
      maxTurns: 3,
      step: (state, _seat, playerId) => {
        if (moment === undefined && phaseToPlay(state, playerId) === 'CM' && buildsScout(state, playerId)) moment = { state, playerId }
        return computerStep(state, playerId)
      },
    })
    const { state, playerId } = moment!
    const two = withCity(state, playerId, 'city2')
    expect(buildsScout(two, playerId)).toBe(true)
    const three = withCity(two, playerId, 'metropolis2')
    expect(ownCityPieces(three, findPlayer(three, playerId)!)).toHaveLength(3)
    expect(buildsScout(three, playerId)).toBe(false)
    expect(buildMoves(three, findPlayer(three, playerId)!).length).toBeGreaterThan(0)
  }, 120_000)
})
