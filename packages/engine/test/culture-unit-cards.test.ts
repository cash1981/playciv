/**
 * Duty and Honor, Nationalism and Patriotism: "Battle: Before drawing your battle force, build 1 / up to 2 / up to 3 unlocked
 * units for free." The units are unit cards drawn into the hand, one per chosen deck; the battlehand is not touched.
 */

import { describe, expect, it } from 'vitest'

import { endBattleAction, initiateBattle, placeUnitInArena } from '../src/actions/arena.js'
import { draw, drawUnitsForBattle, revealAndDiscardBattlehand } from '../src/actions/draw.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { applyCancellation } from '../src/cancellation.js'
import { isUnit, itemName } from '../src/item.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-12-09T12:00:00.000Z'

/** cash1981 has drawn two infantry for a battle against karandras1, who has drawn one. */
function fight(): GameState {
  let state = firstCivGame()
  for (const [playerId, count] of [[CASH1981, 2], [KARANDRAS1, 1]] as const) {
    for (let i = 0; i < count; i++) state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: count }))
  }
  return unwrap(initiateBattle(state, { initiatorId: CASH1981, opponentId: KARANDRAS1 }))
}

const holding = (state: GameState, name: string, playerId = CASH1981) => {
  const card = withCardInHand(state, name, playerId)
  return { state: card.state, cardId: card.itemId }
}

const play = (state: GameState, cardId: string, units?: readonly string[], playerId = CASH1981) =>
  performAssistedAction(state, {
    playerId,
    action: 'playCard',
    requestId: 'u1',
    at: AT,
    payload: { itemId: cardId, targets: [], ...(units === undefined ? {} : { units }) },
  })

const statusOf = (state: GameState, name: string, playerId = CASH1981) => {
  const card = playableCardsOf(state, findPlayer(state, playerId)!).find((candidate) => candidate.name === name)
  if (card === undefined) throw new Error(`${name} is not listed`)
  return card
}

const unitCardsOf = (state: GameState, playerId = CASH1981) => findPlayer(state, playerId)!.items.filter(isUnit)
/** The unit cards the player holds in `after` that were not in the hand in `before`: what the card built. */
const builtSince = (before: GameState, after: GameState, playerId = CASH1981) => {
  const had = new Set(findPlayer(before, playerId)!.items.map((item) => item.id))
  return unitCardsOf(after, playerId).filter((unit) => !had.has(unit.id))
}
const deckCount = (state: GameState, sheetName: string): number => state.items.filter((item) => item.sheetName === sheetName).length

function undoByVote(state: GameState, requestId = 'u1', playerId = CASH1981) {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId }))
  for (const voter of [CASH1981, KARANDRAS1, ITCHI, CHUL].filter((id) => id !== playerId)) {
    next = unwrap(vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT }))
  }
  return next
}

describe('when the free-unit cards can be played', () => {
  it('lists each card with how many units it builds and the decks, ready for a combatant of a battle', () => {
    for (const [name, max] of [['Duty and Honor', 1], ['Nationalism', 2], ['Patriotism', 3]] as const) {
      const fighting = holding(fight(), name).state
      expect(statusOf(fighting, name)).toMatchObject({ status: 'ready', freeUnits: { max, sheets: ['INFANTRY', 'MOUNTED', 'ARTILLERY'] } })
    }
  })

  it('waits for a battle to start: with none on it is not ready and cannot be played', () => {
    for (const name of ['Duty and Honor', 'Nationalism', 'Patriotism']) {
      const idle = holding(firstCivGame(), name)
      expect(statusOf(idle.state, name)).toMatchObject({ status: 'wrong-phase', reason: 'Played in a battle, once it has started.' })
      expect(unwrapErr(play(idle.state, idle.cardId, ['INFANTRY'])).kind).toBe('ASSISTED_ACTION_REJECTED')
    }
  })

  it('is not ready for a player who is not in the battle that is on', () => {
    const outside = holding(fight(), 'Nationalism', ITCHI).state
    expect(statusOf(outside, 'Nationalism', ITCHI)).toMatchObject({ status: 'wrong-phase', reason: 'You are not fighting in this battle.' })
  })

  it('is unavailable when no unlocked unit deck has a card left', () => {
    const { state } = holding(fight(), 'Nationalism')
    const empty = {
      ...state,
      items: state.items.filter((item) => !['INFANTRY', 'MOUNTED', 'ARTILLERY'].includes(item.sheetName)),
      discardedItems: state.discardedItems.filter((item) => !['INFANTRY', 'MOUNTED', 'ARTILLERY'].includes(item.sheetName)),
    }
    expect(statusOf(empty, 'Nationalism')).toMatchObject({ status: 'unavailable' })
    expect(statusOf(state, 'Nationalism').status).toBe('ready')
  })

  it('offers only the unit decks that still have a card', () => {
    const { state } = holding(fight(), 'Nationalism')
    const noInfantry = {
      ...state,
      items: state.items.filter((item) => item.sheetName !== 'INFANTRY'),
      discardedItems: state.discardedItems.filter((item) => item.sheetName !== 'INFANTRY'),
    }
    expect(statusOf(noInfantry, 'Nationalism')).toMatchObject({ status: 'ready', freeUnits: { sheets: ['MOUNTED', 'ARTILLERY'] } })
  })

  it('is refused when a player outside the battle tries to play it', () => {
    const { state, cardId } = holding(fight(), 'Nationalism', ITCHI)
    expect(unwrapErr(play(state, cardId, ['INFANTRY'], ITCHI)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('is not ready once the battle has ended', () => {
    const ended = unwrap(endBattleAction(fight(), { playerId: CASH1981 }))
    expect(statusOf(holding(ended, 'Patriotism').state, 'Patriotism').status).toBe('wrong-phase')
  })
})

describe('building the units', () => {
  it('draws one unit card of each chosen deck into the hand, not the battlehand, and discards the card', () => {
    const { state, cardId } = holding(fight(), 'Nationalism')
    const before = findPlayer(state, CASH1981)!
    const after = unwrap(play(state, cardId, ['INFANTRY', 'ARTILLERY']))
    const player = findPlayer(after, CASH1981)!
    const fresh = player.items.filter((item) => isUnit(item) && !before.items.some((held) => held.id === item.id))
    expect(fresh.map((unit) => isUnit(unit) && unit.kind).sort()).toEqual(['artillery', 'infantry'])
    expect(player.battlehand.map((unit) => unit.id)).toEqual(before.battlehand.map((unit) => unit.id))
    expect(player.items.some((item) => item.id === cardId)).toBe(false)
    expect(after.discardedItems.some((item) => item.id === cardId)).toBe(true)
    expect(deckCount(after, 'ARTILLERY')).toBe(deckCount(state, 'ARTILLERY') - 1)
  })

  it('builds fewer than the card allows', () => {
    const { state, cardId } = holding(fight(), 'Patriotism')
    const after = unwrap(play(state, cardId, ['MOUNTED']))
    expect(builtSince(state, after).map((unit) => unit.kind)).toEqual(['mounted'])
    const three = unwrap(play(state, cardId, ['MOUNTED', 'MOUNTED', 'INFANTRY']))
    expect(builtSince(state, three)).toHaveLength(3)
  })

  it('says the type and item number in the public line and the card in the own log only', () => {
    const { state, cardId } = holding(fight(), 'Nationalism')
    const after = unwrap(play(state, cardId, ['INFANTRY', 'ARTILLERY']))
    const units = builtSince(state, after)
    const said = after.log.find((entry) => entry.assistedActionId === 'u1')?.publicLog ?? ''
    const made = units
      .map((unit) => `${unit.kind.charAt(0).toUpperCase()}${unit.kind.slice(1)} item number #${unit.itemNumber}`)
      .join(', ')
    expect(said).toContain(`building 2 units for free (${made})`)
    for (const unit of units) expect(said).not.toContain(itemName(unit))
    const own = after.log.filter((entry) => entry.playerId === CASH1981 && entry.privateLog.startsWith('Nationalism:')).map((entry) => entry.privateLog)
    expect(own).toEqual(units.map((unit) => `Nationalism: you built ${itemName(unit)} item number #${unit.itemNumber}`))
  })

  it('refuses too many units, none, an unknown or locked deck, and plays by hand without units', () => {
    const duty = holding(fight(), 'Duty and Honor')
    expect(unwrapErr(play(duty.state, duty.cardId, ['INFANTRY', 'INFANTRY'])).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(play(duty.state, duty.cardId, [])).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(play(duty.state, duty.cardId, ['AIRCRAFT'])).kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(unwrapErr(play(duty.state, duty.cardId, ['CULTURE'])).kind).toBe('ASSISTED_ACTION_REJECTED')
    // Nothing changed after a refusal, and a play without a choice only logs the card
    const byHand = unwrap(play(duty.state, duty.cardId))
    expect(builtSince(duty.state, byHand)).toHaveLength(0)
    expect(byHand.discardedItems.some((item) => item.id === duty.cardId)).toBe(true)
  })

  it('offers aircraft once Flight is known', () => {
    const { state } = holding(fight(), 'Nationalism')
    const flown = {
      ...state,
      players: state.players.map((candidate) =>
        candidate.playerId === CASH1981
          ? { ...candidate, techsChosen: [...candidate.techsChosen, { name: 'Flight', level: 4, hidden: false }] as typeof candidate.techsChosen }
          : candidate,
      ),
    }
    expect(statusOf(flown, 'Nationalism').freeUnits?.sheets).toContain('AIRCRAFT')
  })
})

describe('taking the units back', () => {
  it('is undone by a vote: the card is back in the hand and the unit cards in their decks', () => {
    const { state, cardId } = holding(fight(), 'Nationalism')
    const after = unwrap(play(state, cardId, ['MOUNTED', 'ARTILLERY']))
    const undone = undoByVote(after)
    const before = findPlayer(state, CASH1981)!
    expect(new Set(findPlayer(undone, CASH1981)!.items.map((item) => item.id))).toEqual(new Set(before.items.map((item) => item.id)))
    expect(deckCount(undone, 'MOUNTED')).toBe(deckCount(state, 'MOUNTED'))
    expect(deckCount(undone, 'ARTILLERY')).toBe(deckCount(state, 'ARTILLERY'))
  })

  it('puts the unit cards back with new item numbers, so the number in the public line is not their number in the deck', () => {
    const { state, cardId } = holding(fight(), 'Nationalism')
    const after = unwrap(play(state, cardId, ['INFANTRY', 'ARTILLERY']))
    const numbers = builtSince(state, after).map((unit) => unit.itemNumber)
    const undone = undoByVote(after)
    const back = undone.items.filter((item) => builtSince(state, after).some((unit) => unit.id === item.id))
    expect(back).toHaveLength(2)
    for (const item of back) expect(numbers).not.toContain(item.itemNumber)
    expect(undone.itemCounter).toBeGreaterThan(after.itemCounter)
  })

  it('is refused once a built unit is in the arena', () => {
    const { state, cardId } = holding(fight(), 'Duty and Honor')
    const after = unwrap(play(state, cardId, ['INFANTRY']))
    const built = builtSince(state, after)[0]!
    const drawn = unwrap(drawUnitsForBattle(after, { playerId: CASH1981, numberOfDraws: 10 }))
    const inArena = unwrap(placeUnitInArena(drawn, { playerId: CASH1981, unitId: built.id, side: 'attacker', position: 0, attack: 1, health: 1 }))
    // Only the arena says the unit fought: the battlehand no longer lists it
    // (and its `inBattle` flag is cleared, so that flag does not refuse the undo instead)
    const placed = {
      ...inArena,
      players: inArena.players.map((candidate) =>
        candidate.playerId === CASH1981
          ? { ...candidate, battlehand: [], items: candidate.items.map((item) => (item.id === built.id ? { ...item, inBattle: false } : item)) }
          : candidate,
      ),
    }
    const entry = placed.log.find((candidate) => candidate.assistedActionId === 'u1')!
    let next = unwrap(initiateUndo(placed, { logId: entry.id, playerId: CASH1981 }))
    let error: unknown
    for (const voter of [KARANDRAS1, ITCHI, CHUL]) {
      const result = vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT })
      if (!result.ok) error = result.error
      else next = result.value
    }
    expect(JSON.stringify(error)).toContain('has been drawn for a battle')
  })

  it('is refused once the built unit has been drawn for the battle and revealed, though it never entered the arena', () => {
    const { state, cardId } = holding(fight(), 'Duty and Honor')
    const after = unwrap(play(state, cardId, ['INFANTRY']))
    const built = builtSince(state, after)[0]!
    // Draw every unit in the hand, reveal the battlehand: it is emptied and the unit stays in the hand, no longer hidden
    const drawn = unwrap(drawUnitsForBattle(after, { playerId: CASH1981, numberOfDraws: 20 }))
    const revealed = unwrap(revealAndDiscardBattlehand(drawn, CASH1981))
    const held = findPlayer(revealed, CASH1981)!.items.find((item) => item.id === built.id)!
    expect(held.hidden).toBe(false)
    expect(findPlayer(revealed, CASH1981)!.battlehand).toHaveLength(0)
    const entry = revealed.log.find((candidate) => candidate.assistedActionId === 'u1')!
    let next = unwrap(initiateUndo(revealed, { logId: entry.id, playerId: CASH1981 }))
    let error: unknown
    for (const voter of [KARANDRAS1, ITCHI, CHUL]) {
      const result = vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT })
      if (!result.ok) error = result.error
      else next = result.value
    }
    expect(JSON.stringify(error)).toContain('drawn for a battle or revealed')
  })

  it('names the battle in the public line when played during one', () => {
    const { state, cardId } = holding(fight(), 'Patriotism')
    const after = unwrap(play(state, cardId, ['INFANTRY']))
    expect(after.log.find((entry) => entry.assistedActionId === 'u1')?.publicLog).toContain('(battle)')
  })

  it.each(['during', 'after'])('refuses undo for a drawn but unplaced unit %s the battle', (when) => {
    const { state, cardId } = holding(fight(), 'Nationalism')
    const after = unwrap(play(state, cardId, ['INFANTRY', 'INFANTRY']))
    const built = builtSince(state, after).map((unit) => unit.id)
    const drawn = unwrap(drawUnitsForBattle(after, { playerId: CASH1981, numberOfDraws: 10 }))
    expect(findPlayer(drawn, CASH1981)!.battlehand.some((unit) => built.includes(unit.id))).toBe(true)
    const current = when === 'during' ? drawn : unwrap(endBattleAction(drawn, { playerId: CASH1981 }))
    const entry = current.log.find((candidate) => candidate.assistedActionId === 'u1')!
    let next = unwrap(initiateUndo(current, { logId: entry.id, playerId: CASH1981 }))
    let error: unknown
    for (const voter of [KARANDRAS1, ITCHI, CHUL]) {
      const result = vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT })
      if (!result.ok) error = result.error
      else next = result.value
    }
    expect(JSON.stringify(error)).toContain('has been drawn for a battle')
  })

  it('is refused when a built unit has left the hand', () => {
    const { state, cardId } = holding(fight(), 'Duty and Honor')
    const after = unwrap(play(state, cardId, ['INFANTRY']))
    const gone = {
      ...after,
      players: after.players.map((candidate) =>
        candidate.playerId === CASH1981 ? { ...candidate, items: candidate.items.filter((item) => !isUnit(item)) } : candidate,
      ),
    }
    const entry = gone.log.find((candidate) => candidate.assistedActionId === 'u1')!
    let next = unwrap(initiateUndo(gone, { logId: entry.id, playerId: CASH1981 }))
    let error: unknown
    for (const voter of [KARANDRAS1, ITCHI, CHUL]) {
      const result = vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT })
      if (!result.ok) error = result.error
      else next = result.value
    }
    expect(JSON.stringify(error)).toContain('no longer in')
  })

  it('is rewound by a cancel card, and built again by a counter of that cancel', () => {
    const duty = holding(fight(), 'Duty and Honor')
    const joust = withCardInHand(duty.state, 'Jousting Tourney', ITCHI)
    const tv = withCardInHand(joust.state, 'Primetime TV', CASH1981)
    const baseline = tv.state
    const played = unwrap(play(baseline, duty.cardId, ['INFANTRY']))
    expect(builtSince(baseline, played)).toHaveLength(1)
    const log = played.assistedActions.find((record) => record.id === 'u1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: log, itemId: joust.itemId } }, baseline))
    expect(builtSince(baseline, cancelled)).toHaveLength(0)
    // The cancelled card itself stays on the discard pile
    expect(cancelled.discardedItems.some((item) => item.id === duty.cardId)).toBe(true)
    const countered = unwrap(applyCancellation(cancelled, { playerId: CASH1981, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: tv.itemId } }, played))
    expect(builtSince(baseline, countered)).toHaveLength(1)
  })

  it('puts the built units back in their decks with new item numbers when a cancel card rewinds the card', () => {
    const duty = holding(fight(), 'Nationalism')
    const joust = withCardInHand(duty.state, 'Jousting Tourney', ITCHI)
    const baseline = joust.state
    const played = unwrap(play(baseline, duty.cardId, ['INFANTRY', 'ARTILLERY']))
    const built = builtSince(baseline, played)
    expect(built).toHaveLength(2)
    const log = played.assistedActions.find((record) => record.id === 'u1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: log, itemId: joust.itemId } }, baseline))
    expect(builtSince(baseline, cancelled)).toHaveLength(0)
    for (const unit of built) {
      const back = cancelled.items.find((item) => item.id === unit.id)
      // The unit cards are in their decks again, under another number than the holder knows
      expect(back?.ownerId).toBeNull()
      expect(back?.itemNumber).not.toBe(unit.itemNumber)
    }
    // Everyone else draws: no card they get carries a number the holder saw
    const known = new Set(built.map((unit) => unit.itemNumber))
    let drawing = cancelled
    for (let i = 0; i < 6; i++) {
      for (const sheetName of ['INFANTRY', 'ARTILLERY'] as const) {
        const result = draw(drawing, { playerId: KARANDRAS1, sheetName, confirmedOutOfTurn: true })
        if (result.ok) {
          drawing = result.value
          const hand = findPlayer(drawing, KARANDRAS1)!.items
          for (const item of hand) expect(known.has(item.itemNumber)).toBe(false)
        }
      }
    }
  })
})
