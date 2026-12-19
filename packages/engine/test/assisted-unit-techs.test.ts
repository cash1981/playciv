/**
 * The card abilities of the unit techs (issue #327): Mathematics and Ballistics (Iron wounds in a battle),
 * Gunpowder (Any 2) and Combustion (once per turn, a building or walls).
 */

import { describe, expect, it } from 'vitest'

import { endBattleAction, initiateBattle, killArenaUnit, placeUnitInArena, techWound, undoEndBattle } from '../src/actions/arena.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { placePiece, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { SQUARE_SIZE, mapTop, wondersArea } from '../src/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, performAssistedAction, availableActionsFor } from '../src/assisted.js'
import type { AssistedActionKind } from '../src/state.js'
import { techWoundsOwed } from '../src/battle-cards.js'
import { mapCellOf } from '../src/blockade.js'
import { combustionTargets } from '../src/combustion.js'
import { revealAll } from '../src/item.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import { earnTechCoin } from '../src/tech-coins.js'
import type { GameState } from '../src/state.js'

import { player, resourcePattern, resourceText, withCardInHand, withHutInHand, withPieceInArea } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'
import { put, sotTurn } from './sot-fixture.js'

const AT = '2026-11-13T12:00:00.000Z'

const withTech = (state: GameState, techName: string, playerId = CASH1981, reveal = true): GameState => {
  const chosen = unwrap(chooseTech(state, { playerId, techName }))
  return reveal ? unwrap(revealTech(chosen, { playerId, techName })) : chosen
}

const voted = (state: GameState, requestId: string): GameState => {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of [KARANDRAS1, ITCHI, CHUL]) {
    next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  }
  return next
}


/**
 * Gunpowder now does something: it obsoletes a wonder or destroys a building (issue #327). These tests are about how it is paid,
 * so its turn has one building on the map to destroy and a payload that names only the resources destroys it.
 */
const withLibrary = (state: GameState): GameState =>
  unwrap(placePiece(state, { playerId: CASH1981, assetId: 'buildings/library', x: 4 * SQUARE_SIZE + 10, y: mapTop(state.board) + 4 * SQUARE_SIZE + 10 }))
const withLibrary2 = (state: GameState): GameState =>
  unwrap(placePiece(state, { playerId: CASH1981, assetId: 'buildings/library', x: 7 * SQUARE_SIZE + 10, y: mapTop(state.board) + 7 * SQUARE_SIZE + 10 }))
const withTarget = (state: GameState, action: string, payload?: Record<string, unknown>): Record<string, unknown> | undefined =>
  action === 'gunpowder' && payload !== undefined && !('mode' in payload)
    ? { ...payload, mode: 'destroy', buildingPieceId: state.board.pieces.find((piece) => piece.category === 'building')?.id }
    : payload

const press = (
  state: GameState,
  action: AssistedActionKind,
  requestId = 'req-1',
  payload?: Record<string, unknown>,
  confirmedRepeat = false,
  playerId = CASH1981,
) =>
  performAssistedAction(state, {
    playerId,
    action,
    requestId,
    at: AT,
    ...(withTarget(state, action, payload) === undefined ? {} : { payload: withTarget(state, action, payload) as never }),
    ...(confirmedRepeat ? { confirmedRepeat } : {}),
  })

const hasHut = (state: GameState, name: string, playerId = CASH1981): boolean =>
  player(state, playerId).items.some((item) => item.kind === 'hut' && item.name === name && !item.used)

// ---------------------------------------------------------------------------
// Mathematics and Ballistics
// ---------------------------------------------------------------------------

/** Cash (attacker) and Karandras (defender) each have `count` infantry in the arena, 3 health each. */
function fight(count = 2): GameState {
  let state = firstCivGame()
  for (const playerId of [CASH1981, KARANDRAS1]) {
    for (let i = 0; i < count; i++) state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: count }))
  }
  state = unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
  for (const [playerId, side, first] of [
    [CASH1981, 'attacker', 0],
    [KARANDRAS1, 'defender', 10],
  ] as const) {
    for (const [index, unit] of (findPlayer(state, playerId)?.battlehand ?? []).entries()) {
      state = unwrap(placeUnitInArena(state, { playerId, unitId: unit.id, side, position: first + index, attack: 1, health: 3 }))
    }
  }
  return state
}

const enemyUnits = (state: GameState) => (state.battle?.arena ?? []).filter((unit) => unit.placedBy === KARANDRAS1)
const ownUnits = (state: GameState) => (state.battle?.arena ?? []).filter((unit) => unit.placedBy === CASH1981)

const WOUND_TECHS = [
  ['mathematics', 'Mathematics', 3],
  ['ballistics', 'Ballistics', 6],
] as const

describe.each(WOUND_TECHS)('%s (%s, up to %i wounds)', (kind, tech, wounds) => {
  const armed = (): GameState => withHutInHand(withTech(fight(), tech), 'Iron').state
  const used = (): GameState => unwrap(press(armed(), kind))
  const wound = (state: GameState, unitId: string, wounds = 1) => techWound(state, { playerId: CASH1981, tech, arenaUnitId: unitId, wounds })

  it('is not available outside a battle, and says so', () => {
    const state = withHutInHand(withTech(firstCivGame(), tech), 'Iron').state
    expect(assistedAvailability(state, CASH1981, kind)).toMatchObject({ status: 'wrong-phase' })
    expect(unwrapErr(press(state, kind)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('is not available without the tech revealed, or to a player outside the battle', () => {
    const hidden = withHutInHand(withTech(fight(), tech, CASH1981, false), 'Iron').state
    expect(assistedAvailability(hidden, CASH1981, kind)).toMatchObject({ status: 'unavailable' })
    expect(assistedAvailability(withHutInHand(fight(), 'Iron').state, CASH1981, kind)).toMatchObject({ status: 'not-owned' })
    const bystander = withHutInHand(withTech(fight(), tech, ITCHI), 'Iron', ITCHI).state
    expect(assistedAvailability(bystander, ITCHI, kind)).toMatchObject({ status: 'unavailable' })
    expect(unwrapErr(press(bystander, kind, 'req-itchi', undefined, false, ITCHI)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('needs an Iron token', () => {
    const state = withTech(fight(), tech)
    expect(assistedAvailability(state, CASH1981, kind)).toMatchObject({ status: 'needs-resource' })
    expect(unwrapErr(press(state, kind)).kind).toBe('ASSISTED_ACTION_REJECTED')
    // Another resource does not pay for it
    expect(assistedAvailability(withHutInHand(state, 'Wheat').state, CASH1981, kind).status).toBe('needs-resource')
  })

  it('spends the Iron, owes the wounds and writes a public line', () => {
    const state = used()
    expect(hasHut(state, 'Iron')).toBe(false)
    expect(techWoundsOwed(state.battle!, CASH1981, tech)).toBe(wounds)
    expect(state.log.at(-1)?.publicLog).toContain(`used ${tech}: spent 1 ${resourceText(state, 'Iron')} to deal up to ${wounds} wounds`)
    expect(player(state).playerTurns.at(-1)?.usedActions).toContain(`card:${tech}`)
    expect(assistedAvailability(state, CASH1981, kind).status).toBe('used')
  })

  it('also pays with an Iron piece in the player area, and an undo puts that piece back', () => {
    const { state: piece } = withPieceInArea(withTech(fight(), tech), 'resources/iron')
    const paid = unwrap(press(piece, kind))
    expect(paid.board.pieces.some((candidate) => candidate.assetId === 'resources/iron')).toBe(false)
    const undone = voted(paid, 'req-1')
    expect(undone.board.pieces.filter((candidate) => candidate.assetId === 'resources/iron')).toHaveLength(1)
    expect(undoLastBoardChange(paid, CASH1981)).toMatchObject({ ok: false })
  })

  it('deals the number of wounds the player chooses to a unit, spread over the enemy units however they choose', () => {
    let state = used()
    const [first, second] = enemyUnits(state)
    if (first === undefined || second === undefined) throw new Error('missing enemy units')
    state = unwrap(wound(state, first.id, 2))
    expect(enemyUnits(state)[0]?.health).toBe(1)
    expect(techWoundsOwed(state.battle!, CASH1981, tech)).toBe(wounds - 2)
    expect(state.log.at(-1)?.publicLog).toContain(`uses ${tech}: deals 2 wounds to`)
    expect(state.log.at(-1)?.publicLog).toContain('(1 health left)')
    state = unwrap(wound(state, second.id))
    expect(enemyUnits(state).map((unit) => unit.health)).toEqual([1, 2])
    expect(techWoundsOwed(state.battle!, CASH1981, tech)).toBe(wounds - 3)
    expect(state.log.at(-1)?.publicLog).toContain('deals 1 wound to')
    // The player may stop early: nothing forces the rest
    expect(state.battle?.arena.some((unit) => unit.killed)).toBe(false)
  })

  it('kills a unit that takes all its health in one choice, in one line', () => {
    const state = unwrap(wound(used(), enemyUnits(used())[0]!.id, 3))
    expect(enemyUnits(state)[0]).toMatchObject({ health: 0, killed: true })
    expect(state.log.at(-1)?.publicLog).toContain('deals 3 wounds to')
    expect(state.log.at(-1)?.publicLog).toContain('which is killed')
  })

  it('refuses a number that is not a whole number from 1 to what is owed and what the unit has health for, and changes nothing', () => {
    const state = used()
    const target = enemyUnits(state)[0]!
    for (const count of [0, -1, 1.5, Number.NaN, 4, wounds + 1]) {
      expect(unwrapErr(wound(state, target.id, count)).kind).toBe('BATTLE_CARD_REFUSED')
    }
    // More than is owed: one wound left owed, two asked
    const owedOne: GameState = { ...state, battle: { ...state.battle!, techWounds: state.battle!.techWounds!.map((entry) => ({ ...entry, dealt: entry.total - 1 })) } }
    expect(JSON.stringify(unwrapErr(wound(owedOne, target.id, 2)))).toContain('only 1 wound left')
  })

  it('a choice that is more than the first set has left runs over into the second set', () => {
    const state = withHutInHand(used(), 'Iron').state
    const again = unwrap(press(state, kind, 'req-2', undefined, true))
    const target = enemyUnits(again)[0]!
    const oneLeft: GameState = {
      ...again,
      battle: { ...again.battle!, techWounds: again.battle!.techWounds!.map((entry, index) => (index === 0 ? { ...entry, dealt: entry.total - 1 } : entry)) },
    }
    const hit = unwrap(wound(oneLeft, target.id, 3))
    // 1 wound left in the first set and a full second set: the unit's 3 health take 1 + 2
    expect(hit.battle?.techWounds?.map((entry) => entry.dealt)).toEqual([wounds, 2])
    expect(enemyUnits(hit)[0]).toMatchObject({ health: 0, killed: true })
  })

  it('does not name an unannounced target in the public line, and names it in full once its placement is announced', () => {
    const state = used()
    const target = enemyUnits(state)[0]
    if (target === undefined) throw new Error('missing enemy unit')
    expect(target.announced).toBe(false)
    const hit = unwrap(wound(state, target.id))
    const line = hit.log.at(-1)?.publicLog ?? ''
    // The card may still be taken back, so only its front is public
    expect(line).toBe(`cash1981 uses ${tech}: deals 1 wound to the unit on defender front #${target.position} (2 health left)`)
    for (const viewer of [ITCHI, CHUL]) {
      expect(JSON.stringify(toPlayerView(hit, viewer).log)).not.toContain(revealAll(target.unit))
    }
    const announced: GameState = { ...state, battle: { ...state.battle!, arena: state.battle!.arena.map((unit) => ({ ...unit, announced: true })) } }
    const named = unwrap(wound(announced, target.id)).log.at(-1)?.publicLog ?? ''
    expect(named).toContain(`deals 1 wound to ${revealAll(target.unit)} in the arena`)
  })

  it('kills a unit taken to 0 health, and never deals more than it was paid for', () => {
    let state = used()
    const [first, second] = enemyUnits(state)
    if (first === undefined || second === undefined) throw new Error('missing enemy units')
    for (let i = 0; i < 3; i++) state = unwrap(wound(state, first.id))
    expect(enemyUnits(state)[0]).toMatchObject({ health: 0, killed: true })
    expect(unwrapErr(wound(state, first.id)).kind).toBe('BATTLE_CARD_REFUSED')
    // The rest goes to the other unit; 3 + 3 health is more than Mathematics owes in total
    let dealt = 3
    while (dealt < wounds) {
      state = unwrap(wound(state, second.id))
      dealt += 1
    }
    expect(techWoundsOwed(state.battle!, CASH1981, tech)).toBe(0)
    const refused = unwrapErr(wound(state, second.id))
    expect(refused.kind).toBe('BATTLE_CARD_REFUSED')
  })

  it('deals nothing that was not paid for, to own units, to a killed unit or for another tech', () => {
    const unpaid = withTech(fight(), tech)
    const target = enemyUnits(unpaid)[0]
    if (target === undefined) throw new Error('missing enemy unit')
    expect(unwrapErr(wound(unpaid, target.id)).kind).toBe('BATTLE_CARD_REFUSED')

    const paid = used()
    const own = ownUnits(paid)[0]
    if (own === undefined) throw new Error('missing own unit')
    expect(unwrapErr(wound(paid, own.id)).kind).toBe('BATTLE_CARD_REFUSED')
    expect(unwrapErr(wound(paid, 'nobody')).kind).toBe('ARENA_UNIT_NOT_FOUND')
    // The opponent paid nothing, so their wound is refused even though the battle has the entry
    expect(unwrapErr(techWound(paid, { playerId: KARANDRAS1, tech, arenaUnitId: own.id, wounds: 1 })).kind).toBe('BATTLE_CARD_REFUSED')
    const other = tech === 'Mathematics' ? 'Ballistics' : 'Mathematics'
    expect(unwrapErr(techWound(paid, { playerId: CASH1981, tech: other, arenaUnitId: target.id, wounds: 1 })).kind).toBe('BATTLE_CARD_REFUSED')

    const killed = unwrap(killArenaUnit(paid, { playerId: KARANDRAS1, arenaUnitId: target.id }))
    expect(unwrapErr(wound(killed, target.id)).kind).toBe('BATTLE_CARD_REFUSED')
  })

  it('a second use in the same turn needs the confirmation and another Iron', () => {
    const state = withHutInHand(used(), 'Iron').state
    expect(unwrapErr(press(state, kind, 'req-2')).kind).toBe('ASSISTED_ACTION_REJECTED')
    const again = unwrap(press(state, kind, 'req-2', undefined, true))
    expect(techWoundsOwed(again.battle!, CASH1981, tech)).toBe(wounds * 2)
  })

  it('an undo by vote returns the Iron and the wounds are no longer owed', () => {
    const undone = voted(used(), 'req-1')
    expect(hasHut(undone, 'Iron')).toBe(true)
    expect(undone.battle?.techWounds).toBeUndefined()
    expect(player(undone).playerTurns.at(-1)?.usedActions).not.toContain(`card:${tech}`)
    expect(undone.log.at(-1)?.publicLog).toContain(`${tech} was undone`)
    // The wound can no longer be dealt
    const target = enemyUnits(undone)[0]
    if (target === undefined) throw new Error('missing enemy unit')
    expect(unwrapErr(wound(undone, target.id)).kind).toBe('BATTLE_CARD_REFUSED')
  })

  it('an undo is refused once a wound has been dealt, and nothing changes', () => {
    let state = used()
    const target = enemyUnits(state)[0]
    if (target === undefined) throw new Error('missing enemy unit')
    state = unwrap(wound(state, target.id))
    const entry = state.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    const refused = unwrapErr(vote(next, { logId: entry.id, playerId: CHUL, vote: true, at: AT }))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    // The refused vote is an error value, so the state it was asked on stands: still applied, Iron still paid, wound still dealt
    expect(next.assistedActions.find((record) => record.id === 'req-1')?.status).toBe('applied')
    expect(hasHut(next, 'Iron')).toBe(false)
    expect(next.battle?.techWounds?.[0]?.dealt).toBe(1)
  })

  it('an undo is refused once the battle is over and gone, since wounds already dealt cannot be ruled out', () => {
    const paid = used()
    const ended = unwrap(endBattleAction(paid, { playerId: CASH1981 }))
    // A new battle closes the window of the one set aside
    const next = unwrap(initiateBattle(ended, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
    expect(next.endedBattle).toBeNull()
    const entry = next.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let asked = unwrap(initiateUndo(next, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: entry.id, playerId, vote: true, at: AT }))
    const refused = unwrapErr(vote(asked, { logId: entry.id, playerId: CHUL, vote: true, at: AT }))
    expect(refused).toMatchObject({ kind: 'ASSISTED_UNDO_BLOCKED' })
    expect(JSON.stringify(refused)).toContain('battle is over')
    expect(hasHut(asked, 'Iron')).toBe(false)
  })

  it('an undo after End battle works on the battle set aside while no wound was dealt, and not after one', () => {
    const ended = unwrap(endBattleAction(used(), { playerId: CASH1981 }))
    expect(ended.battle).toBeNull()
    expect(ended.endedBattle?.battle.techWounds).toHaveLength(1)
    const undone = voted(ended, 'req-1')
    expect(hasHut(undone, 'Iron')).toBe(true)
    expect(undone.endedBattle?.battle.techWounds).toBeUndefined()

    let dealt = used()
    const target = enemyUnits(dealt)[0]
    if (target === undefined) throw new Error('missing enemy unit')
    dealt = unwrap(wound(dealt, target.id))
    const endedAfter = unwrap(endBattleAction(dealt, { playerId: CASH1981 }))
    const entry = endedAfter.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let asked = unwrap(initiateUndo(endedAfter, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(unwrapErr(vote(asked, { logId: entry.id, playerId: CHUL, vote: true, at: AT })).kind).toBe('ASSISTED_UNDO_BLOCKED')
  })

  it('a confirmed repeat owes a second set of wounds: the first is dealt first, and the second can be undone alone', () => {
    const first = used()
    const state = unwrap(press(withHutInHand(first, 'Iron').state, kind, 'req-2', undefined, true))
    const target = enemyUnits(state)[0]
    if (target === undefined) throw new Error('missing enemy unit')
    const hit = unwrap(wound(state, target.id))
    const [one, two] = hit.battle?.techWounds ?? []
    expect([one?.actionId, one?.dealt, two?.actionId, two?.dealt]).toEqual(['req-1', 1, 'req-2', 0])

    // The second record holds no dealt wound, so it can go while the first one's wound stays
    const undone = voted(hit, 'req-2')
    expect(hasHut(undone, 'Iron')).toBe(true)
    expect(undone.battle?.techWounds?.map((entry) => entry.actionId)).toEqual(['req-1'])
    expect(undone.assistedActions.find((record) => record.id === 'req-1')?.status).toBe('applied')
    // Another use stays held by the first record, so the key is not freed
    expect(player(undone).playerTurns.at(-1)?.usedActions).toContain(`card:${tech}`)

    // The first record's wound is dealt, so its undo is refused
    const entry = hit.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let asked = unwrap(initiateUndo(hit, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(unwrapErr(vote(asked, { logId: entry.id, playerId: CHUL, vote: true, at: AT })).kind).toBe('ASSISTED_UNDO_BLOCKED')
  })

  it('is paid by a culture card that can be played as Iron when the player has no Iron token', () => {
    const state = withCardInHand(withTech(fight(), tech), 'A Princely Gift').state
    expect(assistedAvailability(state, CASH1981, kind)).toMatchObject({ status: 'ready', warning: expect.stringContaining('A Princely Gift') })
    const paid = unwrap(press(state, kind))
    expect(paid.log.at(-1)?.publicLog).toMatch(new RegExp(`used ${tech}: played A Princely Gift item number #\\d+ as Iron to deal up to ${wounds} wounds`))
    expect(techWoundsOwed(paid.battle!, CASH1981, tech)).toBe(wounds)
    // An Iron token is used first, and the card stays
    const both = withHutInHand(state, 'Iron').state
    expect(assistedAvailability(both, CASH1981, kind)).not.toHaveProperty('warning')
    const undone = voted(paid, 'req-1')
    expect(player(undone).items.some((item) => 'name' in item && item.name === 'A Princely Gift')).toBe(true)
    expect(undone.battle?.techWounds).toBeUndefined()
  })

  it('is listed in availableActions with its tech name and the Battle group, for the viewer only', () => {
    const state = armed()
    const mine = availableActionsFor(state, CASH1981).find((entry) => entry.action === kind)
    expect(mine).toMatchObject({ techName: tech, group: 'Battle', phase: 'ANY', status: 'ready' })
    // The wounds owed are plain battle state and the tech is revealed, so nothing private is in the opponent's view
    const paid = used()
    const view = JSON.stringify(toPlayerView(paid, KARANDRAS1))
    expect(view).not.toContain('resources/iron')
    expect(view).toContain('techWounds')
  })
})

describe('Mathematics against barbarians, and with no battle', () => {
  it('the player who controls the barbarians is no combatant: no button, no wound', () => {
    // KARANDRAS1 is to Cash's left, so controls the barbarians
    let state = withHutInHand(withTech(firstCivGame(), 'Mathematics', KARANDRAS1), 'Iron', KARANDRAS1).state
    state = unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: 'barbarians' }))
    expect(state.battle?.defender).toEqual({ kind: 'barbarians', playerId: KARANDRAS1 })
    expect(assistedAvailability(state, KARANDRAS1, 'mathematics')).toMatchObject({ status: 'unavailable' })
    expect(unwrapErr(press(state, 'mathematics', 'req-b', undefined, false, KARANDRAS1)).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(techWound(state, { playerId: KARANDRAS1, tech: 'Mathematics', arenaUnitId: 'any', wounds: 1 })).kind).toBe('NOT_IN_THIS_BATTLE')
  })

  it('techWound with no battle on is refused', () => {
    expect(unwrapErr(techWound(firstCivGame(), { playerId: CASH1981, tech: 'Mathematics', arenaUnitId: 'any', wounds: 1 })).kind).toBe('NO_BATTLE_ACTIVE')
  })
})

// ---------------------------------------------------------------------------
// Gunpowder
// ---------------------------------------------------------------------------

function gunpowderTurn(): GameState {
  const state = withTech(withLibrary(firstCivGame()), 'Gunpowder')
  return unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
}

describe('Gunpowder (Any 2, City Management)', () => {
  const rich = (): GameState => withHutInHand(withHutInHand(gunpowderTurn(), 'Iron').state, 'Wheat').state

  it('needs two tokens of any kind, in City Management with the tech revealed', () => {
    expect(assistedAvailability(gunpowderTurn(), CASH1981, 'gunpowder')).toMatchObject({ status: 'needs-resource' })
    const one = withHutInHand(gunpowderTurn(), 'Iron').state
    expect(assistedAvailability(one, CASH1981, 'gunpowder').status).toBe('needs-resource')
    expect(assistedAvailability(rich(), CASH1981, 'gunpowder').status).toBe('ready')
    expect(assistedAvailability(withHutInHand(withHutInHand(gunpowderTurn(), 'Iron').state, 'Iron').state, CASH1981, 'gunpowder').status).toBe('ready')

    const hidden = withHutInHand(withHutInHand(unwrap(markPhasesDone(withTech(firstCivGame(), 'Gunpowder', CASH1981, false), { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' })), 'Iron').state, 'Wheat').state
    expect(assistedAvailability(hidden, CASH1981, 'gunpowder').status).toBe('unavailable')
    const sot = withHutInHand(withHutInHand(withTech(firstCivGame(), 'Gunpowder'), 'Iron').state, 'Wheat').state
    expect(assistedAvailability(sot, CASH1981, 'gunpowder').status).toBe('wrong-phase')
  })

  it('pays the two tokens the player named and logs the destroyed building', () => {
    const state = rich()
    const paid = unwrap(press(state, 'gunpowder', 'req-1', { resources: ['Iron', 'Wheat'] }))
    expect(hasHut(paid, 'Iron')).toBe(false)
    expect(hasHut(paid, 'Wheat')).toBe(false)
    expect(paid.log.at(-1)?.publicLog).toContain(`used Gunpowder: spent ${resourceText(paid, 'Iron')} and ${resourceText(paid, 'Wheat')}`)
    expect(paid.log.at(-1)?.publicLog).toMatch(new RegExp(`^cash1981 used Gunpowder: spent ${resourcePattern(paid, 'Iron')} and ${resourcePattern(paid, 'Wheat')}, destroying Library on E5 \\(in no single player's outskirts\\)$`))
    expect(assistedAvailability(paid, CASH1981, 'gunpowder').status).toBe('used')
    expect(paid.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'gunpowder' })
  })

  it('pays the same resource twice when the player holds two, and leaves the other tokens alone', () => {
    const state = withHutInHand(withHutInHand(withHutInHand(gunpowderTurn(), 'Iron').state, 'Iron').state, 'Silk').state
    const paid = unwrap(press(state, 'gunpowder', 'req-1', { resources: ['iron', 'Iron'] }))
    expect(hasHut(paid, 'Iron')).toBe(false)
    expect(hasHut(paid, 'Silk')).toBe(true)
  })

  it('pays with pieces in the player area as well as huts', () => {
    const base = withHutInHand(gunpowderTurn(), 'Iron').state
    const { state } = withPieceInArea(base, 'resources/wheat')
    const paid = unwrap(press(state, 'gunpowder', 'req-1', { resources: ['Iron', 'Wheat'] }))
    expect(paid.board.pieces.some((piece) => piece.assetId === 'resources/wheat')).toBe(false)
    expect(hasHut(paid, 'Iron')).toBe(false)
  })

  it('refuses a payment that is not exactly two known resources, though the mode and the target are fine', () => {
    const state = rich()
    // `press` adds a mode and a target to a payload that has none; these carry theirs, so only the names are wrong
    const target = { mode: 'destroy', buildingPieceId: state.board.pieces.find((piece) => piece.category === 'building')?.id }
    const before = JSON.stringify(state)
    for (const resources of [['Iron'], ['Iron', 'Wheat', 'Silk'], ['Iron', 'Gold'], [1, 2], 'Iron', undefined]) {
      expect(unwrapErr(press(state, 'gunpowder', 'req-1', { resources, ...target })).kind).toBe('ASSISTED_ACTION_REJECTED')
    }
    expect(unwrapErr(press(state, 'gunpowder', 'req-1')).kind).toBe('ASSISTED_ACTION_REJECTED')
    // The state that was refused held the tokens and still does; and a payload with good names does pay them
    expect(hasHut(state, 'Iron') && hasHut(state, 'Wheat')).toBe(true)
    expect(JSON.stringify(state)).toBe(before)
    expect(hasHut(unwrap(press(state, 'gunpowder', 'req-1', { resources: ['Iron', 'Wheat'], ...target })), 'Iron')).toBe(false)
  })

  it('is once per turn, with a confirmed repeat', () => {
    // A second building, since the first is destroyed by the first use
    const state = withLibrary2(withHutInHand(withHutInHand(rich(), 'Silk').state, 'Incense').state)
    const first = unwrap(press(state, 'gunpowder', 'req-1', { resources: ['Iron', 'Wheat'] }))
    expect(unwrapErr(press(first, 'gunpowder', 'req-2', { resources: ['Silk', 'Incense'] })).kind).toBe('ASSISTED_ACTION_REJECTED')
    const second = unwrap(press(first, 'gunpowder', 'req-2', { resources: ['Silk', 'Incense'] }, true))
    expect(second.log.at(-1)?.publicLog).toContain('confirmed by the player')
  })

  it('an undo by vote returns exactly the tokens that were spent', () => {
    const base = withHutInHand(rich(), 'Silk').state
    const { state, piece } = withPieceInArea(base, 'resources/iron')
    const paid = unwrap(press(state, 'gunpowder', 'req-1', { resources: ['Iron', 'Silk'] }))
    // An Iron hut comes before an Iron piece, so the hut is paid and the piece stays
    expect(hasHut(paid, 'Iron')).toBe(false)
    expect(paid.board.pieces.some((candidate) => candidate.id === piece.id)).toBe(true)
    const undone = voted(paid, 'req-1')
    expect(hasHut(undone, 'Iron')).toBe(true)
    expect(hasHut(undone, 'Silk')).toBe(true)
    expect(hasHut(undone, 'Wheat')).toBe(true)
    expect(player(undone).playerTurns.at(-1)?.usedActions).not.toContain('card:Gunpowder')

    // Two pieces paid, two pieces back, where they were
    const pieces = withPieceInArea(withPieceInArea(gunpowderTurn(), 'resources/iron').state, 'resources/wheat').state
    const before = [...pieces.board.pieces].map((candidate) => candidate.id).sort()
    const piecesPaid = unwrap(press(pieces, 'gunpowder', 'req-p', { resources: ['Iron', 'Wheat'] }))
    // Two tokens and the building the action destroys
    expect(piecesPaid.board.pieces).toHaveLength(pieces.board.pieces.length - 3)
    expect(undoLastBoardChange(piecesPaid, CASH1981)).toMatchObject({ ok: false })
    // One step further back is protected too: the removals of the spent tokens are not the board Undo's to take, whichever is last
    const lastEntry = piecesPaid.board.history.at(-1)
    const withoutLast: GameState = { ...piecesPaid, board: { ...piecesPaid.board, history: piecesPaid.board.history.slice(0, -1) } }
    expect(lastEntry?.change.kind).toBe('remove')
    expect(undoLastBoardChange(withoutLast, CASH1981)).toMatchObject({ ok: false })
    const piecesBack = voted(piecesPaid, 'req-p')
    expect([...piecesBack.board.pieces].map((candidate) => candidate.id).sort()).toEqual(before)
  })
})

// ---------------------------------------------------------------------------
// Combustion
// ---------------------------------------------------------------------------

function combustionTurn(): GameState {
  const state = coverMap(sotTurn({ techs: ['Combustion'] }))
  return unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' }))
}

/** The id of the piece of `assetId` standing on the square (the last one placed there). */
function pieceAt(state: GameState, assetId: string, column: number, row: number): string {
  const found = state.board.pieces.filter((piece) => {
    const at = mapCellOf(state.board, piece)
    return piece.assetId === assetId && at?.column === column && at.row === row
  })
  const piece = found.at(-1)
  if (piece === undefined) throw new Error(`no ${assetId} on ${column},${row}`)
  return piece.id
}

const burn = (state: GameState, pieceId: string, requestId = 'req-1', confirmedRepeat = false) =>
  press(state, 'combustion', requestId, { pieceId }, confirmedRepeat)

describe('Combustion (once per turn, in Movement)', () => {
  // Cash is Red, Karandras Blue
  const onBuilding = (): GameState => put(put(combustionTurn(), CASH1981, 'buildings/granary', 3, 3), CASH1981, 'figures/redarmy', 3, 3)
  const onWalls = (): GameState => put(put(combustionTurn(), KARANDRAS1, 'cities/bluecitywalled2', 5, 4), CASH1981, 'figures/redarmy', 5, 4)
  const armyOf = (state: GameState, column: number, row: number): string => pieceAt(state, 'figures/redarmy', column, row)

  it('is ready in the open Movement phase only, with the tech revealed', () => {
    expect(assistedAvailability(combustionTurn(), CASH1981, 'combustion').status).toBe('ready')
    const cm = unwrap(markPhasesDone(sotTurn({ techs: ['Combustion'] }), { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
    expect(assistedAvailability(cm, CASH1981, 'combustion').status).toBe('wrong-phase')
    expect(assistedAvailability(unwrap(markPhasesDone(sotTurn(), { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' })), CASH1981, 'combustion').status).toBe('not-owned')
  })

  it('lists one entry for each army standing on a building or another player walled city', () => {
    const state = onBuilding()
    expect(combustionTargets(state, player(state))).toMatchObject([{ pieceId: armyOf(state, 3, 3), column: 3, row: 3, walls: false }])
    const walls = onWalls()
    expect(combustionTargets(walls, player(walls))).toMatchObject([{ pieceId: armyOf(walls, 5, 4), column: 5, row: 4, walls: true }])
    // A building with no army on it, and an army on an empty square, are not targets
    const idle = put(put(combustionTurn(), CASH1981, 'buildings/granary', 3, 3), CASH1981, 'figures/redarmy', 4, 4)
    expect(combustionTargets(idle, player(idle))).toEqual([])
    // A scout is not an army
    const scout = put(put(combustionTurn(), CASH1981, 'buildings/granary', 3, 3), CASH1981, 'figures/redscout', 3, 3)
    expect(combustionTargets(scout, player(scout))).toEqual([])
  })

  it('the player chooses which army acts, among armies on different squares', () => {
    let state = put(put(onBuilding(), CASH1981, 'buildings/market', 6, 6), CASH1981, 'figures/redarmy', 6, 6)
    state = put(state, CASH1981, 'figures/redarmy', 7, 7)
    const targets = combustionTargets(state, player(state))
    expect(targets.map((target) => [target.column, target.row])).toEqual([[3, 3], [6, 6]])
    const second = armyOf(state, 6, 6)
    const used = unwrap(burn(state, second))
    expect(used.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'combustion', pieceId: second, square: { column: 6, row: 6 } })
    expect(used.log.at(-1)?.publicLog).toContain('Market')
    // An army on a square with nothing to destroy is refused
    expect(unwrapErr(burn(state, armyOf(state, 7, 7))).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('refuses a piece that is not an army of the player, or not on the map', () => {
    const state = put(onBuilding(), CASH1981, 'figures/redscout', 3, 3)
    expect(unwrapErr(burn(state, pieceAt(state, 'figures/redscout', 3, 3))).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(burn(state, pieceAt(state, 'buildings/granary', 3, 3))).kind).toBe('ASSISTED_ACTION_REJECTED')
    // Another player's army on a building is not the player's to use
    const theirs = put(put(combustionTurn(), CASH1981, 'buildings/granary', 3, 3), KARANDRAS1, 'figures/bluearmy', 3, 3)
    expect(unwrapErr(burn(theirs, pieceAt(theirs, 'figures/bluearmy', 3, 3))).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(burn(state, 'no-such-piece')).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(press(state, 'combustion', 'req-1')).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(state.assistedActions).toHaveLength(0)
  })

  it('never targets the walls of the player own city, but still those of another player', () => {
    const own = put(put(combustionTurn(), CASH1981, 'cities/redcitywalled2', 5, 4), CASH1981, 'figures/redarmy', 5, 4)
    expect(combustionTargets(own, player(own))).toEqual([])
    expect(unwrapErr(burn(own, armyOf(own, 5, 4))).kind).toBe('ASSISTED_ACTION_REJECTED')
    const enemy = onWalls()
    expect(unwrap(burn(enemy, armyOf(enemy, 5, 4), 'req-2')).assistedActions).toHaveLength(1)
  })

  it('never targets a building in the outskirts of the player own city, but does one in another player city', () => {
    // The city stands on (2,2); (3,3) is in its outskirts
    const own = put(onBuilding(), CASH1981, 'cities/redcity2', 2, 2)
    expect(combustionTargets(own, player(own))).toEqual([])
    expect(unwrapErr(burn(own, armyOf(own, 3, 3))).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(own.assistedActions).toHaveLength(0)
    const enemy = put(onBuilding(), KARANDRAS1, 'cities/bluecity2', 2, 2)
    expect(combustionTargets(enemy, player(enemy))).toMatchObject([{ column: 3, row: 3, walls: false }])
    expect(unwrap(burn(enemy, armyOf(enemy, 3, 3))).assistedActions).toHaveLength(1)
    // Outside every city's outskirts a building belongs to nobody, whoever placed it
    expect(unwrap(burn(onBuilding(), armyOf(onBuilding(), 3, 3))).assistedActions).toHaveLength(1)
  })

  it('removes the building from the board, once per turn, and names it in the log', () => {
    const state = onBuilding()
    const army = armyOf(state, 3, 3)
    const used = unwrap(burn(state, army))
    expect(used.log.at(-1)?.publicLog).toContain('used Combustion: an army destroys')
    expect(used.log.at(-1)?.publicLog).toContain('the building is removed from the map')
    expect(used.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'combustion', walls: false, square: { column: 3, row: 3 }, building: { historyId: used.board.history.at(-1)?.id } })
    // The building is gone, the army stays
    expect(used.board.pieces.some((piece) => piece.assetId === 'buildings/granary')).toBe(false)
    expect(used.board.pieces.some((piece) => piece.id === army)).toBe(true)
    expect(assistedAvailability(used, CASH1981, 'combustion').status).toBe('used')
    expect(unwrapErr(burn(used, army, 'req-2')).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('a confirmed repeat needs another army on another building', () => {
    const state = put(put(onBuilding(), CASH1981, 'buildings/granary', 6, 6), CASH1981, 'figures/redarmy', 6, 6)
    const first = unwrap(burn(state, armyOf(state, 3, 3)))
    const second = unwrap(burn(first, armyOf(first, 6, 6), 'req-2', true))
    expect(second.log.at(-1)?.publicLog).toContain('confirmed by the player')
    expect(second.board.pieces.some((piece) => piece.assetId === 'buildings/granary')).toBe(false)
  })

  it('turns the walls of a walled city an army attacks back to the plain side', () => {
    const state = onWalls()
    const used = unwrap(burn(state, armyOf(state, 5, 4)))
    expect(used.log.at(-1)?.publicLog).toContain('the walls of')
    expect(used.log.at(-1)?.publicLog).toContain('turned back to its unwalled side')
    expect(used.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'combustion', walls: true })
    const city = used.board.pieces.find((piece) => piece.category === 'city' && piece.assetId.startsWith('cities/blue'))
    expect(city?.assetId).toBe('cities/bluecity2')
    expect(used.board.pieces.some((piece) => piece.assetId.includes('walled'))).toBe(false)
  })

  it('an undo by vote frees the use for the turn and puts the building back', () => {
    const state = onBuilding()
    const undone = voted(unwrap(burn(state, armyOf(state, 3, 3))), 'req-1')
    expect(assistedAvailability(undone, CASH1981, 'combustion').status).toBe('ready')
    expect(undone.log.at(-1)?.publicLog).toContain('Combustion was undone')
    expect(undone.log.at(-1)?.publicLog).toContain('Granary was put back')
    expect(undone.board.pieces.filter((piece) => piece.assetId === 'buildings/granary')).toHaveLength(1)
  })

  it('an undo by vote turns the walls back on', () => {
    const state = onWalls()
    const undone = voted(unwrap(burn(state, armyOf(state, 5, 4))), 'req-1')
    expect(undone.board.pieces.some((piece) => piece.assetId === 'cities/bluecitywalled2')).toBe(true)
    expect(undone.log.at(-1)?.publicLog).toContain('were put back')
    expect(assistedAvailability(undone, CASH1981, 'combustion').status).toBe('ready')
  })

  it('refuses the undo vote while another building stands on the square, and keeps the use', () => {
    const state = onBuilding()
    const used = unwrap(burn(state, armyOf(state, 3, 3)))
    const taken = put(used, CASH1981, 'buildings/library', 3, 3)
    const entry = taken.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let asked = unwrap(initiateUndo(taken, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: entry.id, playerId, vote: true, at: AT }))
    const refused = unwrapErr(vote(asked, { logId: entry.id, playerId: CHUL, vote: true, at: AT }))
    expect(refused).toMatchObject({ kind: 'ASSISTED_UNDO_BLOCKED' })
    expect(JSON.stringify(refused)).toContain('cannot be put back')
    expect(assistedAvailability(asked, CASH1981, 'combustion').status).toBe('used')
  })

  it('refuses the walls undo vote when the city marker is not on its plain side any more, and keeps the use', () => {
    const state = onWalls()
    const used = unwrap(burn(state, armyOf(state, 5, 4)))
    const city = used.board.pieces.find((piece) => piece.assetId === 'cities/bluecity2')
    if (city === undefined) throw new Error('no plain city')
    // Another action walled it again by hand: its marker no longer stands as Combustion left it
    const walled = { ...used, board: { ...used.board, pieces: used.board.pieces.map((piece) => (piece.id === city.id ? { ...piece, assetId: 'cities/bluecitywalled2' } : piece)) } }
    const entry = walled.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let asked = unwrap(initiateUndo(walled, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: entry.id, playerId, vote: true, at: AT }))
    const refused = unwrapErr(vote(asked, { logId: entry.id, playerId: CHUL, vote: true, at: AT }))
    expect(refused).toMatchObject({ kind: 'ASSISTED_UNDO_BLOCKED' })
    expect(JSON.stringify(refused)).toContain('not on its plain side')
    expect(assistedAvailability(asked, CASH1981, 'combustion').status).toBe('used')
  })

  it('refuses the walls undo vote when the city is gone', () => {
    const state = onWalls()
    const used = unwrap(burn(state, armyOf(state, 5, 4)))
    const gone = { ...used, board: { ...used.board, pieces: used.board.pieces.filter((piece) => piece.assetId !== 'cities/bluecity2') } }
    const entry = gone.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (entry === undefined) throw new Error('no log line')
    let asked = unwrap(initiateUndo(gone, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: entry.id, playerId, vote: true, at: AT }))
    const refused = unwrapErr(vote(asked, { logId: entry.id, playerId: CHUL, vote: true, at: AT }))
    expect(refused).toMatchObject({ kind: 'ASSISTED_UNDO_BLOCKED' })
    expect(JSON.stringify(refused)).toContain('no longer on the board')
  })

  it('the board Undo cannot take the removal back alone', () => {
    const state = onBuilding()
    const used = unwrap(burn(state, armyOf(state, 3, 3)))
    expect(undoLastBoardChange(used, CASH1981)).toMatchObject({ ok: false })
  })
})

// ---------------------------------------------------------------------------
// Code of Laws
// ---------------------------------------------------------------------------

describe('Code of Laws: a coin for winning a battle, once per turn, max 4', () => {
  const coins = (state: GameState, playerId = CASH1981): number => player(state, playerId).stats.coinSources.codeOfLaws
  /** Cash has the tech revealed and has killed every enemy unit, so Cash wins. */
  const cashWins = (): GameState => {
    let state = withTech(fight(), 'Code of Laws')
    for (const unit of enemyUnits(state)) state = unwrap(killArenaUnit(state, { playerId: KARANDRAS1, arenaUnitId: unit.id }))
    return state
  }

  it('adds a coin to the winner when the battle ends, and says so in the log', () => {
    const ended = unwrap(endBattleAction(cashWins(), { playerId: CASH1981 }))
    expect(coins(ended)).toBe(1)
    // The winner's name appears once, as the author of the line
    expect(ended.log.some((line) => line.publicLog === `${player(ended).username} gains a coin on Code of Laws for winning (1/4)`)).toBe(true)
    expect(ended.endedBattle?.codeOfLawsCoin).toMatchObject({ playerId: CASH1981, tech: 'Code of Laws', source: 'codeOfLaws' })
    expect(player(ended).playerTurns.at(-1)?.usedActions).toContain('coin:Code of Laws')
  })

  it('goes to the defender when the battle is a draw, and to nobody for the loser', () => {
    // Equal totals: the defender wins the draw
    const both = withTech(withTech(fight(), 'Code of Laws'), 'Code of Laws', KARANDRAS1)
    const ended = unwrap(endBattleAction(both, { playerId: CASH1981 }))
    expect(coins(ended, KARANDRAS1)).toBe(1)
    expect(coins(ended)).toBe(0)
    // Cash pressed End battle, but the line names the winner, once, and is theirs
    const line = ended.log.find((entry) => (entry.publicLog ?? '').includes('gains a coin on Code of Laws'))
    expect(line?.publicLog).toBe(`${player(ended, KARANDRAS1).username} gains a coin on Code of Laws for winning (1/4)`)
    expect(line?.playerId).toBe(KARANDRAS1)
    // The defender's own turn record carries the use, though it is not their turn
    expect(player(ended, KARANDRAS1).playerTurns.at(-1)?.usedActions).toContain('coin:Code of Laws')
  })

  it('a battle the barbarians win earns the player who controls them nothing', () => {
    // KARANDRAS1 is to Cash's left, so controls the barbarians; with no units on either side the draw goes to the defender
    const state = unwrap(initiateBattle(withTech(firstCivGame(), 'Code of Laws', KARANDRAS1), { initiatorId: CASH1981, opponentId: 'barbarians' }))
    expect(state.battle?.defender).toEqual({ kind: 'barbarians', playerId: KARANDRAS1 })
    const ended = unwrap(endBattleAction(state, { playerId: CASH1981 }))
    expect(coins(ended, KARANDRAS1)).toBe(0)
    expect(ended.endedBattle?.codeOfLawsCoin).toBeUndefined()
  })

  it('a second won battle the same turn, through End battle again, adds no coin', () => {
    const first = unwrap(endBattleAction(cashWins(), { playerId: CASH1981 }))
    expect(coins(first)).toBe(1)
    // Cash draws a fresh force from the surviving units for the next battle.
    expect(player(first).battlehand).toEqual([])
    let again = unwrap(initiateBattle(first, { initiatorId: CASH1981, opponentId: 'barbarians' }))
    again = unwrap(drawUnitsForBattle(again, { playerId: CASH1981, numberOfDraws: 1 }))
    const unit = findPlayer(again, CASH1981)?.battlehand[0]
    if (unit === undefined) throw new Error('no unit in the battle hand')
    again = unwrap(placeUnitInArena(again, { playerId: CASH1981, unitId: unit.id, side: 'attacker', position: 0, attack: 1, health: 3 }))
    const second = unwrap(endBattleAction(again, { playerId: CASH1981 }))
    expect(second.endedBattle?.summary?.find((side) => side.side === 'attacker')?.label).toBe(player(second).username)
    expect(coins(second)).toBe(1)
    expect(second.endedBattle?.codeOfLawsCoin).toBeUndefined()
  })

  it('adds nothing with the tech hidden or missing, or at 4 coins', () => {
    const hidden = (() => {
      let state = withTech(fight(), 'Code of Laws', CASH1981, false)
      for (const unit of enemyUnits(state)) state = unwrap(killArenaUnit(state, { playerId: KARANDRAS1, arenaUnitId: unit.id }))
      return state
    })()
    expect(coins(unwrap(endBattleAction(hidden, { playerId: CASH1981 })))).toBe(0)
    const missing = (() => {
      let state = fight()
      for (const unit of enemyUnits(state)) state = unwrap(killArenaUnit(state, { playerId: KARANDRAS1, arenaUnitId: unit.id }))
      return state
    })()
    expect(coins(unwrap(endBattleAction(missing, { playerId: CASH1981 })))).toBe(0)
    const full = {
      ...cashWins(),
      players: cashWins().players.map((p) =>
        p.playerId === CASH1981 ? { ...p, stats: { ...p.stats, coinSources: { ...p.stats.coinSources, codeOfLaws: 4 } } } : p,
      ),
    }
    const ended = unwrap(endBattleAction(full, { playerId: CASH1981 }))
    expect(coins(ended)).toBe(4)
    expect(ended.endedBattle?.codeOfLawsCoin).toBeUndefined()
  })

  it('goes up to 6 for the owner of The Internet, as every tech counter does', () => {
    const area = wondersArea(cashWins().board)
    const placed = unwrap(placePiece(cashWins(), { playerId: CASH1981, assetId: 'wonders/internet', x: area.x + 20, y: area.y + 40 }))
    const wonder = placed.board.pieces.at(-1)
    if (wonder === undefined) throw new Error('The Internet should be on the board')
    const owned = unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: wonder.id, ownerId: CASH1981 }))
    const full = {
      ...owned,
      players: owned.players.map((p) =>
        p.playerId === CASH1981 ? { ...p, stats: { ...p.stats, coinSources: { ...p.stats.coinSources, codeOfLaws: 5 } } } : p,
      ),
    }
    const ended = unwrap(endBattleAction(full, { playerId: CASH1981 }))
    expect(coins(ended)).toBe(6)
    expect(ended.log.some((line) => (line.publicLog ?? '').includes('(6/6)'))).toBe(true)
  })

  it('is once per turn: a second won battle the same turn adds no coin', () => {
    const first = unwrap(endBattleAction(cashWins(), { playerId: CASH1981 }))
    expect(coins(first)).toBe(1)
    // The same turn, the same player wins again
    const earned = earnTechCoin(first, CASH1981, 'Code of Laws')
    expect(earned.granted).toBeNull()
    expect(coins(earned.state)).toBe(1)
  })

  it('takes the coin off again when End battle is undone', () => {
    const ended = unwrap(endBattleAction(cashWins(), { playerId: CASH1981 }))
    const undone = unwrap(undoEndBattle(ended, { playerId: CASH1981 }))
    expect(coins(undone)).toBe(0)
    expect(player(undone).playerTurns.at(-1)?.usedActions ?? []).not.toContain('coin:Code of Laws')
    expect(undone.log.at(-1)?.publicLog).toContain('takes the Code of Laws coin off')
    // Ending it again earns the coin once more
    expect(coins(unwrap(endBattleAction(undone, { playerId: CASH1981 })))).toBe(1)
  })
})
