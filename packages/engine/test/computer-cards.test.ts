/**
 * The computer's culture cards and Great Persons (issue #195), after the game owner's advice of 2026-12-31: what each card is
 * aimed at, what is cancelled, what is done in a battle, and the loot that stops a research.
 */

import { openPhaseOf } from '../src/sot.js'
import { describe, expect, it } from 'vitest'

import { endBattleAction, initiateBattle, killArenaUnit, placeUnitInArena } from '../src/actions/arena.js'
import { placePiece } from '../src/actions/board.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { chooseSocialPolicy, chooseTech, revealSocialPolicy, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { performAssistedAction } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { squareCentre } from '../src/build-options.js'
import { cancelForComputer, computerCancelOf } from '../src/computer/cancel.js'
import { evaluate, readMap, victoryInReach } from '../src/computer/evaluate.js'
import { strikeAwaiting, targetInReach } from '../src/computer/building-worth.js'
import { openChoices, pairedCardMoves, phaseMoves, phaseToPlay } from '../src/computer/candidates.js'
import { chooseBattleMove } from '../src/computer/battle.js'
import { chooseComputerMove, computerStep, computerToMove } from '../src/computer/choose.js'
import { selfPlay } from '../src/computer/self-play.js'
import { strikeMove } from '../src/computer/card-strikes.js'
import { applyComputerMove } from '../src/computer/moves.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { cancellationHistory } from '../src/cancellation.js'
import { imagine } from '../src/computer/imagine.js'
import { publicSeed } from '../src/computer/seed.js'
import { unwrap } from '../src/result.js'
import { findPlayer, toPlayerView, withPlayer } from '../src/state.js'
import type { GameState, UnderToken } from '../src/state.js'
import { startPlayerOf, turnStatus } from '../src/turn.js'
import { tileTerrainGrid } from '../src/terrain.js'

import { withCardInHand, withSheetCoins, withVillageInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as A, KARANDRAS1 as B, ITCHI, firstCivGame } from './fixture.js'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((candidate, index) => ({
      ...candidate,
      color: colours[index] ?? 'Yellow',
      stats: { ...candidate.stats, mvmt: '2', stacking: 4 },
    })),
  }
}

/** Puts an asset on a square of the map, centred on it. A is Red and B is Blue. */
function put(state: GameState, assetId: string, column: number, row: number, playerId = A): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  const x = Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2)
  const y = Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2)
  return unwrap(placePiece(state, { playerId, assetId, x, y }))
}

const idsOf = (state: GameState, assetId: string): readonly string[] =>
  state.board.pieces.filter((piece) => piece.assetId === assetId).map((piece) => piece.id)

const holding = (state: GameState, playerId: string, ...names: readonly string[]) =>
  names.reduce(
    (held, name) => {
      const given = withCardInHand(held.state, name, playerId)
      return { state: given.state, ids: [...held.ids, given.itemId] }
    },
    { state, ids: [] as string[] },
  )

const payloadOf = (move: ComputerMove | null): Record<string, unknown> =>
  move?.kind === 'action' ? (move.payload as unknown as Record<string, unknown>) : {}

const strike = (state: GameState, playerId = B) => strikeMove(state, playerId, DEFAULT_WEIGHTS)

describe('the cards aimed at a target', () => {
  it('defects the army that can reach the computer, and keeps the card while nothing threatens', () => {
    const inMovement = (state: GameState) => unwrap(markPhasesDone(state, { playerId: B, turnNumber: 1, upToPhase: 'CM' }))
    const near = inMovement(put(put(coverMap(game()), 'figures/redarmy', 2, 1), 'figures/bluearmy', 0, 1, B))
    const held = holding(near, B, 'Defection')

    const move = strike(held.state)
    expect(payloadOf(move)).toMatchObject({ itemId: held.ids[0], targets: [A], defection: { pieceIds: idsOf(held.state, 'figures/redarmy') } })
    expect(applyComputerMove(held.state, B, move!).ok).toBe(true)

    const alone = holding(inMovement(put(coverMap(game()), 'figures/bluearmy', 0, 1, B)), B, 'Defection')
    expect(strike(alone.state)).toBeNull()
  })

  it('sabotages the Barracks before any other building', () => {
    let state = put(coverMap(game()), 'cities/redcity2', 2, 1)
    state = put(state, 'buildings/barracks', 3, 1)
    state = put(state, 'buildings/library', 3, 2)
    const held = holding(put(state, 'figures/bluearmy', 0, 1, B), B, 'Sabotage')

    expect(payloadOf(strike(held.state))).toMatchObject({ sabotage: { pieceIds: idsOf(held.state, 'buildings/barracks') } })
  })

  it('values ending its movement within reach of a building it could sabotage', () => {
    const city = put(put(coverMap(game()), 'cities/redcity2', 2, 1), 'buildings/barracks', 3, 1)
    const reach = (column: number) => {
      const { state } = holding(put(city, 'figures/bluearmy', column, 1, B), B, 'Sabotage')
      return targetInReach(state, findPlayer(state, B)!)
    }

    expect(reach(0)).toBeGreaterThan(0)
    expect(reach(10)).toBe(0)
  })

  it('comes within reach for that only when nobody moves after it', () => {
    let state = put(put(coverMap(game()), 'cities/redcity2', 2, 1), 'buildings/barracks', 3, 1)
    state = holding(put(state, 'figures/bluearmy', 0, 1, B), B, 'Sabotage').state
    const awaiting = (at: GameState) => strikeAwaiting(at, findPlayer(at, B)!)

    const moved = (at: GameState, playerId: string) => unwrap(markPhasesDone(at, { playerId, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    const rivals = state.players.map((player) => player.playerId).filter((playerId) => playerId !== B)

    // One rival is still to move
    const waiting = rivals.slice(1).reduce(moved, state)
    const last = rivals.reduce(moved, state)
    expect(awaiting(waiting)).toBe(0)
    expect(awaiting(last)).toBeGreaterThan(0)

    // And it is worth that much more to the computer: what the card adds to the position, with and without a rival still to move
    const map = readMap(state.board)
    const added = (at: GameState) => {
      const holder = findPlayer(at, B)!
      const without = withPlayer(at, { ...holder, items: holder.items.filter((item) => !('name' in item && item.name === 'Sabotage')) })
      return evaluate(at, B, DEFAULT_WEIGHTS, map) - evaluate(without, B, DEFAULT_WEIGHTS, map)
    }
    expect(added(last)).toBeGreaterThan(added(waiting))
  })

  /** A rival city beside a forest of tiles/Aztec. */
  function forestCity() {
    const grid = tileTerrainGrid('tiles/Aztec')!
    const row = grid.findIndex((cells) => cells.includes('forest'))
    const column = grid[row]!.indexOf('forest')
    const base = firstCivGame()
    const slot = base.board.slots[0]!
    const [x, y] = slotOrigin(base.board, slot)
    const laid = unwrap(placePiece(game(), { playerId: A, assetId: 'tiles/Aztec', x, y }))
    // The city stands beside the forest, towards the inside of the tile
    const city = { column: slot.x + (column > 0 ? column - 1 : column + 1), row: slot.y + row }
    const centre = squareCentre(laid.board, city)
    const asset = findBoardAsset('cities/redcity2')!
    const state = unwrap(placePiece(laid, { playerId: A, assetId: asset.id, x: centre.x - asset.width / 2, y: centre.y - asset.height / 2 }))
    return { state, city }
  }

  it.each(['Drought', 'Deforestation', 'Flooding'])('puts %s on a square of the rival city, and never of its own', (name) => {
    const { state, city } = forestCity()
    const theirs = holding(state, B, name)
    const square = payloadOf(strike(theirs.state))['disasterSquare'] as { column: number; row: number } | undefined
    expect(square).toBeDefined()
    expect(Math.max(Math.abs(square!.column - city.column), Math.abs(square!.row - city.row))).toBe(1)
    // Red holds the same card: its own city is the only one, so it stays in the hand
    expect(strike(holding(state, A, name).state, A)).toBeNull()
  })

  it('sends Roaming Horde at an army rather than a city, and never at a walled city alone', () => {
    const scene = (...placed: readonly (readonly [string, number])[]) => {
      const state = placed.reduce((at, [asset, column]) => put(at, asset, column, 1), put(coverMap(game()), 'resources/village', 6, 1))
      return holding(unwrap(markPhasesDone(state, { playerId: B, turnNumber: 1, upToPhase: 'CM' })), B, 'Roaming Horde').state
    }

    expect(payloadOf(strike(scene(['cities/redcitywalled2', 3])))).toEqual({})
    expect(payloadOf(strike(scene(['cities/redcitywalled2', 3], ['figures/redarmy', 4])))).toMatchObject({ horde: { column: 4, row: 1, kind: 'army' } })
  })

  it('sends an army that threatens its city away with Disoriented', () => {
    const state = put(put(coverMap(game()), 'cities/bluecity2', 2, 2, B), 'figures/redarmy', 4, 2)
    const at = unwrap(markPhasesDone(state, { playerId: B, turnNumber: 1, upToPhase: 'TRADE' }))

    const payload = payloadOf(strike(holding(at, B, 'Disoriented').state))
    expect(payload['from']).toEqual({ column: 4, row: 2 })
    const to = payload['to'] as { column: number; row: number }
    expect(Math.abs(to.column - 2) + Math.abs(to.row - 2)).toBeGreaterThan(2)
  })

  /** tiles/Aztec, and a square of it by row and column of the tile. */
  function aztec() {
    const state = game()
    const slot = state.board.slots[0]!
    const [x, y] = slotOrigin(state.board, slot)
    const at = (row: number, column: number) => [slot.x + column, slot.y + row] as const
    return { state: unwrap(placePiece(state, { playerId: A, assetId: 'tiles/Aztec', x, y })), at }
  }

  it('places a Barbarian Encampment in the way of a rival scout', () => {
    const { state, at } = aztec()
    const held = holding(put(state, 'figures/redscout', ...at(3, 3)), B, 'Barbarian Encampment')

    expect(payloadOf(strike(held.state))['disasterSquare']).toBeDefined()
  })

  it('places a Barbarian Encampment beside an army that beats it easily, when there is no scout to stop', () => {
    const { state: laid, at } = aztec()
    const [column, row] = at(2, 1)
    let state = put(laid, 'figures/bluearmy', column, row, B)
    state = put(put(state, 'buildings/barracks', 0, 6, B), 'buildings/barracks', 2, 6, B)
    for (let i = 0; i < 3; i++) state = unwrap(draw(state, { playerId: B, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))

    const square = payloadOf(strike(holding(state, B, 'Barbarian Encampment').state))['disasterSquare'] as { column: number; row: number } | undefined
    expect(square).toBeDefined()
    expect(Math.abs(square!.column - column) + Math.abs(square!.row - row)).toBeLessThanOrEqual(2)
  })

  it('plays Nikola Tesla when moving a tech down opens a higher level', () => {
    const base = game()
    const tech = (level: number, skip = 0) => base.techs.filter((candidate) => candidate.level === level)[skip]!
    const known = [tech(1), tech(1, 1), tech(2)].map((entry) => ({ ...entry, hidden: false, ownerId: A }))
    const turns = { [known[0]!.name]: 0, [known[1]!.name]: 0, [known[2]!.name]: 1 }
    const state = unwrap(markPhasesDone(
      withPlayer(base, { ...findPlayer(base, A)!, techsChosen: known, researchTurns: turns, stats: { ...findPlayer(base, A)!.stats, trade: 20 } }),
      { playerId: A, turnNumber: 1, upToPhase: 'MOVEMENT' },
    ))

    expect(payloadOf(strike(holding(state, A, 'Nikola Tesla').state, A))).toMatchObject({ tech: known[2]!.name })
  })

  it('arms Marie Curie when Atomic Theory has no Uranium but there is another resource', () => {
    const base = game()
    const atomic = { ...base.techs.find((candidate) => candidate.name === 'Atomic Theory')!, hidden: false, ownerId: A }
    const state = withPlayer(base, { ...findPlayer(base, A)!, techsChosen: [atomic] })
    const armed = holding(withVillageInHand(state, 'Iron', A).state, A, 'Marie Curie')

    expect(payloadOf(strike(armed.state, A))).toMatchObject({ itemId: armed.ids[0], substitute: 'Iron' })
    expect(strike(holding(state, A, 'Marie Curie').state, A)).toBeNull()
  })

  it('switches Military Tradition away once there is no army left to build', () => {
    let state = put(put(coverMap(game()), 'cities/redcity2', 2, 1), 'cities/redcity2', 5, 1)
    state = unwrap(chooseSocialPolicy(state, { playerId: A, name: 'Military Tradition' }))
    state = unwrap(revealSocialPolicy(state, { playerId: A, name: 'Military Tradition' }))
    state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'TRADE' }))
    expect(strike(holding(state, A, 'Colonists').state, A)).toBeNull()

    for (let army = 0; army < 6; army++) state = put(state, 'figures/redarmy', army, 4)
    expect(payloadOf(strike(holding(state, A, 'Colonists').state, A))['policySwitches']).toEqual([{ from: 'Military Tradition', to: 'Organized Religion' }])
  })
})

describe('the cards it weighs', () => {
  it('offers Colonists as a move of one figure in Movement', () => {
    const state = unwrap(markPhasesDone(put(coverMap(game()), 'figures/redarmy', 2, 2), { playerId: A, turnNumber: 1, upToPhase: 'CM' }))
    const held = holding(state, A, 'Colonists')

    const moves = phaseMoves(held.state, A, 'MOVEMENT').filter((move) => payloadOf(move)['itemId'] === held.ids[0])
    expect(moves.length).toBeGreaterThan(0)
    expect(moves.some((move) => applyComputerMove(held.state, A, move).ok)).toBe(true)
  })

  it('offers a "We Love the Despot Day!" together with what its hammers build', () => {
    const state = unwrap(markPhasesDone(put(coverMap(game()), 'cities/redcity2', 2, 2), { playerId: A, turnNumber: 1, upToPhase: 'TRADE' }))
    const held = holding(state, A, 'We Love the Despot Day!')
    const [pair] = pairedCardMoves(held.state, findPlayer(held.state, A)!)

    expect(payloadOf(pair!.move)).toMatchObject({ itemId: held.ids[0] })
    const after = unwrap(applyComputerMove(held.state, A, pair!.move))
    expect(pair!.followers(after).some((move) => move.kind === 'action' && move.action === 'build')).toBe(true)
  })

  it('turns Alan Turing faceup, so that his button can be pressed', () => {
    const held = holding(game(), A, 'Alan Turing')
    const move = phaseMoves(held.state, A, 'SOT').find((candidate) => candidate.kind === 'revealPerson')

    expect(move).toBeDefined()
    const shown = unwrap(applyComputerMove(held.state, A, move!))
    expect(phaseMoves(shown, A, 'SOT').some((candidate) => candidate.kind === 'action' && candidate.action === 'sot:turing')).toBe(true)
  })

  it('pays Philosophy with its gift cards', () => {
    let state = unwrap(chooseTech(game(), { playerId: A, techName: 'Philosophy' }))
    state = unwrap(revealTech(state, { playerId: A, techName: 'Philosophy' }))
    const held = holding(state, A, 'A Generous Gift', 'A Princely Gift', 'A Gift from Afar')
    const paid = (['SOT', 'TRADE', 'CM', 'MOVEMENT', 'RESEARCH'] as const).flatMap((phase) => {
      const at = phase === 'SOT' ? held.state : unwrap(markPhasesDone(held.state, {
        playerId: A, turnNumber: 1, upToPhase: ({ TRADE: 'SOT', CM: 'TRADE', MOVEMENT: 'CM', RESEARCH: 'MOVEMENT' } as const)[phase],
      }))
      return phaseMoves(at, A, phase)
        .filter((move) => move.kind === 'action' && move.action === 'philosophy' && payloadOf(move)['payments'] !== undefined)
        .map((move) => applyComputerMove(at, A, move).ok)
    })

    expect(paid).toContain(true)
  })
})

describe('the cancel cards', () => {
  function counterfeited() {
    const state = withSheetCoins(firstCivGame())
    const held = holding(holding(state, A, 'Counterfeiters').state, B, 'Jousting Tourney', 'Bread and Circuses')
    const event = findPlayer(held.state, A)!.items.find((item) => 'name' in item && item.name === 'Counterfeiters')!
    const current = unwrap(performAssistedAction(held.state, {
      playerId: A, action: 'playCard', requestId: 'target', payload: { itemId: event.id, targets: [B] },
    }))
    return { baseline: held.state, current, bread: held.ids[1]! }
  }

  it('cancels what is aimed at it with the cheapest card, going back to the game before it', () => {
    const { baseline, current, bread } = counterfeited()
    const cancel = computerCancelOf(current, B)!
    expect(cancel).toMatchObject({ command: { itemId: bread }, revision: baseline.rev })
    expect(computerToMove(current, B)).toBe(true)

    // A refusal noted since the saved game stays noted
    const { state: after, cancelled } = cancelForComputer({ ...current, computerDeclined: ['earlier'] }, B, cancel, baseline)
    expect(cancelled).toBe(true)
    expect(cancellationHistory(after).events).toHaveLength(1)
    expect(after.computerDeclined).toEqual(['earlier'])
  })

  it('keeps its only cancel card when all that is at stake is a coin', () => {
    const { current, bread } = counterfeited()
    const one = withPlayer(current, { ...findPlayer(current, B)!, items: findPlayer(current, B)!.items.filter((item) => item.id === bread) })
    expect(computerCancelOf(one, B)).toBeNull()
  })

  it('spends Mark Twain on a wonder a rival builds', () => {
    let state = put(coverMap(game()), 'cities/redcity2', 2, 2)
    state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'TRADE' }))
    const held = holding(state, B, 'Mark Twain')
    const cityPieceId = held.state.board.pieces.at(-1)!.id
    const devoted = unwrap(performAssistedAction(held.state, { playerId: A, action: 'devoteToTheArts', requestId: 'target', payload: { cityPieceId } }))
    // Devoting to the arts is left; the same city action recorded as a wonder is not
    expect(computerCancelOf(devoted, B)).toBeNull()
    const wonder = {
      ...devoted,
      assistedActions: devoted.assistedActions.map((record) => ({ ...record, effect: { kind: 'build', item: { kind: 'wonder' }, cityPieceId } as unknown as typeof record.effect })),
    }
    expect(computerCancelOf(wonder, B)).toMatchObject({ command: { itemId: held.ids[0] } })
  })

  it('keeps that card whatever level a rival\'s face-down tech has', () => {
    const { current, bread } = counterfeited()
    const one = withPlayer(current, { ...findPlayer(current, B)!, items: findPlayer(current, B)!.items.filter((item) => item.id === bread) })
    // With two level IV techs the rival could research Space Flight, which would be worth the card
    const hiding = (level: number) => {
      const rival = findPlayer(one, A)!
      const [shown] = one.techs.filter((candidate) => candidate.level === 4)
      const [hidden] = one.techs.filter((candidate) => candidate.level === level && candidate.id !== shown!.id)
      const techsChosen = [{ ...shown!, hidden: false, ownerId: A }, { ...hidden!, hidden: true, ownerId: A }]
      return withPlayer(one, { ...rival, techsChosen, stats: { ...rival.stats, trade: 40 } })
    }
    expect(victoryInReach(hiding(4), findPlayer(hiding(4), A)!)).toBe(true)
    expect(computerCancelOf(hiding(4), B)).toBeNull()
    expect(computerCancelOf(hiding(1), B)).toBeNull()
  })

  it('notes a cancellation the game refuses, tries its other card, and no view shows the note', () => {
    const { current } = counterfeited()
    const first = computerCancelOf(current, B)!
    let refused = cancelForComputer(current, B, first, undefined).state
    expect(refused.computerDeclined).toHaveLength(1)
    const second = computerCancelOf(refused, B)!
    expect(second.command).not.toEqual(first.command)
    refused = cancelForComputer(refused, B, second, undefined).state
    expect(computerCancelOf(refused, B)).toBeNull()
    for (const viewer of [A, B, ITCHI]) expect(toPlayerView(refused, viewer)).not.toHaveProperty('computerDeclined')
  })
})

describe('the Great Persons in a battle', () => {
  /** A attacks B; each side has drawn and placed its units, and it is the defender's turn. */
  function battle(attackers: number, defenders: number): GameState {
    let state = firstCivGame()
    for (const [playerId, count] of [[A, attackers], [B, defenders]] as const) {
      for (let i = 0; i < count; i++) state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
      state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: count }))
    }
    state = unwrap(initiateBattle(state, { initiatorId: A, opponentId: B }))
    for (const [playerId, side, first] of [[A, 'attacker', 0], [B, 'defender', 10]] as const) {
      for (const [index, unit] of findPlayer(state, playerId)!.battlehand.entries()) {
        state = unwrap(placeUnitInArena(state, { playerId, unitId: unit.id, side, position: first + index, attack: 1, health: 3 }))
      }
    }
    return { ...state, battle: { ...state.battle!, turn: 'defender' } }
  }
  const next = (state: GameState) => chooseBattleMove([state], B, 1)

  it('plays Leonidas when it defends with fewer units', () => {
    const held = holding(battle(3, 1), B, 'Leonidas')
    expect(payloadOf(next(held.state))).toMatchObject({ itemId: held.ids[0] })
  })

  it('plays Zhukov and then deals the wound he owes', () => {
    const fought = battle(2, 2)
    const own = fought.battle!.arena.find((unit) => unit.side === 'defender')!
    let held = holding(unwrap(killArenaUnit(fought, { playerId: A, arenaUnitId: own.id })), B, 'Georgy Zhukov').state

    held = unwrap(applyComputerMove(held, B, next(held)!))
    const wound = next(held)
    expect(wound?.kind).toBe('zhukovWound')
    expect(applyComputerMove(held, B, wound!).ok).toBe(true)
  })

  it('adds its culture with Joan of Arc to a battle that it turns', () => {
    const fought = battle(1, 1)
    const cultured = withPlayer(fought, { ...findPlayer(fought, B)!, stats: { ...findPlayer(fought, B)!.stats, culture: 10 } })
    const held = holding(cultured, B, 'Joan of Arc')
    expect(payloadOf(next(held.state))).toMatchObject({ itemId: held.ids[0] })
  })

  /** A attacks B with units of these decks, none placed yet; it is the defender's turn. */
  function drawn(attacker: 'INFANTRY' | 'MOUNTED', defender: 'INFANTRY' | 'MOUNTED', count: number): GameState {
    let state = firstCivGame()
    for (const [playerId, sheetName] of [[A, attacker], [B, defender]] as const) {
      for (let i = 0; i < count; i++) state = unwrap(draw(state, { playerId, sheetName, confirmedOutOfTurn: true }))
      state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: count }))
    }
    state = unwrap(initiateBattle(state, { initiatorId: A, opponentId: B }))
    return { ...state, battle: { ...state.battle!, turn: 'defender' } }
  }

  it('throws its drawn units away with Gustavus for the type it has upgraded', () => {
    const state = drawn('INFANTRY', 'INFANTRY', 2)
    const upgraded = withPlayer(state, { ...findPlayer(state, B)!, stats: { ...findPlayer(state, B)!.stats, mounted: 2 } })
    expect(payloadOf(next(holding(upgraded, B, 'Gustavus Adolphus').state))).toMatchObject({ units: ['MOUNTED', 'MOUNTED'] })
  })

  it('passes with Sun Tzu when the other side having to place first wins it', () => {
    const state = drawn('INFANTRY', 'MOUNTED', 1)
    const rich = withPlayer(state, { ...findPlayer(state, B)!, stats: { ...findPlayer(state, B)!.stats, trade: 6 } })
    expect(chooseBattleMove([holding(rich, B, 'Sun Tzu').state], B)?.kind).toBe('sunTzuPass')
  })

  it('saves its units with Nightingale after a battle the other side ended, when two or more fell', () => {
    let fought = battle(2, 2)
    for (const unit of fought.battle!.arena.filter((candidate) => candidate.side === 'defender')) {
      fought = unwrap(killArenaUnit(fought, { playerId: A, arenaUnitId: unit.id }))
    }
    const held = holding(unwrap(endBattleAction(fought, { playerId: A })), B, 'Florence Nightingale')

    expect(payloadOf(strike(held.state))).toMatchObject({ itemId: held.ids[0] })
  })
})

/** Every tile face up (tiles/Aztec in every slot), and a square of the first one by its row and column. */
function openMap() {
  let state = game()
  for (const slot of state.board.slots) {
    const [x, y] = slotOrigin(state.board, slot)
    state = unwrap(placePiece(state, { playerId: A, assetId: 'tiles/Aztec', x, y }))
  }
  const at = (row: number, column: number) => [state.board.slots[0]!.x + column, state.board.slots[0]!.y + row] as const
  return { state, at }
}

describe('Zheng He', () => {
  const villages = (count: number) =>
    [3, 5, 7].slice(0, count).reduce((state, column) => put(state, 'resources/village', column, 1), coverMap(game()))
  const look = (state: GameState, playerId: string) => {
    const held = holding(state, playerId, 'Zheng He')
    return unwrap(performAssistedAction(held.state, {
      playerId, action: 'playCard', requestId: `look-${playerId}`, payload: { itemId: held.ids[0]!, targets: [] },
    }))
  }
  const guessed = (state: GameState) => imagine(state, B, publicSeed(state, B)).underTokens
  /** The same game with another village under the first token, and that token's village back in the deck. */
  const swapped = (state: GameState): GameState => {
    const [first, ...rest] = state.underTokens!
    const name = (item: object) => (item as { name: string }).name
    const other = state.items.find((item) => item.kind === 'village' && item.sheetName === 'VILLAGES' && name(item) !== name(first!.item))!
    return {
      ...state,
      items: state.items.map((item) => (item.id === other.id ? first!.item : item)),
      underTokens: [{ ...first!, item: other as UnderToken['item'] }, ...rest],
    }
  }

  it('looks as soon as every tile is open', () => {
    const { state, at } = openMap()
    const held = holding(put(state, 'resources/village', ...at(1, 2)), B, 'Zheng He')
    expect(payloadOf(strike(held.state))).toMatchObject({ itemId: held.ids[0] })

    // With tiles still face down there is more to see later
    expect(strike(holding(villages(3), B, 'Zheng He').state)).toBeNull()
  })

  it('goes for a village it saw a Great Person under', () => {
    const worth = (name: string, looker: string = B) => {
      const { state: open, at } = openMap()
      let state = put(put(open, 'resources/village', ...at(1, 2)), 'figures/bluearmy', ...at(2, 2), B)
      state = put(put(state, 'buildings/barracks', 0, 6, B), 'buildings/barracks', 2, 6, B)
      for (let i = 0; i < 3; i++) state = unwrap(draw(state, { playerId: B, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
      // The look sets aside the top village of the deck
      const top = state.items.find((item) => item.sheetName === 'VILLAGES' && 'name' in item && item.name === name)!
      const after = look({ ...state, items: [top, ...state.items.filter((item) => item !== top)] }, looker)
      return evaluate(after, B, DEFAULT_WEIGHTS, readMap(after.board))
    }
    expect(worth('Great person')).toBeGreaterThan(worth('Iron'))
    // What only another player's look showed counts for nothing
    expect(worth('Great person', A)).toBe(worth('Iron', A))
  })

  it('remembers what its own look showed', () => {
    const after = look(villages(3), B)
    expect(after.underTokens).toHaveLength(3)
    expect(guessed(after)).toEqual(after.underTokens)
  })

  it('knows nothing of what another player\'s look showed', () => {
    const after = look(villages(3), A)
    expect(guessed(swapped(after))).toEqual(guessed(after))
  })

  it('does not count what another player had set aside before its own look', () => {
    const first = look(villages(2), A)
    // The card comes round again, and there is one more village to look under
    const isZheng = (item: object) => (item as { name?: string }).name === 'Zheng He'
    const again = put({
      ...first,
      items: [...first.items, ...first.discardedItems.filter(isZheng)],
      discardedItems: first.discardedItems.filter((item) => !isZheng(item)),
    }, 'resources/village', 7, 1)
    const after = look(again, B)

    expect(guessed(swapped(after))).toEqual(guessed(after))
    expect(guessed(after)!.at(-1)).toEqual(after.underTokens!.at(-1))
  })

  it('forgets a village it saw once it lies under another piece', () => {
    const seen = put(look(villages(2), B), 'resources/village', 7, 1)
    const [first, second] = seen.underTokens!
    const elsewhere = { ...seen, underTokens: [{ ...first!, pieceId: seen.board.pieces.at(-1)!.id }, second!] }
    expect(guessed(swapped(elsewhere))).toEqual(guessed(elsewhere))
  })
})

describe('Khalid ibn al-Walid', () => {
  /** A goes before B. A is done up to City Management, which is where B is: the last phase before Movement. */
  const beforeMovement = (state: GameState, rival: 'CM' | 'MOVEMENT' = 'CM', mine: 'SOT' | 'TRADE' = 'TRADE') => {
    const first = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: rival }))
    return holding(unwrap(markPhasesDone(first, { playerId: B, turnNumber: 1, upToPhase: mine })), B, 'Khalid ibn al-Walid')
  }
  /** Figures on the two lower rows of the first tile, which are all land. */
  const placed = (...figures: readonly (readonly [string, number, number, string?])[]) => {
    const { state, at } = openMap()
    return figures.reduce((board, [asset, row, column, owner]) => put(board, asset, ...at(row, column), owner ?? A), state)
  }
  const threatened = () => placed(['figures/bluescout', 2, 1, B], ['figures/redarmy', 2, 0])

  it('goes first to get away from an army that would move before it', () => {
    const held = beforeMovement(threatened())
    expect(payloadOf(strike(held.state))).toMatchObject({ itemId: held.ids[0] })
    const after = unwrap(applyComputerMove(held.state, B, strike(held.state)!))
    expect(startPlayerOf(after)?.playerId).toBe(B)
  })

  it('goes first to strike a scout before it moves away', () => {
    const state = placed(['figures/bluearmy', 2, 0, B], ['figures/redscout', 2, 2])
    expect(strike(beforeMovement(state).state)).not.toBeNull()
  })

  it('does not spend him on a scout that shelters in its walled city', () => {
    const state = placed(['cities/redcitywalled2', 2, 2], ['figures/bluearmy', 2, 0, B], ['figures/redscout', 2, 2])
    expect(strike(beforeMovement(state).state)).toBeNull()
  })

  it('keeps him for a fight that is likely lost', () => {
    const state = placed(['figures/bluearmy', 2, 0, B], ['figures/redarmy', 2, 1])
    expect(strike(beforeMovement(state).state)).toBeNull()
  })

  it('keeps him when nothing is within reach, the other side has moved, or Movement is still a way off', () => {
    const { state, at } = openMap()
    const far = state.board.slots.at(-1)!
    const apart = put(put(state, 'figures/bluescout', ...at(2, 0), B), 'figures/redarmy', far.x + 3, far.y + 3)
    expect(strike(beforeMovement(apart).state)).toBeNull()
    expect(strike(beforeMovement(threatened(), 'MOVEMENT').state)).toBeNull()
    expect(strike(beforeMovement(threatened(), 'CM', 'SOT').state)).toBeNull()
  })
})

describe('the tech exchange', () => {
  const knows = (state: GameState, playerId: string, name: string) => {
    const tech = { ...state.techs.find((candidate) => candidate.name === name)!, hidden: false, ownerId: playerId }
    return withPlayer(state, { ...findPlayer(state, playerId)!, techsChosen: [tech] })
  }
  const table = (theirs: string, mine: string) => knows(knows(game(), A, theirs), B, mine)

  it.each(['Exchange of Ideas', 'Knowledge Shared', 'Think Tank'])('swaps with %s only when what it learns is worth what it gives', (name) => {
    const good = holding(table('Horseback Riding', 'Agriculture'), B, name)
    expect(payloadOf(strike(good.state))).toMatchObject({ itemId: good.ids[0], targets: [A] })
    expect(strike(holding(table('Agriculture', 'Horseback Riding'), B, name).state)).toBeNull()
  })

  it('counts the other half also when the other side has ended its Start of Turn, as it can reopen it', () => {
    const state = unwrap(markPhasesDone(table('Agriculture', 'Horseback Riding'), { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    expect(strike(holding(state, B, 'Exchange of Ideas').state)).toBeNull()
  })

  it('reopens its Start of Turn to learn a tech a card gave it afterwards, once', () => {
    const state = unwrap(markPhasesDone(table('Agriculture', 'Horseback Riding'), { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const held = holding(state, B, 'Exchange of Ideas')
    let current = unwrap(performAssistedAction(held.state, {
      playerId: B, action: 'playCard', requestId: 'swap', payload: { itemId: held.ids[0]!, targets: [A] },
    }))
    expect(computerToMove(current, A)).toBe(true)
    const trade = findPlayer(current, A)!.stats.trade

    const made: string[] = []
    for (let step = 0; step < 4 && openChoices(current, findPlayer(current, A)!).length > 0; step++) {
      const [move] = openChoices(current, findPlayer(current, A)!)
      made.push(move!.kind)
      current = unwrap(applyComputerMove(current, A, move!))
    }
    expect(made[0]).toBe('reopenStart')
    expect(made.filter((kind) => kind === 'reopenStart')).toHaveLength(1)
    expect(findPlayer(current, A)!.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name)).toContain('Horseback Riding')
    // Ending Start of Turn again collects the same trade: nothing is gained or lost by having reopened it
    for (let step = 0; step < 6 && openPhaseOf(current, A) === 'SOT'; step++) {
      current = unwrap(applyComputerMove(current, A, chooseComputerMove(current, A)!))
    }
    expect(openPhaseOf(current, A)).not.toBe('SOT')
    expect(findPlayer(current, A)!.stats.trade).toBe(trade)
  })

  it('does not reopen once it has spent the trade it collected, or gone past Trade', () => {
    const state = unwrap(markPhasesDone(table('Agriculture', 'Horseback Riding'), { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const held = holding(state, B, 'Exchange of Ideas')
    const played = unwrap(performAssistedAction(held.state, {
      playerId: B, action: 'playCard', requestId: 'swap', payload: { itemId: held.ids[0]!, targets: [A] },
    }))
    const kinds = (from: GameState) => openChoices(from, findPlayer(from, A)!).map((move) => move.kind)
    expect(kinds(played)).toContain('reopenStart')
    const spent = withPlayer(played, {
      ...findPlayer(played, A)!,
      stats: { ...findPlayer(played, A)!.stats, trade: 1 },
      playerTurns: findPlayer(played, A)!.playerTurns.map((turn) => (turn.turnNumber === 1 ? { ...turn, tradeCollected: 2 } : turn)),
    })
    expect(kinds(spent)).not.toContain('reopenStart')
    expect(kinds(unwrap(markPhasesDone(played, { playerId: A, turnNumber: 1, upToPhase: 'TRADE' })))).not.toContain('reopenStart')
  })

  it('swaps before Rationalism adds to what the other side can choose from', () => {
    const state = unwrap(markPhasesDone(table('Horseback Riding', 'Agriculture'), { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const policy = { ...state.socialPolicies.find((candidate) => candidate.name === 'Rationalism')!, hidden: false, ownerId: B }
    const rational = withPlayer(state, {
      ...findPlayer(state, B)!, socialPolicies: [policy], stats: { ...findPlayer(state, B)!.stats, trade: 11 },
    })
    const held = holding(rational, B, 'Exchange of Ideas')

    expect(payloadOf(chooseComputerMove(held.state, B))).toMatchObject({ itemId: held.ids[0] })
  })
})

describe('out of turn', () => {
  it('defects in the other side\'s movement, however little time there is', () => {
    let state = put(put(coverMap(game()), 'figures/redarmy', 2, 1), 'figures/bluearmy', 0, 1, B)
    state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'CM' }))
    state = unwrap(markPhasesDone(state, { playerId: B, turnNumber: 1, upToPhase: 'CM' }))
    const held = holding(state, B, 'Defection')

    expect(phaseToPlay(held.state, B)).toBeNull()
    expect(computerToMove(held.state, B)).toBe(true)
    for (const effort of ['full', 'least'] as const) {
      expect(payloadOf(chooseComputerMove(held.state, B, DEFAULT_WEIGHTS, effort))).toMatchObject({ itemId: held.ids[0] })
    }
  })

  it('leaves the cards of its own turn in the hand', () => {
    let state = put(put(coverMap(game()), 'figures/redarmy', 3, 1), 'resources/village', 6, 1)
    state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'CM' }))
    state = unwrap(markPhasesDone(state, { playerId: B, turnNumber: 1, upToPhase: 'CM' }))
    const held = holding(state, B, 'Roaming Horde')

    expect(phaseToPlay(held.state, B)).toBeNull()
    // The game would take the card now, and the rule would aim it
    expect(strike(held.state)).not.toBeNull()
    expect(computerToMove(held.state, B)).toBe(false)
    expect(chooseComputerMove(held.state, B)).toBeNull()
  })
})

describe('a whole game', () => {
  it('never says the computer has something to do when it then does nothing', () => {
    const idle: string[] = []
    const played = selfPlay({
      seed: 'cards-invariant',
      weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS],
      maxTurns: 8,
      step: (state, _seat, playerId) => {
        const step = computerStep(state, playerId, undefined, DEFAULT_WEIGHTS, 'easy')
        if (computerToMove(state, playerId) && step.ok && step.value.move === null) idle.push(`${playerId} in turn ${turnStatus(state).currentTurn}`)
        return step
      },
    })

    expect(idle).toEqual([])
    expect(played.stuck).toBeNull()
  }, 120_000)
})

describe('loot', () => {
  it('takes the trade, and nothing else, when that stops the loser from researching', () => {
    let state = game()
    for (const playerId of [A, B]) {
      for (let i = 0; i < 2; i++) state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
      state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: 2 }))
    }
    state = withPlayer(state, { ...findPlayer(state, B)!, stats: { ...findPlayer(state, B)!.stats, trade: 7, culture: 5 } })
    state = unwrap(initiateBattle(state, { initiatorId: A, opponentId: B }))
    for (const [playerId, side, first, health] of [[A, 'attacker', 0, 10], [B, 'defender', 10, 3]] as const) {
      for (const [index, unit] of findPlayer(state, playerId)!.battlehand.entries()) {
        state = unwrap(placeUnitInArena(state, { playerId, unitId: unit.id, side, position: first + index, attack: 1, health }))
      }
    }
    for (const unit of state.battle!.arena.filter((candidate) => candidate.side === 'defender')) {
      state = unwrap(killArenaUnit(state, { playerId: A, arenaUnitId: unit.id }))
    }
    state = unwrap(endBattleAction(state, { playerId: A }))
    const takings = (at: GameState) => openChoices(at, findPlayer(at, A)!).filter((move) => move.kind === 'takeLoot')

    // Level 1 costs 6: with 7 trade, losing 3 leaves too little
    expect(takings(state).map((move) => move.kind === 'takeLoot' && move.effect)).toEqual([{ kind: 'trade', amount: 3 }])
    const rich = withPlayer(state, { ...findPlayer(state, B)!, stats: { ...findPlayer(state, B)!.stats, trade: 15 } })
    expect(takings(rich).length).toBeGreaterThan(1)
  })
})
