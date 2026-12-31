/**
 * Exchange of Ideas, Knowledge Shared and Think Tank: "Choose another player. Learn a level I (I or II, III or less) tech of your
 * choice belonging to that player for free. That player then learns a [...] tech of their choice belonging to you for free."
 * Each side gets a free tech grant limited to the other's revealed techs of the allowed levels (as Thomas Edison's).
 */

import { describe, expect, it } from 'vitest'

import { chooseTech, revealTech } from '../src/actions/player.js'
import { joinGame, withdrawFromGame } from '../src/actions/game.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { applyCancellation } from '../src/cancellation.js'
import { techExchangeUndoBlock, undoTechExchange } from '../src/culture-tech-exchange.js'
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

/**
 * The player's pyramid holds `count` more occupants in row `level`, so the room for a higher tech can be set up without choosing real
 * techs. They are blank occupants (as Sir Isaac Newton's), so they count for the room but are nothing to exchange; with `revealed`
 * false they are hidden techs instead, which do not count in what is offered.
 */
function withFillers(state: GameState, playerId: string, level: 1 | 2 | 3, count: number, revealed = true): GameState {
  const template = state.techs.find((tech) => tech.level === level)!
  return {
    ...state,
    players: state.players.map((p) =>
      p.playerId !== playerId
        ? p
        : revealed
          ? { ...p, pyramidPlacements: [...p.pyramidPlacements, ...Array.from({ length: count }, (_, index) => ({ name: `Filler ${level}-${index}`, slot: level }))] }
          : { ...p, techsChosen: [...p.techsChosen, ...Array.from({ length: count }, (_, index) => ({ ...template, id: `filler-${level}-${index}`, name: `Filler ${level}-${index}`, hidden: true }))] },
    ),
  }
}

function undoByVote(state: GameState, requestId: string, voters: readonly string[] = [KARANDRAS1, ITCHI, CHUL]) {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)!
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  let error: unknown
  for (const voter of voters) {
    const result = vote(next, { logId: entry.id, playerId: voter, vote: true, at: AT })
    if (!result.ok) error = result.error
    else next = result.value
  }
  return { state: next, error }
}

describe('a starting tech listed as level 1', () => {
  // `pottery`: cash1981 also has a level I tech to give, so the exchange has something to give on both sides
  const scene = (card: string, pottery = false) => {
    // Karandras1 has room for a level III tech: two level II techs below it
    const base = withFillers(withStartingCommunism(knows(firstCivGame(), KARANDRAS1, 'Code of Laws'), CASH1981), KARANDRAS1, 2, 2)
    const held = withCardInHand(pottery ? knows(base, CASH1981, 'Pottery') : base, card, CASH1981)
    return { state: held.state, itemId: held.itemId }
  }

  it('is not offered by Exchange of Ideas or Knowledge Shared: Communism is a level III tech', () => {
    for (const card of ['Exchange of Ideas', 'Knowledge Shared']) {
      // Communism is all cash1981 has to give, so Karandras1 has nothing to learn and the whole exchange is refused
      const alone = scene(card)
      expect(unwrapErr(play(alone.state, alone.itemId)).kind, card).toBe('ASSISTED_ACTION_REJECTED')
      // With Pottery to give as well, Karandras1 may learn Pottery and never Communism
      const { state, itemId } = scene(card, true)
      const played = unwrap(play(state, itemId))
      expect(grantsOf(played, KARANDRAS1), card).toMatchObject([{ allowedTechNames: ['Pottery'] }])
      expect(JSON.stringify(played.log.at(-1)), card).not.toContain('Communism')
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

  it('shows only the listed techs the receiver has not revealed since, and no grant with none left', () => {
    let scene = knows(knows(firstCivGame(), KARANDRAS1, 'Code of Laws'), KARANDRAS1, 'Masonry')
    scene = knows(scene, CASH1981, 'Pottery')
    const held = withCardInHand(scene, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    const listed = (state: GameState) => toPlayerView(state, CASH1981).you?.startOfTurn?.techGrants.map((grant) => grant.allowedTechNames)
    expect(listed(played)).toEqual([['Code of Laws', 'Masonry']])
    // A tech revealed without the grant (outside the Start of Turn, say) cannot use it any more, so it leaves the list
    const reveal = (state: GameState, name: string): GameState => {
      const chosen = unwrap(chooseTech(state, { playerId: CASH1981, techName: name }))
      return { ...chosen, players: chosen.players.map((p) => (p.playerId === CASH1981 ? { ...p, techsChosen: p.techsChosen.map((tech) => (tech.name === name ? { ...tech, hidden: false } : tech)) } : p)) }
    }
    const one = reveal(played, 'Masonry')
    expect(listed(one)).toEqual([['Code of Laws']])
    // Held hidden, it stays on the list: leaving it out would tell everyone the player holds it
    expect(listed(unwrap(chooseTech(one, { playerId: CASH1981, techName: 'Code of Laws' })))).toEqual([['Code of Laws']])
    expect(listed(reveal(one, 'Code of Laws'))).toEqual([])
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

  it('needs the other player back in their Start of Turn, as the line says, and cannot be spent in a later turn', () => {
    const { state, itemId } = swapScene()
    // Karandras1 has left the Start of Turn phase before the card is played
    const left = unwrap(markPhasesDone(state, { playerId: KARANDRAS1, turnNumber: 1, upToPhase: 'SOT' }))
    const played = unwrap(play(left, itemId))
    expect(played.log.at(-1)?.publicLog).toContain('Karandras1 has ended Start of Turn: reopen Start of Turn')
    // The grant is listed on their tab, but is marked as not usable now, so no client offers to learn with it
    expect(toPlayerView(played, KARANDRAS1).you?.startOfTurn?.techGrants).toMatchObject([{ usableNow: false }])
    expect(toPlayerView(unwrap(play(state, itemId)), KARANDRAS1).you?.startOfTurn?.techGrants).toMatchObject([{ usableNow: true }])
    const tried = unwrap(revealTech(unwrap(chooseTech(played, { playerId: KARANDRAS1, techName: 'Pottery' })), { playerId: KARANDRAS1, techName: 'Pottery' }))
    expect(grantsOf(tried, KARANDRAS1)[0]?.usedFor).toBeUndefined()
    // In Start of Turn the line has no such note, and a grant from an earlier turn is not spent
    const inSot = unwrap(play(state, itemId))
    expect(inSot.log.at(-1)?.publicLog).not.toContain('has ended Start of Turn')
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
    let state = knows(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Mathematics'), KARANDRAS1, 'Code of Laws')
    const held = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    // Karandras1's level II tech is not offered to cash1981, only the level I one; Pottery goes the other way
    expect(grantsOf(played)).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
    expect(grantsOf(played, KARANDRAS1)).toMatchObject([{ allowedTechNames: ['Pottery'] }])
    // A level II tech is all Karandras1 has: nothing for cash1981, so nothing is learned by either
    const only = withCardInHand(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Mathematics'), 'Exchange of Ideas', CASH1981)
    expect(unwrapErr(play(only.state, only.itemId)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('never offers a hidden tech, or names it in the log', () => {
    // Karandras1 holds Code of Laws hidden and Masonry revealed: only Masonry can be offered
    let state = knows(firstCivGame(), CASH1981, 'Pottery')
    state = knows(knows(state, KARANDRAS1, 'Code of Laws', false), KARANDRAS1, 'Masonry')
    const held = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    expect(grantsOf(played)).toMatchObject([{ allowedTechNames: ['Masonry'] }])
    expect(JSON.stringify(played.log.at(-1))).not.toContain('Code of Laws')
    expect(JSON.stringify(grantsOf(played, KARANDRAS1))).not.toContain('Code of Laws')
    expect(played.log.map((line) => line.publicLog).join('\n')).not.toContain('Code of Laws')
    // With only the hidden tech there is nothing to learn: the exchange is refused, and the refusal does not name it
    const alone = withCardInHand(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws', false), 'Exchange of Ideas', CASH1981)
    const refused = unwrapErr(play(alone.state, alone.itemId))
    expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(JSON.stringify(refused)).not.toContain('Code of Laws')
  })

  it('leaves out a tech the receiver has revealed, but not one they hold hidden: the omission would give it away', () => {
    // cash1981 has Pottery and Masonry to give; Karandras1 has Code of Laws to give
    let state = knows(knows(knows(firstCivGame(), CASH1981, 'Pottery'), CASH1981, 'Masonry'), KARANDRAS1, 'Code of Laws')
    const revealedByBoth = knows(state, KARANDRAS1, 'Pottery')
    const held = withCardInHand(revealedByBoth, 'Exchange of Ideas', CASH1981)
    const played = unwrap(play(held.state, held.itemId))
    expect(grantsOf(played, KARANDRAS1)).toMatchObject([{ allowedTechNames: ['Masonry'] }])

    // Hidden: the line, the grant and the card's status are as if Karandras1 had not chosen Pottery at all
    const hidden = withCardInHand(knows(state, KARANDRAS1, 'Pottery', false), 'Exchange of Ideas', CASH1981)
    const plain = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    const withHidden = unwrap(play(hidden.state, hidden.itemId))
    const without = unwrap(play(plain.state, plain.itemId))
    expect(grantsOf(withHidden, KARANDRAS1).map((grant) => grant.allowedTechNames)).toEqual(grantsOf(without, KARANDRAS1).map((grant) => grant.allowedTechNames))
    expect(grantsOf(withHidden, KARANDRAS1)).toMatchObject([{ allowedTechNames: ['Masonry', 'Pottery'] }])
    expect(withHidden.log.at(-1)?.publicLog.replace(/item number #\d+/, '')).toBe(without.log.at(-1)?.publicLog.replace(/item number #\d+/, ''))
  })

  it('shows the same card status whatever the receiver holds hidden', () => {
    // Karandras1 has Code of Laws to give and cash1981 has Pottery
    const base = withCardInHand(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws'), 'Exchange of Ideas', CASH1981)
    const statusOf = (state: GameState) => playableCardsOf(state, findPlayer(state, CASH1981)!).find((candidate) => candidate.name === 'Exchange of Ideas')
    // Everyone else holds Pottery hidden: the card is still ready, since Pottery is offered to them
    let everyone = base.state
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) everyone = knows(everyone, playerId, 'Pottery', false)
    expect(statusOf(everyone)?.status).toBe('ready')
    expect(statusOf(base.state)?.status).toBe('ready')
    expect(JSON.stringify(statusOf(everyone))).toBe(JSON.stringify(statusOf(base.state)))
  })

  describe('with a tech to give on one side only', () => {
    const cardOf = (state: GameState) => playableCardsOf(state, findPlayer(state, CASH1981)!).find((candidate) => candidate.name === 'Exchange of Ideas')

    it.each([
      ['only cash1981 has a tech to give', (state: GameState) => knows(state, CASH1981, 'Pottery')],
      ['only Karandras1 has a tech to give', (state: GameState) => knows(state, KARANDRAS1, 'Code of Laws')],
    ])('is unavailable, and refused with nothing changed, when %s', (_title, setup) => {
      const held = withCardInHand(setup(firstCivGame()), 'Exchange of Ideas', CASH1981)
      const card = cardOf(held.state)
      expect(card?.status).toBe('unavailable')
      // The reason says the exchange runs both ways
      expect(card?.reason).toContain('each way')
      const before = JSON.stringify(held.state)
      const refused = unwrapErr(play(held.state, held.itemId))
      expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
      expect(JSON.stringify(refused)).toContain('each way')
      expect(JSON.stringify(held.state)).toBe(before)
      expect(grantsOf(held.state)).toEqual([])
      expect(grantsOf(held.state, KARANDRAS1)).toEqual([])
    })

    it('refuses a partner who can only give or only take, even when another player could swap', () => {
      // Itchi swaps with cash1981 (Pottery for Code of Laws); Karandras1 has Masonry to give but nothing to learn: Pottery is hers too
      let state = knows(knows(firstCivGame(), CASH1981, 'Pottery'), ITCHI, 'Code of Laws')
      state = knows(knows(state, KARANDRAS1, 'Masonry'), KARANDRAS1, 'Pottery')
      const held = withCardInHand(state, 'Exchange of Ideas', CASH1981)
      expect(cardOf(held.state)?.status).toBe('ready')
      const before = JSON.stringify(held.state)
      const refused = unwrapErr(play(held.state, held.itemId, [KARANDRAS1]))
      expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
      expect(JSON.stringify(refused)).toContain('Karandras1 has no tech to learn from cash1981')
      expect(JSON.stringify(refused)).toContain('both sides')
      expect(JSON.stringify(held.state)).toBe(before)
      // The partner who can swap works
      const played = unwrap(play(held.state, held.itemId, [ITCHI]))
      expect(grantsOf(played)).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
      expect(grantsOf(played, ITCHI)).toMatchObject([{ allowedTechNames: ['Pottery'] }])
    })

    it('counts a tech the receiver holds hidden as offered, and says nothing about it when nothing can be exchanged', () => {
      // Karandras1 holds Pottery hidden: Pottery is still offered to Karandras1, so the swap (Code of Laws for Pottery) works
      const swap = withCardInHand(knows(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws'), KARANDRAS1, 'Pottery', false), 'Exchange of Ideas', CASH1981)
      expect(cardOf(swap.state)?.status).toBe('ready')
      const played = unwrap(play(swap.state, swap.itemId))
      expect(grantsOf(played, KARANDRAS1)).toMatchObject([{ allowedTechNames: ['Pottery'] }])
      // Nothing to learn for cash1981 even though Karandras1 holds Pottery hidden: the card and its refusal read exactly as without it
      const hidden = withCardInHand(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Pottery', false), 'Exchange of Ideas', CASH1981)
      const plain = withCardInHand(knows(firstCivGame(), CASH1981, 'Pottery'), 'Exchange of Ideas', CASH1981)
      expect(JSON.stringify(cardOf(hidden.state))).toBe(JSON.stringify(cardOf(plain.state)))
      const refusedHidden = unwrapErr(play(hidden.state, hidden.itemId))
      expect(JSON.stringify(refusedHidden)).toBe(JSON.stringify(unwrapErr(play(plain.state, plain.itemId))))
      expect(JSON.stringify([cardOf(hidden.state), refusedHidden])).not.toContain('hidden')
      // The reverse: Karandras1 holds Code of Laws hidden, cash1981 has nothing to learn, and the refusal does not name it
      const theirs = withCardInHand(knows(knows(firstCivGame(), CASH1981, 'Pottery'), KARANDRAS1, 'Code of Laws', false), 'Exchange of Ideas', CASH1981)
      expect(JSON.stringify([cardOf(theirs.state), unwrapErr(play(theirs.state, theirs.itemId))])).not.toContain('Code of Laws')
    })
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
      // cash1981 has room for the tech: a level II one sits on two level I techs, a level III one on two level II techs
      const room = withFillers(withFillers(firstCivGame(), CASH1981, 1, 3), CASH1981, 2, tech === 'Banking' ? 2 : 0)
      // cash1981 has Pottery for Karandras1 in return, so the exchange has a tech each way
      const held = withCardInHand(knows(knows(room, KARANDRAS1, tech), CASH1981, 'Pottery'), card, CASH1981)
      // A tech above the card's level leaves cash1981 with nothing to learn: the whole exchange is refused
      if (!offered) {
        expect(unwrapErr(play(held.state, held.itemId)).kind, `${card} ${tech}`).toBe('ASSISTED_ACTION_REJECTED')
        continue
      }
      const played = unwrap(play(held.state, held.itemId))
      expect(grantsOf(played), `${card} ${tech}`).toMatchObject([{ allowedTechNames: [tech] }])
      expect(grantsOf(played, KARANDRAS1), `${card} ${tech}`).toMatchObject([{ allowedTechNames: ['Pottery'] }])
    }
  })

  it('Think Tank does not reach a level IV tech', () => {
    const room = withFillers(withFillers(withFillers(firstCivGame(), CASH1981, 1, 4), CASH1981, 2, 3), CASH1981, 3, 2)
    const held = withCardInHand(knows(room, KARANDRAS1, 'Flight'), 'Think Tank', CASH1981)
    expect(unwrapErr(play(held.state, held.itemId)).kind).toBe('ASSISTED_ACTION_REJECTED')
  })
})

describe('room on the tech pyramid', () => {
  // Karandras1 gives Mathematics (level II) with Knowledge Shared, and Code of Laws (level I, always with room); cash1981 has Pottery
  // for Karandras1 in return
  const scene = (receiverBelow: number, receiverLevel2 = 0, hiddenBelow = 0) => {
    let state = knows(knows(knows(firstCivGame(), KARANDRAS1, 'Mathematics'), KARANDRAS1, 'Code of Laws'), CASH1981, 'Pottery')
    state = withFillers(withFillers(state, CASH1981, 1, receiverBelow), CASH1981, 2, receiverLevel2)
    state = withFillers(state, CASH1981, 1, hiddenBelow, false)
    const held = withCardInHand(state, 'Knowledge Shared', CASH1981)
    return { state: held.state, itemId: held.itemId }
  }

  it('does not offer a level II tech when there are not two more level I techs than level II ones', () => {
    // cash1981 has Pottery (one level I): one tech below a level II tech is not enough, two are
    const none = scene(0)
    expect(grantsOf(unwrap(play(none.state, none.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
    const two = scene(1)
    expect(grantsOf(unwrap(play(two.state, two.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws', 'Mathematics'] }])
  })

  it('follows the pyramid: three level I techs hold two level II techs, and no third', () => {
    // Pottery + 2 fillers = 3 level I. One level II filler leaves room for another, two do not
    const one = scene(2, 1)
    expect(grantsOf(unwrap(play(one.state, one.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws', 'Mathematics'] }])
    const full = scene(2, 2)
    expect(grantsOf(unwrap(play(full.state, full.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
  })

  it('does not offer a level III tech without two level II techs below and no level III tech', () => {
    // Karandras1 also gives Code of Laws, a level I tech, so there is always something for cash1981 to learn
    let state = knows(withFillers(knows(knows(firstCivGame(), KARANDRAS1, 'Banking'), KARANDRAS1, 'Code of Laws'), CASH1981, 1, 4), CASH1981, 'Pottery')
    const noLevel2 = withCardInHand(withFillers(state, CASH1981, 2, 1), 'Think Tank', CASH1981)
    expect(grantsOf(unwrap(play(noLevel2.state, noLevel2.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
    const twoLevel2 = withCardInHand(withFillers(state, CASH1981, 2, 2), 'Think Tank', CASH1981)
    expect(grantsOf(unwrap(play(twoLevel2.state, twoLevel2.itemId)))).toMatchObject([{ allowedTechNames: ['Banking', 'Code of Laws'] }])
    const taken = withCardInHand(withFillers(withFillers(state, CASH1981, 2, 2), CASH1981, 3, 1), 'Think Tank', CASH1981)
    expect(grantsOf(unwrap(play(taken.state, taken.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
  })

  it('always offers a level I tech, whatever the level I row holds', () => {
    const state = withFillers(knows(knows(firstCivGame(), KARANDRAS1, 'Code of Laws'), CASH1981, 'Pottery'), CASH1981, 1, 4)
    const held = withCardInHand(state, 'Exchange of Ideas', CASH1981)
    expect(grantsOf(unwrap(play(held.state, held.itemId)))).toMatchObject([{ allowedTechNames: ['Code of Laws'] }])
  })

  it('counts only revealed techs, so a hidden one changes nothing that is offered', () => {
    // Hidden level I techs do not support the level II tech above them in what is offered: the list must not depend on them
    const hiddenOnly = scene(0, 0, 3)
    expect(grantsOf(unwrap(play(hiddenOnly.state, hiddenOnly.itemId))).map((grant) => grant.allowedTechNames)).toEqual([['Code of Laws']])
    // And they take nothing away: with room, the offer is the same whatever else is hidden
    const roomy = scene(1)
    const roomyHidden = scene(1, 0, 3)
    const offered = grantsOf(unwrap(play(roomy.state, roomy.itemId))).map((grant) => grant.allowedTechNames)
    expect(offered).toEqual([['Code of Laws', 'Mathematics']])
    expect(grantsOf(unwrap(play(roomyHidden.state, roomyHidden.itemId))).map((grant) => grant.allowedTechNames)).toEqual(offered)
  })

  it('leaves the card unplayable when no tech has room', () => {
    const state = scene(0, 0).state
    const bare = { ...state, players: state.players.map((p) => (p.playerId === CASH1981 ? { ...p, techsChosen: [] } : p)) }
    const card = playableCardsOf(bare, findPlayer(bare, CASH1981)!).find((candidate) => candidate.name === 'Knowledge Shared')
    expect(card?.status).toBe('unavailable')
    expect(card?.reason).toContain('room')
  })
})

describe('a partner who withdrew and was replaced', () => {
  // The replacement takes over the hand under a new player id, so the id stored with the play is nobody's any more
  const replaced = (state: GameState): GameState => {
    const gone = unwrap(withdrawFromGame(state, KARANDRAS1))
    return unwrap(joinGame(gone, { playerId: 'replacement', username: 'Replacement' }))
  }

  it('takes the replacement’s grant away when the exchange is undone', () => {
    const { state, itemId } = swapScene()
    const after = replaced(unwrap(play(state, itemId)))
    expect(grantsOf(after, 'replacement')).toHaveLength(1)
    const undone = undoByVote(after, 'x1', ['replacement', ITCHI, CHUL])
    expect(undone.error).toBeUndefined()
    expect(grantsOf(undone.state)).toEqual([])
    expect(grantsOf(undone.state, 'replacement')).toEqual([])
    expect(findPlayer(undone.state, CASH1981)!.items.some((item) => item.id === itemId)).toBe(true)
  })

  it('refuses the undo when the replacement has learned a tech with the grant', () => {
    const { state, itemId } = swapScene()
    const after = replaced(unwrap(play(state, itemId)))
    const learned = unwrap(revealTech(unwrap(chooseTech(after, { playerId: 'replacement', techName: 'Pottery' })), { playerId: 'replacement', techName: 'Pottery' }))
    expect(grantsOf(learned, 'replacement')[0]?.usedFor).toBe('Pottery')
    const undone = undoByVote(learned, 'x1', ['replacement', ITCHI, CHUL])
    expect(JSON.stringify(undone.error)).toContain('Remove it first')
    expect(grantsOf(undone.state, 'replacement')[0]?.usedFor).toBe('Pottery')
  })

  it('finds the grant in the hand of a partner who has withdrawn and is not replaced yet', () => {
    const { state, itemId } = swapScene()
    const gone = unwrap(withdrawFromGame(unwrap(play(state, itemId)), KARANDRAS1))
    const exchange = { otherId: KARANDRAS1, grantId: 'x1:exchange' }
    expect(gone.withdrawnPlayers[0]?.techGrants).toHaveLength(1)
    expect(undoTechExchange(gone, exchange).withdrawnPlayers[0]?.techGrants).toEqual([])
    const learned = { ...gone, withdrawnPlayers: gone.withdrawnPlayers.map((hand) => ({ ...hand, techGrants: hand.techGrants.map((grant) => ({ ...grant, usedFor: 'Pottery' })) })) }
    expect(techExchangeUndoBlock(learned, 'Exchange of Ideas', exchange)).toContain('Remove it first')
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
