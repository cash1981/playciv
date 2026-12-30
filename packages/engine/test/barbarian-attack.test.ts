/**
 * The barbarians as the ATTACKER (Roaming Horde, Wisdom and Warfare; rulings 291, 292, 297, 298): `initiateBarbarianAttack`
 * starts a battle in which the player who plays the card controls rank II barbarians and a target player defends. This is the
 * arena foundation only; the card itself is a separate task.
 */

import { describe, expect, it } from 'vitest'

import {
  endBattleAction,
  endBattleTurn,
  initiateBarbarianAttack,
  initiateBattle,
  killArenaUnit,
  moveArenaUnit,
  placeUnitInArena,
  returnArenaUnitToHand,
  rotateArenaUnit,
  setArenaUnitStat,
  undoEndBattle,
} from '../src/actions/arena.js'
import type { InitiateBarbarianAttackInput } from '../src/actions/arena.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { discardBarbarians, draw, drawBarbarians, drawUnitsForBattle } from '../src/actions/draw.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { barbarianSideControlledBy, barbarianSideOf, controlsBarbarians } from '../src/battle.js'
import { cityDefenceOf } from '../src/city-defence.js'
import { FORTIFICATION_ASSET_ID } from '../src/disband.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { battleSummaries, findPlayer, toPlayerView } from '../src/state.js'

import { coverMap } from './cover-map.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'
import { AT, put, sotTurn, withAmerica } from './sot-fixture.js'

const LINE = 'plays Roaming Horde: Karandras1\'s army is attacked by rank II barbarians'

const horde = (state: GameState, extra: Partial<InitiateBarbarianAttackInput> = {}): GameState =>
  unwrap(
    initiateBarbarianAttack(state, {
      controllerId: CASH1981,
      targetId: KARANDRAS1,
      rank: 2,
      openingTurn: 'defender',
      publicLine: LINE,
      ...extra,
    }),
  )

/** Draws `count` infantry into the player's battlehand (confirmed out of turn: only the start player holds the turn). */
function withBattlehand(state: GameState, playerId: string, count = 2): GameState {
  let next = state
  for (let i = 0; i < count; i++) next = unwrap(draw(next, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
  return unwrap(drawUnitsForBattle(next, { playerId, numberOfDraws: count }))
}

const withTech = (state: GameState, playerId: string, techName: string): GameState =>
  unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName })), { playerId, techName }))

const barbariansOf = (state: GameState, playerId = CASH1981) => findPlayer(state, playerId)?.barbarians ?? []

/** The controller places barbarian number `index` on `position` (the card's printed stats, as the web sends them). */
function placeBarbarian(state: GameState, index: number, position: number): GameState {
  const unit = barbariansOf(state)[index]
  if (unit === undefined) throw new Error('no barbarian unit')
  return unwrap(
    placeUnitInArena(state, { playerId: CASH1981, unitId: unit.id, side: 'attacker', position, attack: unit.attack, health: unit.health }),
  )
}

/** The target places a unit of their battlehand on `position`, with an artificially chosen strength. */
function placeTarget(state: GameState, index: number, position: number, health = 3): GameState {
  const unit = findPlayer(state, KARANDRAS1)?.battlehand[index]
  if (unit === undefined) throw new Error('no battlehand unit')
  return unwrap(placeUnitInArena(state, { playerId: KARANDRAS1, unitId: unit.id, side: 'defender', position, attack: 1, health }))
}

/** cash1981 (Romans) has an army on C3 and marches onto the village on C2: a village conquest is pending for them. */
function march(): GameState {
  const base = withAmerica(sotTurn({ civ: 'Romans', step: 9, culture: 5, trade: 0 }))
  const scene = put(put(base, CASH1981, 'figures/redarmy', 2, 2), CASH1981, 'resources/village', 2, 1)
  const army = scene.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')
  if (army === undefined) throw new Error('no army')
  const moved = unwrap(travelFigureCollecting(scene, { playerId: CASH1981, pieceId: army.id, column: 2, row: 1, fightVillage: true }))
  // The fight for the village is taken back (its barbarians with it), so the horde is the only battle here
  return { ...scene, board: moved.board, pendingConquests: moved.pendingConquests ?? [] }
}

const coins = (state: GameState, playerId: string): number => findPlayer(state, playerId)?.stats.coinSources.codeOfLaws ?? 0

describe('the barbarian side helpers', () => {
  it('names the side the barbarians fight on and who controls them', () => {
    const village = unwrap(initiateBattle(firstCivGame(), { initiatorId: CASH1981, opponentId: 'barbarians' })).battle
    const attack = horde(firstCivGame()).battle
    const players = unwrap(initiateBattle(firstCivGame(), { initiatorId: CASH1981, opponentId: KARANDRAS1 })).battle
    if (village === null || attack === null || players === null) throw new Error('no battle')

    expect(barbarianSideOf(village)).toBe('defender')
    expect(barbarianSideControlledBy(village, KARANDRAS1)).toBe('defender')
    expect(controlsBarbarians(village, CASH1981)).toBe(false)

    expect(barbarianSideOf(attack)).toBe('attacker')
    expect(barbarianSideControlledBy(attack, CASH1981)).toBe('attacker')
    expect(controlsBarbarians(attack, CASH1981)).toBe(true)
    expect(controlsBarbarians(attack, KARANDRAS1)).toBe(false)

    expect(barbarianSideOf(players)).toBeNull()
    expect(controlsBarbarians(players, CASH1981)).toBe(false)
  })
})

describe('initiateBarbarianAttack', () => {
  it('draws three barbarians for the controller and opens a battle with the barbarians as the attacker', () => {
    const before = firstCivGame()
    const snapshot = JSON.stringify(before)
    const after = horde(before)

    expect(barbariansOf(after)).toHaveLength(3)
    expect(barbariansOf(after, KARANDRAS1)).toHaveLength(0)
    expect(after.battle).toMatchObject({
      attacker: { kind: 'barbarians', playerId: CASH1981 },
      defender: { kind: 'player', playerId: KARANDRAS1 },
      turn: 'defender',
      barbarianRank: 2,
      arena: [],
      departedUnits: [],
    })
    expect(after.battle?.defendedCityId).toBeUndefined()
    // The input state is not touched, and only the card's own line is in the log (the draw's closing line is left out)
    expect(JSON.stringify(before)).toBe(snapshot)
    expect(after.log).toHaveLength(before.log.length + 1)
    expect(after.log.at(-1)).toMatchObject({ publicLog: `cash1981 ${LINE}`, playerId: CASH1981 })
  })

  it('keeps the public line of a reshuffle when a deck is short, and refuses when no unit is left anywhere', () => {
    const base = firstCivGame()
    const infantry = base.items.filter((item) => item.sheetName === 'INFANTRY')
    expect(infantry.length).toBeGreaterThan(0)
    const emptied: GameState = {
      ...base,
      items: base.items.filter((item) => item.sheetName !== 'INFANTRY'),
      discardedItems: [...base.discardedItems, ...infantry],
    }
    const after = horde(emptied)
    expect(barbariansOf(after)).toHaveLength(3)
    const added = after.log.slice(emptied.log.length)
    expect(added.some((entry) => entry.logType === 'SHUFFLE')).toBe(true)
    expect(added.at(-1)).toMatchObject({ publicLog: `cash1981 ${LINE}` })
    expect(added.some((entry) => /has drawn \d+ barbarian units/.test(entry.publicLog))).toBe(false)

    const bare: GameState = { ...base, items: base.items.filter((item) => item.sheetName !== 'INFANTRY') }
    const substituted = horde(bare)
    expect(barbariansOf(substituted)).toHaveLength(3)
    expect(substituted.log.slice(bare.log.length).some((entry) => entry.publicLog.includes('there are no more in the deck'))).toBe(true)

    const none: GameState = { ...base, items: [], discardedItems: [] }
    expect(unwrapErr(initiateBarbarianAttack(none, { controllerId: CASH1981, targetId: KARANDRAS1, rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('NO_MORE_ITEMS')
  })

  it('lets the controller open when the caller asks for it (a walled city)', () => {
    expect(horde(firstCivGame(), { openingTurn: 'attacker' }).battle?.turn).toBe('attacker')
  })

  it('clears the ended battle, closing the window to undo it', () => {
    const fought = unwrap(endBattleAction(unwrap(initiateBattle(firstCivGame(), { initiatorId: CASH1981, opponentId: KARANDRAS1 })), { playerId: CASH1981 }))
    expect(fought.endedBattle).not.toBeNull()
    expect(horde(fought).endedBattle).toBeNull()
  })

  it('refuses while a battle is active, against oneself, for an unknown player and while the controller holds barbarians', () => {
    const running = horde(firstCivGame())
    expect(unwrapErr(initiateBarbarianAttack(running, { controllerId: ITCHI, targetId: CHUL, rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('BATTLE_ALREADY_ACTIVE')
    expect(unwrapErr(initiateBarbarianAttack(firstCivGame(), { controllerId: CASH1981, targetId: CASH1981, rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('CANNOT_BATTLE_YOURSELF')
    expect(unwrapErr(initiateBarbarianAttack(firstCivGame(), { controllerId: CASH1981, targetId: 'nobody', rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('PLAYER_NOT_FOUND')
    expect(unwrapErr(initiateBarbarianAttack(firstCivGame(), { controllerId: 'nobody', targetId: KARANDRAS1, rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('PLAYER_NOT_FOUND')

    const holding = unwrap(drawBarbarians(firstCivGame(), CASH1981))
    expect(unwrapErr(initiateBarbarianAttack(holding, { controllerId: CASH1981, targetId: KARANDRAS1, rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('BARBARIANS_NOT_DISCARDED')
    // Another player's prepared barbarians are no obstacle
    expect(horde(unwrap(drawBarbarians(firstCivGame(), KARANDRAS1))).battle).not.toBeNull()
  })

  it('refuses a defended city that is not one of the target\'s', () => {
    const base = withColours(firstCivGame())
    const red = put(base, CASH1981, 'cities/redcity2', 3, 3)
    const redCity = red.board.pieces.find((piece) => piece.category === 'city')
    expect(unwrapErr(initiateBarbarianAttack(red, { controllerId: CASH1981, targetId: KARANDRAS1, rank: 2, openingTurn: 'defender', publicLine: LINE, defendedCityId: redCity?.id ?? '' })).kind).toBe('BOARD_PIECE_NOT_FOUND')
    expect(unwrapErr(initiateBarbarianAttack(red, { controllerId: CASH1981, targetId: KARANDRAS1, rank: 2, openingTurn: 'defender', publicLine: LINE, defendedCityId: 'no-such-piece' })).kind).toBe('BOARD_PIECE_NOT_FOUND')
  })

  it('shows the opponent only the count of the controller\'s unplaced barbarians', () => {
    const state = horde(firstCivGame())
    const controllerUnits = barbariansOf(state)
    const targetView = toPlayerView(state, KARANDRAS1)
    expect(targetView.opponents.find((opponent) => opponent.playerId === CASH1981)?.numberOfBarbarians).toBe(3)
    expect(targetView.you?.barbarians).toEqual([])
    const serialised = JSON.stringify(targetView)
    for (const unit of controllerUnits) expect(serialised).not.toContain(unit.id)
    // The controller sees their own units
    expect(toPlayerView(state, CASH1981).you?.barbarians.map((unit) => unit.id)).toEqual(controllerUnits.map((unit) => unit.id))
  })
})

describe('the barbarians attack: the arena', () => {
  it('places the controller\'s units at level II: attack and health +1, the card turned one step, and a press goes on to level III', () => {
    const state = placeBarbarian(horde(firstCivGame()), 0, 0)
    const printed = barbariansOf(state)[0]
    const unit = state.battle?.arena[0]
    if (printed === undefined || unit === undefined) throw new Error('no unit')
    expect(unit.side).toBe('attacker')
    expect(unit.placedBy).toBe(CASH1981)
    expect(unit.attack).toBe(printed.attack + 1)
    expect(unit.health).toBe(printed.health + 1)
    expect(unit.rotation).toBe(270)
    expect(printed.inBattle).toBe(true)

    const rotated = unwrap(rotateArenaUnit(state, { playerId: KARANDRAS1, arenaUnitId: unit.id })).battle?.arena[0]
    expect(rotated).toMatchObject({ rotation: 180, attack: printed.attack + 2, health: printed.health + 2 })
  })

  it('keeps the barbarians of a village fight at rank I: the printed card, not turned', () => {
    let state = unwrap(initiateBattle(firstCivGame(), { initiatorId: CASH1981, opponentId: 'barbarians' }))
    expect(state.battle?.barbarianRank).toBeUndefined()
    const barbarian = barbariansOf(state, KARANDRAS1)[0]
    if (barbarian === undefined) throw new Error('no barbarian')
    state = unwrap(placeUnitInArena(state, { playerId: KARANDRAS1, unitId: barbarian.id, side: 'defender', position: 0, attack: barbarian.attack, health: barbarian.health }))
    expect(state.battle?.arena[0]).toMatchObject({ rotation: 0, attack: barbarian.attack, health: barbarian.health })
  })

  it('lets the target place from the battlehand and not the controller\'s barbarians, and the other way round', () => {
    const state = withBattlehand(horde(firstCivGame()), KARANDRAS1)
    const barbarian = barbariansOf(state)[0]
    const mine = findPlayer(state, KARANDRAS1)?.battlehand[0]
    if (barbarian === undefined || mine === undefined) throw new Error('no units')

    // The target cannot place the controller's unit, on either side
    for (const side of ['attacker', 'defender'] as const) {
      const refused = placeUnitInArena(state, { playerId: KARANDRAS1, unitId: barbarian.id, side, position: 0, attack: 1, health: 1 })
      expect(refused.ok).toBe(false)
    }
    // The controller cannot place for the defender, nor a battlehand unit for the barbarians
    expect(unwrapErr(placeUnitInArena(state, { playerId: CASH1981, unitId: barbarian.id, side: 'defender', position: 0, attack: 1, health: 1 })).kind).toBe('NOT_IN_THIS_BATTLE')
    expect(unwrapErr(placeUnitInArena(state, { playerId: CASH1981, unitId: mine.id, side: 'attacker', position: 0, attack: 1, health: 1 })).kind).toBe('ITEM_NOT_FOUND')
    // A third player is not in the battle
    expect(unwrapErr(placeUnitInArena(state, { playerId: ITCHI, unitId: barbarian.id, side: 'attacker', position: 0, attack: 1, health: 1 })).kind).toBe('NOT_IN_THIS_BATTLE')

    // The target's own unit is placed as for any defender, at the printed level
    const placed = placeTarget(state, 0, 0, mine.health)
    expect(placed.battle?.arena[0]).toMatchObject({ side: 'defender', rotation: 0, health: mine.health })
    expect(findPlayer(placed, KARANDRAS1)?.battlehand[0]?.inBattle).toBe(true)
  })

  it('goes by turns: the target first, then the controller, who ends their battle turn like any combatant', () => {
    let state = horde(firstCivGame())
    expect(state.battle?.turn).toBe('defender')
    state = unwrap(endBattleTurn(state, { playerId: KARANDRAS1 }))
    expect(state.battle?.turn).toBe('attacker')
    state = placeBarbarian(state, 0, 0)
    state = unwrap(endBattleTurn(state, { playerId: CASH1981 }))
    expect(state.battle?.turn).toBe('defender')
    // The placement is named in the log when the controller ends the turn
    expect(state.log.some((entry) => entry.publicLog.startsWith('cash1981 places '))).toBe(true)
    expect(unwrapErr(endBattleTurn(state, { playerId: ITCHI })).kind).toBe('NOT_IN_THIS_BATTLE')
  })

  it('does not hand the turn to barbarians who have played all their units, so the other side plays the rest', () => {
    let state = unwrap(endBattleTurn(horde(firstCivGame()), { playerId: KARANDRAS1 }))
    barbariansOf(state).forEach((_, index) => {
      state = placeBarbarian(state, index, index)
      state = unwrap(endBattleTurn(state, { playerId: CASH1981 }))
      expect(state.battle?.turn).toBe('defender')
      state = unwrap(endBattleTurn(state, { playerId: KARANDRAS1 }))
    })
    // The third barbarian is down: the target's turn does not pass any more
    expect(state.battle?.turn).toBe('defender')
    expect(unwrap(endBattleTurn(state, { playerId: KARANDRAS1 })).battle?.turn).toBe('defender')
  })

  it('lets the controller move, return and edit the barbarian units, and the target cannot move them', () => {
    let state = placeBarbarian(horde(firstCivGame()), 0, 0)
    const id = state.battle?.arena[0]?.id ?? ''
    expect(unwrapErr(moveArenaUnit(state, { playerId: KARANDRAS1, arenaUnitId: id, position: 2 })).kind).toBe('NOT_IN_THIS_BATTLE')
    expect(unwrapErr(returnArenaUnitToHand(state, { playerId: KARANDRAS1, arenaUnitId: id })).kind).toBe('NOT_IN_THIS_BATTLE')

    state = unwrap(moveArenaUnit(state, { playerId: CASH1981, arenaUnitId: id, position: 2 }))
    expect(state.battle?.arena[0]?.position).toBe(2)
    state = unwrap(setArenaUnitStat(state, { playerId: CASH1981, arenaUnitId: id, key: 'health', value: 9 }))
    expect(state.battle?.arena[0]?.health).toBe(9)
    state = unwrap(returnArenaUnitToHand(state, { playerId: CASH1981, arenaUnitId: id }))
    expect(state.battle?.arena).toEqual([])
    // The card is in the controller's barbarians again, not stuck in battle, and not in a battlehand
    expect(barbariansOf(state).every((unit) => !unit.inBattle)).toBe(true)
    expect(findPlayer(state, CASH1981)?.battlehand).toEqual([])
  })

  it('a unit of each side on one front fights as ever: the target kills the rank II barbarian only with enough attack', () => {
    let state = withBattlehand(horde(firstCivGame()), KARANDRAS1)
    state = placeBarbarian(state, 0, 0)
    const barbarian = state.battle?.arena[0]
    if (barbarian === undefined) throw new Error('no unit')
    state = unwrap(placeUnitInArena(state, { playerId: KARANDRAS1, unitId: findPlayer(state, KARANDRAS1)?.battlehand[0]?.id ?? '', side: 'defender', position: 0, attack: 1, health: 20 }))
    // The target's attack 1 hurts the rank II unit by 1 (it came in with +1 health)
    expect(state.battle?.arena.find((unit) => unit.side === 'attacker')?.health).toBe(barbarian.health - 1)
  })
})

describe('the barbarians attack: the end', () => {
  /** The barbarians have one unit, the target none: the barbarians win. */
  const barbariansLeading = (state = firstCivGame()): GameState => placeBarbarian(horde(state), 0, 0)
  /** The target and the controller each have a unit; the barbarian unit is killed, so the target wins. */
  const targetLeading = (state = firstCivGame()): GameState => {
    let next = placeBarbarian(horde(withBattlehand(state, KARANDRAS1)), 0, 0)
    next = placeTarget(next, 0, 1)
    return unwrap(killArenaUnit(next, { playerId: KARANDRAS1, arenaUnitId: next.battle?.arena.find((unit) => unit.side === 'attacker')?.id ?? '' }))
  }

  it('gives a battle the barbarians win to nobody: no Code of Laws coin for the target nor the controller', () => {
    let state = withTech(withTech(firstCivGame(), KARANDRAS1, 'Code of Laws'), CASH1981, 'Code of Laws')
    state = barbariansLeading(state)
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    expect(ended.log.at(-1)?.publicLog ?? '').not.toContain('Code of Laws')
    expect(ended.log.some((entry) => entry.publicLog.includes('Barbarians won with'))).toBe(true)
    expect(coins(ended, KARANDRAS1)).toBe(0)
    expect(coins(ended, CASH1981)).toBe(0)
    expect(ended.endedBattle?.codeOfLawsCoin).toBeUndefined()
    expect(ended.endedBattle?.summary?.find((side) => side.side === 'attacker')).toMatchObject({ kind: 'barbarians', label: 'Barbarians', combatBonus: 0 })
  })

  it('gives the target the Code of Laws coin when they win, and the line names them', () => {
    const state = withTech(targetLeading(), KARANDRAS1, 'Code of Laws')
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    expect(coins(ended, KARANDRAS1)).toBe(1)
    expect(coins(ended, CASH1981)).toBe(0)
    expect(ended.log.some((entry) => entry.publicLog === 'Karandras1 gains a coin on Code of Laws for winning (1/4)')).toBe(true)
    expect(ended.log.some((entry) => entry.publicLog.includes('Karandras1 won with'))).toBe(true)
    expect(ended.endedBattle?.codeOfLawsCoin).toMatchObject({ playerId: KARANDRAS1, tech: 'Code of Laws' })
  })

  it('goes to the defender, the target, on a tie, and they get the coin', () => {
    // No units on either side: 0 against 0
    const state = withTech(horde(firstCivGame()), KARANDRAS1, 'Code of Laws')
    const ended = unwrap(endBattleAction(state, { playerId: KARANDRAS1 }))
    expect(coins(ended, KARANDRAS1)).toBe(1)
    expect(ended.log.some((entry) => entry.publicLog.includes('Karandras1 won with 0 HP vs 0 HP'))).toBe(true)
  })

  it('gives the target one coin a turn, as for any winner', () => {
    const state = withTech(targetLeading(), KARANDRAS1, 'Code of Laws')
    const first = unwrap(endBattleAction(state, { playerId: KARANDRAS1 }))
    // The controller discards the barbarians and the horde comes again the same turn
    const again = horde(unwrap(discardBarbarians(first, CASH1981)))
    const second = unwrap(endBattleAction(again, { playerId: KARANDRAS1 }))
    expect(coins(second, KARANDRAS1)).toBe(1)
    expect(second.endedBattle?.codeOfLawsCoin).toBeUndefined()
  })

  it('does not discard the barbarian units: the controller does, with Discard barbarians, and may then start another horde', () => {
    const ended = unwrap(endBattleAction(targetLeading(), { playerId: CASH1981 }))
    const barbarians = barbariansOf(ended)
    expect(barbarians).toHaveLength(3)
    expect(barbarians.every((unit) => !unit.inBattle)).toBe(true)
    // The killed barbarian unit stays with its controller: nothing went to the pile with End battle
    expect(ended.discardedItems).toHaveLength(targetLeading().discardedItems.length)
    // The target's unit lived and is back in their hand, free again
    expect(findPlayer(ended, KARANDRAS1)?.battlehand.every((unit) => !unit.inBattle)).toBe(true)

    expect(unwrapErr(initiateBarbarianAttack(ended, { controllerId: CASH1981, targetId: KARANDRAS1, rank: 2, openingTurn: 'defender', publicLine: LINE })).kind).toBe('BARBARIANS_NOT_DISCARDED')
    const discarded = unwrap(discardBarbarians(ended, CASH1981))
    expect(barbariansOf(discarded)).toEqual([])
    expect(discarded.discardedItems).toHaveLength(ended.discardedItems.length + 3)
    expect(horde(discarded).battle).not.toBeNull()
  })

  it('is taken back by Undo end battle, the coin and the locked barbarian cards included', () => {
    const state = withTech(targetLeading(), KARANDRAS1, 'Code of Laws')
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    expect(unwrapErr(undoEndBattle(ended, { playerId: KARANDRAS1 })).kind).toBe('NOT_IN_THIS_BATTLE')
    const restored = unwrap(undoEndBattle(ended, { playerId: CASH1981 }))

    expect(restored.battle?.attacker).toEqual({ kind: 'barbarians', playerId: CASH1981 })
    expect(restored.battle?.barbarianRank).toBe(2)
    expect(restored.battle?.arena).toHaveLength(2)
    expect(restored.endedBattle).toBeNull()
    expect(coins(restored, KARANDRAS1)).toBe(0)
    expect(barbariansOf(restored).filter((unit) => unit.inBattle)).toHaveLength(1)
    expect(findPlayer(restored, KARANDRAS1)?.battlehand.filter((unit) => unit.inBattle)).toHaveLength(1)
    expect(restored.discardedItems).toHaveLength(state.discardedItems.length)
    expect(findPlayer(restored, KARANDRAS1)?.items.map((item) => item.id)).toEqual(findPlayer(state, KARANDRAS1)?.items.map((item) => item.id))
  })

  it('does not offer the target a village conquest for beating the horde', () => {
    // cash1981 (Romans) marched onto a village, so they have a pending conquest; karandras1 sends the horde at them and loses
    let state = march()
    state = withBattlehand(state, CASH1981)
    state = unwrap(
      initiateBarbarianAttack(state, { controllerId: KARANDRAS1, targetId: CASH1981, rank: 2, openingTurn: 'defender', publicLine: LINE }),
    )
    const pending = state.pendingConquests
    expect(pending?.length).toBe(1)
    const unit = findPlayer(state, CASH1981)?.battlehand[0]
    if (unit === undefined) throw new Error('no unit')
    state = unwrap(placeUnitInArena(state, { playerId: CASH1981, unitId: unit.id, side: 'defender', position: 0, attack: 1, health: 3 }))
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    expect(ended.conquestOffers ?? []).toEqual([])
    expect(ended.pendingConquests).toEqual(pending)
    expect(ended.endedBattle?.conquest).toBeUndefined()
  })
})

describe('the barbarians attack a city', () => {
  /** cash1981 is Red, karandras1 Blue. A blue city on D4. */
  const cityGame = (city = 'cities/bluecity2'): GameState => {
    const base = withColours(firstCivGame())
    return put(base, KARANDRAS1, city, 3, 3)
  }
  const cityOf = (state: GameState) => state.board.pieces.find((piece) => piece.category === 'city')

  it('gives the defended city its defence bonus, which the barbarians do not have', () => {
    const base = cityGame('cities/bluecitywalled2')
    const state = horde(base, { defendedCityId: cityOf(base)?.id ?? '' })
    expect(state.battle?.defendedCityId).toBe(cityOf(base)?.id)
    expect(cityDefenceOf(state, state.battle!)).toMatchObject({ total: 10, cityLabel: 'City D4' })
    const [attacker, defender] = battleSummaries(state)
    expect(attacker).toMatchObject({ kind: 'barbarians', combatBonus: 0, cityDefence: null })
    expect(defender?.cityDefence?.total).toBe(10)
    expect(defender?.combatBonus).toBe(10)
    // The public view carries it too
    expect(toPlayerView(state, CASH1981).battleSummary.find((side) => side.side === 'defender')?.cityDefence?.total).toBe(10)
  })

  it('has no city bonus when no city is named', () => {
    const state = horde(cityGame())
    expect(cityDefenceOf(state, state.battle!)).toBeNull()
  })

  it('uses up a fortification at the end, whoever wins, and puts it back with the undo', () => {
    const base = cityGame()
    const fortified = put(base, KARANDRAS1, FORTIFICATION_ASSET_ID, 3, 3)
    const state = horde(fortified, { defendedCityId: cityOf(base)?.id ?? '' })
    expect(cityDefenceOf(state, state.battle!)?.total).toBe(8)
    const ended = unwrap(endBattleAction(state, { playerId: KARANDRAS1 }))
    expect(ended.board.pieces.some((piece) => piece.assetId === FORTIFICATION_ASSET_ID)).toBe(false)
    const restored = unwrap(undoEndBattle(ended, { playerId: KARANDRAS1, at: AT }))
    expect(restored.board.pieces.some((piece) => piece.assetId === FORTIFICATION_ASSET_ID)).toBe(true)
  })
})

/** The first game with Cash Red and Karandras Blue and a map covered by tile backs. */
function withColours(base: GameState): GameState {
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return coverMap({ ...base, players: base.players.map((player, index) => ({ ...player, color: colours[index] ?? 'Yellow' })) })
}

describe('End battle reveals only the players\' battlehands (#415)', () => {
  it('writes one reveal line for the player side and none for the barbarians', () => {
    const state = withBattlehand(horde(firstCivGame()), KARANDRAS1)
    const ended = unwrap(endBattleAction(state, { playerId: KARANDRAS1 }))
    const reveals = ended.log.filter((entry) => entry.publicLog.includes('from their battlehand'))
    expect(reveals).toHaveLength(1)
    expect(reveals[0]!.publicLog.startsWith('Karandras1 reveals')).toBe(true)
  })
})
