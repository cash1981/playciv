/**
 * Exchange of Ideas, Knowledge Shared and Think Tank: "Choose another player. Learn a level I (I or II, III or less) tech of your
 * choice belonging to that player for free. That player then learns a [...] tech of their choice belonging to you for free."
 * Each side gets a free tech grant limited to the other's revealed techs of the allowed levels (as Thomas Edison's).
 */

import { describe, expect, it } from 'vitest'

import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { applyCancellation } from '../src/cancellation.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-12-10T10:00:00.000Z'

/** The player has the tech in the tree, revealed or hidden. */
function knows(state: GameState, playerId: string, techName: string, revealed = true): GameState {
  const chosen = unwrap(chooseTech(state, { playerId, techName }))
  return revealed ? unwrap(revealTech(chosen, { playerId, techName })) : chosen
}

const play = (state: GameState, itemId: string, targets: readonly string[] = [KARANDRAS1], requestId = 'x1') =>
  performAssistedAction(state, { playerId: CASH1981, action: 'playCard', requestId, at: AT, payload: { itemId, targets } })

const grantsOf = (state: GameState, playerId = CASH1981) => findPlayer(state, playerId)!.techGrants

/** cash1981 knows Pottery, karandras1 knows Code of Laws: each has one level I tech the other lacks. */
function swapScene(card = 'Exchange of Ideas'): { readonly state: GameState; readonly itemId: string } {
  let state = knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws')
  const held = withCardInHand(state, card, CASH1981)
  return { state: held.state, itemId: held.itemId }
}

/** The Russians' Communism is a level III tech, but their starting tech is listed in the tree as level 1. */
function withStartingCommunism(state: GameState, playerId: string): GameState {
  const known = knows(state, playerId, 'Communism')
  return {
    ...known,
    players: known.players.map((p) =>
      p.playerId === playerId ? { ...p, techsChosen: p.techsChosen.map((tech) => (tech.name === 'Communism' ? { ...tech, level: 1 } : tech)) } : p,
    ),
  }
}

function undoByVote(state: GameState, requestId: string) {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)!
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  let error: unknown
  for (const voter of [KARANDRAS1, ITCHI, CHUL]) {
    const result = vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT })
    if (!result.ok) error = result.error
    else next = result.value
  }
  return { state: next, error }
}

describe('a starting tech listed as level 1', () => {
  const scene = (card: string) => {
    const held = withCardInHand(withStartingCommunism(knows(firstCivGame(), KARANDRAS1, 'Code of Laws'), CASH1981), card, CASH1981)
    return { state: held.state, itemId: held.itemId }
  }

  it('is not offered by Exchange of Ideas or Knowledge Shared: Communism is a level III tech', () => {
    for (const card of ['Exchange of Ideas', 'Knowledge Shared']) {
      const { state, itemId } = scene(card)
      const played = unwrap(play(state, itemId))
      expect(grantsOf(played, KARANDRAS1), card).toEqual([])
      expect(played.log.at(-1)?.publicLog, card).toContain('Karandras1 may learn nothing')
    }
  })

  it('is offered by Think Tank, which exchanges up to level III', () => {
    const { state, itemId } = scene('Think Tank')
    const played = unwrap(play(state, itemId))
    expect(grantsOf(played, KARANDRAS1)).toMatchObject([{ allowedTechNames: ['Communism'] }])
  })

  it('is refused when it is the only tech to give and the card is too low', () => {
    const held = withCardInHand(withStartingCommunism(firstCivGame(), CASH1981), 'Exchange of Ideas', CASH1981)
    expect(unwrapErr(play(held.state, held.itemId)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })
})

describe('Exchange of Ideas', () => {
  it('gives each player a free tech limited to the other’s revealed techs', () => {
    const { state, itemId } = swapScene()
    const played = unwrap(play(state, itemId))
    expect(grantsOf(played)).toMatchObject([{ source: 'Exchange of Ideas', level: null, allowedTechNames: ['Code of Laws'] }])
    expect(grantsOf(played, KARANDRAS1)).toMatchObject([
      { source: 'Exchange of Ideas, played by cash1981', level: null, allowedTechNames: ['Pottery'] },
    ])
    expect(played.log.at(-1)?.publicLog).toContain('exchanging techs with Karandras1')
    expect(played.log.at(-1)?.publicLog).toContain('cash1981 may learn Code of Laws and Karandras1 may learn Pottery')
    // The other player sees the grant on their own Start of Turn tab, and nobody else does
    expect(toPlayerView(played, KARANDRAS1).you?.startOfTurn?.techGrants).toMatchObject([{ allowedTechNames: ['Pottery'] }])
    expect(toPlayerView(played, ITCHI).you?.startOfTurn?.techGrants).toEqual([])
  })

  it('is spent by revealing the tech that fits, and only that one', () => {
    const { state, itemId } = swapScene()
    const played = unwrap(play(state, itemId))
    const wrong = unwrap(revealTech(unwrap(chooseTech(played, { playerId: CASH1981, techName: 'Masonry' })), { playerId: CASH1981, techName: 'Masonry' }))
    expect(grantsOf(wrong)[0]?.usedFor).toBeUndefined()
    const right = unwrap(revealTech(unwrap(chooseTech(played, { playerId: CASH1981, techName: 'Code of Laws' })), { playerId: CASH1981, techName: 'Code of Laws' }))
    expect(grantsOf(right)[0]?.usedFor).toBe('Code of Laws')
    const theirs = unwrap(revealTech(unwrap(chooseTech(right, { playerId: KARANDRAS1, techName: 'Pottery' })), { playerId: KARANDRAS1, techName: 'Pottery' }))
    expect(grantsOf(theirs, KARANDRAS1)[0]?.usedFor).toBe('Pottery')
  })

  it('cannot be spent by the other player outside their Start of Turn or in a later turn, and the line says so', () => {
    const { state, itemId } = swapScene()
    // Karandras1 has left the Start of Turn phase before the card is played
    const left = unwrap(markPhasesDone(state, { playerId: KARANDRAS1, turnNumber: 1, upToPhase: 'SOT' }))
    const played = unwrap(play(left, itemId))
    expect(played.log.at(-1)?.publicLog).toContain('Karandras1 is not in the Start of Turn phase')
    // The grant is listed on their tab, but is marked as not usable now, so no client offers to learn with it
    expect(toPlayerView(played, KARANDRAS1).you?.startOfTurn?.techGrants).toMatchObject([{ usableNow: false }])
    expect(toPlayerView(unwrap(play(state, itemId)), KARANDRAS1).you?.startOfTurn?.techGrants).toMatchObject([{ usableNow: true }])
    const tried = unwrap(revealTech(unwrap(chooseTech(played, { playerId: KARANDRAS1, techName: 'Pottery' })), { playerId: KARANDRAS1, techName: 'Pottery' }))
    expect(grantsOf(tried, KARANDRAS1)[0]?.usedFor).toBeUndefined()
    // In Start of Turn the line has no such note, and a grant from an earlier turn is not spent
    const inSot = unwrap(play(state, itemId))
    expect(inSot.log.at(-1)?.publicLog).not.toContain('is not in the Start of Turn')
    const stale = {
      ...inSot,
      players: inSot.players.map((candidate) =>
        candidate.playerId === KARANDRAS1 ? { ...candidate, techGrants: candidate.techGrants.map((grant) => ({ ...grant, turnNumber: 0 })) } : candidate,
      ),
    }
    const late = unwrap(revealTech(unwrap(chooseTech(stale, { playerId: KARANDRAS1, techName: 'Pottery' })), { playerId: KARANDRAS1, techName: 'Pottery' }))
    expect(grantsOf(late, KARANDRAS1)[0]?.usedFor).toBeUndefined()
  })

  it('offers only level I techs', () => {
    let state = knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Mathematics')
    const held = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    // Karandras1's only tech is level II: nothing for cash1981, but Pottery still goes the other way
    expect(grantsOf(played)).toEqual([])
    expect(grantsOf(played, KARANDRAS1)).toMatchObject([{ allowedTechNames: ['Pottery'] }])
  })

  it('never offers a hidden tech, or names it in the log', () => {
    let state = knows(firstCivGame(), CASH1981, 'Pottery')
    state = knows(state, KARANDRAS1, 'Code of Laws', false)
    const held = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    expect(grantsOf(played)).toEqual([])
    expect(JSON.stringify(played.log.at(-1))).not.toContain('Code of Laws')
    expect(JSON.stringify(grantsOf(played, KARANDRAS1))).not.toContain('Code of Laws')
  })

  it('leaves out a tech the receiver has revealed, but not one they hold hidden: the omission would give it away', () => {
    let state = knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws')
    const revealedByBoth = knows(state, KARANDRAS1, 'Pottery')
    const held = withCardInHand(revealedByBoth, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    expect(grantsOf(played, KARANDRAS1)).toEqual([])

    // Hidden: the line, the grant and the card's status are as if Karandras1 had not chosen Pottery at all
    const hidden = withCardInHand(knows(state, KARANDRAS1, 'Pottery', false), 'Exchange of Ideas', CASH1981)
    const plain = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    const withHidden = unwrap(play(hidden.state, hidden.itemId))
    const without = unwrap(play(plain.state, plain.itemId))
    expect(grantsOf(withHidden, KARANDRAS1).map((grant) => grant.allowedTechNames)).toEqual(grantsOf(without, KARANDRAS1).map((grant) => grant.allowedTechNames))
    expect(withHidden.log.at(-1)?.publicLog.replace(/item number #\d+/, '')).toBe(without.log.at(-1)?.publicLog.replace(/item number #\d+/, ''))
  })

  it('shows the same card status whatever the receiver holds hidden', () => {
    const base = withCardInHand(knows(firstCivGame(), CASH1981, 'Pottery'), 'Exchange of Ideas', CASH1981)
    const statusOf = (state: GameState) => playableCardsOf(state, findPlayer(state, CASH1981)!).find((candidate) => candidate.name === 'Exchange of Ideas')
    // Everyone holds Pottery hidden: the card is still ready, since Pottery is offered to them
    let everyone = base.state
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) everyone = knows(everyone, playerId, 'Pottery', false)
    expect(statusOf(everyone)?.status).toBe('ready')
    expect(statusOf(base.state)?.status).toBe('ready')
  })

  it('works one way when only one player has something to give', () => {
    const held = withCardInHand(knows(firstCivGame(), KARANDRAS1, 'Code of Laws'), 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    expect(grantsOf(played)).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
    expect(grantsOf(played, KARANDRAS1)).toEqual([])
    const undone = undoByVote(played, 'x1')
    expect(undone.error).toBeUndefined()
    expect(grantsOf(undone.state)).toEqual([])
  })

  it('is not playable, and is refused, when neither player has anything to give', () => {
    const held = withCardInHand(firstCivGame(), 'Exchange of Ideas', CASH1981)
    const card = playableCardsOf(held.state, findPlayer(held.state, CASH1981)!).find((candidate) => candidate.name === 'Exchange of Ideas')
    expect(card?.status).toBe('unavailable')
    expect(card?.reason).toContain('revealed tech')
    expect(unwrapErr(play(held.state, held.itemId)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('is playable once someone has a revealed tech to give', () => {
    const { state } = swapScene()
    const card = playableCardsOf(state, findPlayer(state, CASH1981)!).find((candidate) => candidate.name === 'Exchange of Ideas')
    expect(card?.status).toBe('ready')
  })
})

describe('Knowledge Shared and Think Tank', () => {
  it('Knowledge Shared reaches level II and Think Tank level III, and neither level IV', () => {
    for (const [card, tech, offered] of [
      ['Knowledge Shared', 'Mathematics', true],
      ['Knowledge Shared', 'Banking', false],
      ['Think Tank', 'Banking', true],
    ] as const) {
      const held = withCardInHand(knows(firstCivGame(), KARANDRAS1, tech), card, CASH1981)
      // A tech above the card's level leaves the card with nothing to give: it is refused
      if (!offered) {
        expect(unwrapErr(play(held.state, held.itemId)).kind, `${card} ${tech}`).toBe('ASSISTED_ACTION_REJECTED')
        continue
      }
      expect(grantsOf(unwrap(play(held.state, held.itemId))).length, `${card} ${tech}`).toBe(1)
    }
  })

  it('Think Tank does not reach a level IV tech', () => {
    const held = withCardInHand(knows(firstCivGame(), KARANDRAS1, 'Flight'), 'Think Tank', CASH1981)
    expect(unwrapErr(play(held.state, held.itemId)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })
})

describe('taking the exchange back', () => {
  it('is undone by a vote: the card is back in the hand and both grants are gone', () => {
    const { state, itemId } = swapScene()
    const played = unwrap(play(state, itemId))
    const undone = undoByVote(played, 'x1')
    expect(undone.error).toBeUndefined()
    expect(grantsOf(undone.state)).toEqual([])
    expect(grantsOf(undone.state, KARANDRAS1)).toEqual([])
    expect(findPlayer(undone.state, CASH1981)!.items.some((item) => item.id === itemId)).toBe(true)
  })

  it('is refused while the other player has learned a tech with their grant', () => {
    const { state, itemId } = swapScene()
    const played = unwrap(play(state, itemId))
    const learned = unwrap(revealTech(unwrap(chooseTech(played, { playerId: KARANDRAS1, techName: 'Pottery' })), { playerId: KARANDRAS1, techName: 'Pottery' }))
    expect(JSON.stringify(undoByVote(learned, 'x1').error)).toContain('Karandras1 learned Pottery')
  })

  it('is rewound by a cancel card, which takes both grants away', () => {
    const { state, itemId } = swapScene()
    const joust = withCardInHand(state, 'Jousting Tourney', ITCHI)
    const baseline = joust.state
    const played = unwrap(play(baseline, itemId))
    const log = played.assistedActions.find((record) => record.id === 'x1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: log, itemId: joust.itemId } }, baseline))
    expect(grantsOf(cancelled)).toEqual([])
    expect(grantsOf(cancelled, KARANDRAS1)).toEqual([])
  })

  it('is back after a counter of the cancel', () => {
    const { state, itemId } = swapScene()
    const joust = withCardInHand(state, 'Jousting Tourney', ITCHI)
    const tv = withCardInHand(joust.state, 'Primetime TV', CASH1981)
    const baseline = tv.state
    const played = unwrap(play(baseline, itemId))
    const log = played.assistedActions.find((record) => record.id === 'x1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId: log, itemId: joust.itemId } }, baseline))
    const countered = unwrap(applyCancellation(cancelled, { playerId: CASH1981, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: tv.itemId } }, played))
    expect(grantsOf(countered)).toHaveLength(1)
    expect(grantsOf(countered, KARANDRAS1)).toHaveLength(1)
  })
})
