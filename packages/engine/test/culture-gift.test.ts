/**
 * A Gift from Afar (human, 2026-12-11): used as a resource, it MUST name another player, who gets a coin token in their
 * area (and on their Sheet). The coin goes back with an undo or a cancellation, which never gives it again (ruling 249).
 */

import { describe, expect, it } from 'vitest'

import { movePiece, placePiece, removePiece, undoLastBoardChange } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, availableActionsFor, performAssistedAction } from '../src/assisted.js'
import { areaAt, boardAreas, mapTop, slotOrigin, SQUARE_SIZE } from '../src/board.js'
import { applyCancellation, cancellationView } from '../src/cancellation.js'
import type { CancellationCommand } from '../src/cancellation.js'
import { parseResourcePayments, paymentFailureText, spendResource } from '../src/assisted-resources.js'
import { COIN_MARKER_ASSET_ID } from '../src/coin-marker.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { toPlayerView, withPlayer } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { player, withCardInHand, withHutInHand, withPieceInArea } from './assisted-fixture.js'
import { CASH1981 as A, CHUL as D, KARANDRAS1 as B, ITCHI as C, firstCivGame } from './fixture.js'
import { sotTurn } from './sot-fixture.js'

const AT = '2026-12-11T12:00:00.000Z'
const GIFT = 'A Gift from Afar'

const withTech = (state: GameState, techName: string, playerId = A): GameState =>
  unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName })), { playerId, techName }))
const coinsIn = (state: GameState, playerId: string): number =>
  state.board.pieces.filter((piece) =>
    piece.assetId === COIN_MARKER_ASSET_ID &&
    areaAt(boardAreas(state.board, state.players), piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === playerId).length
const sheet = (state: GameState, playerId: string): number => player(state, playerId).stats.coinSources.sheet
const discarded = (state: GameState, id: string): boolean => state.discardedItems.some((item) => item.id === id)
const inHand = (state: GameState, id: string, playerId = A): boolean => player(state, playerId).items.some((item) => item.id === id)
const trade = (state: GameState, playerId: string): number => player(state, playerId).stats.trade
const refusal = (result: { readonly ok: boolean }): string => JSON.stringify(unwrapErr(result as never))
const choice = (id: string, giftTo?: string, resource = 'Wheat') => ({ resource, kind: 'card' as const, id, ...(giftTo === undefined ? {} : { giftTo }) })

const ecology = (state: GameState, payments?: readonly unknown[]) =>
  performAssistedAction(state, { playerId: A, action: 'sot:ecology', requestId: 'req-1', at: AT, ...(payments === undefined ? {} : { payload: { payments } as never }) })

const voted = (state: GameState, requestId: string): GameState => {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: A }))
  for (const playerId of [B, C, D]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return next
}
const tryVote = (state: GameState, requestId: string) => {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: A }))
  let last: ReturnType<typeof vote> | undefined
  for (const playerId of [B, C, D]) {
    last = vote(next, { logId: entry.id, playerId, vote: true, at: AT })
    if (last.ok) next = last.value
  }
  return last
}

/** A holds Ecology (Start of Turn, one Wheat) and A Gift from Afar, and no token. */
function withGift() {
  const gift = withCardInHand(sotTurn({ techs: ['Ecology'] }), GIFT)
  return { state: gift.state, itemId: gift.itemId }
}

describe('paying with A Gift from Afar', () => {
  it('discards the card, puts a coin token in the chosen player\'s area, raises their Sheet by one and names them', () => {
    const { state, itemId } = withGift()
    const snapshot = JSON.stringify(state)
    const used = unwrap(ecology(state, [choice(itemId, D)]))
    expect(JSON.stringify(state)).toBe(snapshot)
    expect(discarded(used, itemId)).toBe(true)
    expect(inHand(used, itemId)).toBe(false)
    expect(coinsIn(used, D)).toBe(coinsIn(state, D) + 1)
    expect(coinsIn(used, A)).toBe(coinsIn(state, A))
    expect(sheet(used, D)).toBe(sheet(state, D) + 1)
    expect(sheet(used, A)).toBe(sheet(state, A))
    expect(used.log.at(-1)?.publicLog).toMatch(/used Ecology: played A Gift from Afar item number #\d+ as Wheat, giving Chul a coin token/)
    const spent = used.assistedActions.at(-1)?.effect
    expect(spent).toMatchObject({ spent: { kind: 'card', resource: 'Wheat', itemId, gift: { toId: D } } })
    // The coin is one history entry of the board, with the Sheet change written on it once
    expect(used.board.history.filter((entry) => entry.change.kind === 'place' && entry.sheet?.[0]?.playerId === D)).toHaveLength(1)
  })

  it('is refused without a recipient, for oneself, for a stranger and for a card that is no Gift, changing nothing', () => {
    const { state, itemId } = withGift()
    const snapshot = JSON.stringify(state)
    expect(refusal(ecology(state))).toContain('who receives its coin token')
    expect(refusal(ecology(state, [choice(itemId)]))).toContain(`Choose who receives the coin token of ${GIFT}`)
    expect(refusal(ecology(state, [choice(itemId, A)]))).toContain('not yourself')
    expect(refusal(ecology(state, [choice(itemId, 'nobody')]))).toContain('not in this game')
    // A player who is gone is not in the game
    const gone = { ...state, players: state.players.filter((candidate) => candidate.playerId !== D) }
    expect(refusal(ecology(gone, [choice(itemId, D)]))).toContain('not in this game')
    // Only the Gift takes a recipient
    const generous = withCardInHand(state, 'A Generous Gift')
    expect(refusal(ecology(generous.state, [choice(generous.itemId, D)]))).toContain('takes no recipient')
    // A piece or a hut is no Gift: a recipient sent with one is refused as well, and no refusal changed the game it was given
    const wheat = withPieceInArea(state, 'resources/wheat')
    const piecePayment = { resource: 'Wheat', kind: 'piece' as const, id: wheat.piece.id, giftTo: D }
    expect(refusal(ecology(wheat.state, [piecePayment]))).toContain('Each payment needs')
    expect(paymentFailureText(wheat.state, A, [piecePayment], 'PLAIN')).toContain('takes no recipient')
    expect(JSON.stringify(state)).toBe(snapshot)
    // The same game pays once it is asked properly: the coin appears only then
    expect(coinsIn(unwrap(ecology(state, [choice(itemId, D)])), D)).toBe(1)
  })

  it('refuses a recipient for a piece at the spend itself, and takes the piece without one', () => {
    const wheat = withPieceInArea(sotTurn({ techs: ['Ecology'] }), 'resources/wheat')
    const pay = (giftTo?: string) => spendResource(wheat.state, A, 'Wheat', undefined, false, { resource: 'Wheat', kind: 'piece', id: wheat.piece.id, ...(giftTo === undefined ? {} : { giftTo }) })
    expect(pay(D)).toEqual({ ok: false, error: 'NO_RESOURCE' })
    expect(pay().ok).toBe(true)
  })

  it('says a Gift can pay only when it really covers what is missing', () => {
    const gift = withCardInHand(sotTurn({ techs: ['Ecology'] }), GIFT)
    const text = (state: GameState, cost: readonly (string | null)[]) => paymentFailureText(state, A, undefined, 'PLAIN', cost)
    // It covers Silk, Wheat, Iron and Spy, alone or in an Any slot
    expect(text(gift.state, ['Silk'])).toContain('can pay it')
    expect(text(gift.state, [null])).toContain('can pay it')
    expect(text(gift.state, ['Incense', 'Iron'])).not.toContain('can pay it')
    // Never Incense or Uranium
    expect(text(gift.state, ['Incense'])).toBe('PLAIN')
    expect(text(gift.state, ['Uranium'])).toBe('PLAIN')
    // One Gift is one resource: three Any slots, or two named kinds, are not covered
    expect(text(gift.state, [null, null, null])).toBe('PLAIN')
    expect(text(gift.state, ['Iron', 'Silk'])).toBe('PLAIN')
    // A card still waiting as the candidate of a reward is not the player's
    const waiting = withPlayer(gift.state, { ...player(gift.state), pendingRewards: [{ id: 'r', kind: 'event', level: 1, step: 3, candidateIds: [gift.itemId], keep: 1 }] })
    expect(text(waiting, ['Silk'])).toBe('PLAIN')
    // With a recipient chosen already, or with a token that pays, nothing is added
    expect(paymentFailureText(gift.state, A, [choice(gift.itemId, D, 'Silk')], 'PLAIN', ['Silk'])).toBe('PLAIN')
    const withHut = withHutInHand(gift.state, 'Iron')
    expect(text(withHut.state, ['Iron', 'Silk'])).toContain('can pay it')
  })

  it('is never picked by an automatic payment, but the action stays ready with a warning asking for its recipient', () => {
    const { state } = withGift()
    const availability = assistedAvailability(state, A, 'sot:ecology')
    expect(availability).toMatchObject({ status: 'ready', warning: expect.stringContaining('choose who receives its coin token in the payment choice') })
    expect(ecology(state).ok).toBe(false)
    // Another card that pays by itself is played instead, and the Gift stays in the hand
    const generous = withCardInHand(state, 'A Generous Gift')
    const used = unwrap(ecology(generous.state))
    expect(discarded(used, generous.itemId)).toBe(true)
    expect(inHand(used, state.players.find((p) => p.playerId === A)?.items.find((item) => 'name' in item && item.name === GIFT)?.id ?? '')).toBe(true)
    expect(coinsIn(used, D) + coinsIn(used, B) + coinsIn(used, C)).toBe(0)
    // A token is used before any card
    const hut = withHutInHand(state, 'Wheat')
    const withToken = unwrap(ecology(hut.state))
    expect(inHand(withToken, state.players.find((p) => p.playerId === A)?.items.find((item) => 'name' in item && item.name === GIFT)?.id ?? '')).toBe(true)
  })

  it('is offered as a payment option with the players who may receive the coin, and a Generous Gift is not', () => {
    const { state, itemId } = withGift()
    const generous = withCardInHand(state, 'A Generous Gift')
    const payment = availableActionsFor(generous.state, A).find((entry) => entry.action === 'sot:ecology')?.payment
    const options = payment?.options ?? []
    expect(options.find((option) => option.choice.id === itemId)?.giftRecipients).toEqual(
      [B, C, D].map((playerId) => ({ playerId, username: player(state, playerId).username })),
    )
    expect(options.find((option) => option.choice.id === generous.itemId)?.giftRecipients).toBeUndefined()
  })

  it('parses an optional recipient for a card only, and nothing else', () => {
    const cost = ['Wheat']
    expect(parseResourcePayments([{ resource: 'Wheat', kind: 'card', id: 'c1', giftTo: 'p1' }], cost)).toEqual({ ok: true, value: [{ resource: 'Wheat', kind: 'card', id: 'c1', giftTo: 'p1' }] })
    expect(parseResourcePayments([{ resource: 'Wheat', kind: 'hut', id: 'c1', giftTo: 'p1' }], cost).ok).toBe(false)
    expect(parseResourcePayments([{ resource: 'Wheat', kind: 'card', id: 'c1', giftTo: 5 }], cost).ok).toBe(false)
    expect(parseResourcePayments([{ resource: 'Wheat', kind: 'card', id: 'c1', giftTo: 'a b' }], cost).ok).toBe(false)
    expect(parseResourcePayments([{ resource: 'Wheat', kind: 'card', id: 'c1', skipGift: true }], cost).ok).toBe(false)
    expect(parseResourcePayments([{ resource: 'Wheat', kind: 'card', id: 'c1', giftTo: 'p1', extra: 1 }], cost).ok).toBe(false)
  })

  it('shows the others nothing new: the card and the recipient are public, the rest of the hand is not', () => {
    const { state, itemId } = withGift()
    const other = withCardInHand(state, 'Migrants')
    const used = unwrap(ecology(other.state, [choice(itemId, D)]))
    for (const viewer of [B, C, D]) {
      const view = JSON.stringify(toPlayerView(used, viewer))
      // The card still held stays private; the server-only record of the coin (`gift`, `toId`, the history id) is in nobody's view
      expect(view).not.toContain(other.itemId)
      expect(view).not.toContain(itemId)
      expect(view).not.toContain('"gift"')
      expect(view).not.toContain('"toId"')
      expect(view).toContain('giving Chul a coin token')
    }
    const mine = JSON.stringify(toPlayerView(used, A))
    expect(mine).not.toContain('"gift"')
    expect(mine).not.toContain('"toId"')
  })
})

describe('undoing an action that paid with A Gift from Afar', () => {
  it('the vote takes the coin back, the Sheet too, and returns the card', () => {
    const { state, itemId } = withGift()
    const used = unwrap(ecology(state, [choice(itemId, D)]))
    const undone = voted(used, 'req-1')
    expect(inHand(undone, itemId)).toBe(true)
    expect(coinsIn(undone, D)).toBe(0)
    expect(sheet(undone, D)).toBe(sheet(state, D))
  })

  it('is refused when the coin has left the recipient\'s player area, and works again once it is back', () => {
    const { state, itemId } = withGift()
    const used = unwrap(ecology(state, [choice(itemId, D)]))
    const coin = used.board.pieces.find((piece) => piece.assetId === COIN_MARKER_ASSET_ID)
    if (coin === undefined) throw new Error('no coin')
    const away = unwrap(movePiece(used, { playerId: D, pieceId: coin.id, x: 5 * SQUARE_SIZE, y: mapTop(used.board) + 5 * SQUARE_SIZE }))
    const refused = tryVote(away, 'req-1')
    expect(refused?.ok).toBe(false)
    expect(JSON.stringify(refused)).toContain('The coin given by A Gift from Afar has left Chul')
    expect(refused).toMatchObject({ error: { kind: 'ASSISTED_UNDO_BLOCKED' } })
    // Moved back into the area, it can be undone
    const home = unwrap(movePiece(away, { playerId: D, pieceId: coin.id, x: coin.x, y: coin.y }))
    expect(tryVote(home, 'req-1')?.ok).toBe(true)
  })

  it('is refused when the coin was removed from the board altogether', () => {
    const { state, itemId } = withGift()
    const used = unwrap(ecology(state, [choice(itemId, D)]))
    const coin = used.board.pieces.find((piece) => piece.assetId === COIN_MARKER_ASSET_ID)
    if (coin === undefined) throw new Error('no coin')
    const gone = unwrap(removePiece(used, { playerId: D, pieceId: coin.id }))
    const refused = tryVote(gone, 'req-1')
    expect(refused).toMatchObject({ ok: false, error: { kind: 'ASSISTED_UNDO_BLOCKED' } })
    expect(JSON.stringify(refused)).toContain('is no longer on the board')
  })

  it('after the vote took the coin back, the board Undo cannot put it on again: no coin, no Sheet from nothing', () => {
    const { state, itemId } = withGift()
    const used = unwrap(ecology(state, [choice(itemId, D)]))
    const undone = voted(used, 'req-1')
    expect(inHand(undone, itemId)).toBe(true)
    expect(coinsIn(undone, D)).toBe(0)
    expect(undone.board.undoFloor).toBe(undone.board.history.length)
    for (const playerId of [A, D]) expect(undoLastBoardChange(undone, playerId).ok).toBe(false)
    expect(coinsIn(undone, D)).toBe(0)
    expect(sheet(undone, D)).toBe(sheet(state, D))
  })

  it('cannot be taken back alone by the board Undo, which leaves the coin and the card', () => {
    const { state, itemId } = withGift()
    const used = unwrap(ecology(state, [choice(itemId, D)]))
    expect(undoLastBoardChange(used, A)).toMatchObject({ ok: false, error: { kind: 'BOARD_UNDO_ASSISTED' } })
    expect(coinsIn(used, D)).toBe(1)
  })
})

describe('playing A Gift from Afar from the card list', () => {
  const play = (state: GameState, itemId: string, targets: readonly string[], resource = 'Iron') =>
    performAssistedAction(state, { playerId: A, action: 'playCard', requestId: 'req-1', at: AT, payload: { itemId, targets: [...targets], resource } })

  it('gives the coin to the chosen player like a payment does, and the vote takes it back', () => {
    const { state, itemId } = withGift()
    const played = unwrap(play(state, itemId, [C]))
    expect(discarded(played, itemId)).toBe(true)
    expect(coinsIn(played, C)).toBe(1)
    expect(sheet(played, C)).toBe(sheet(state, C) + 1)
    expect(played.log.at(-1)?.publicLog).toContain('as Iron, targeting Itchi, who gets a coin token')
    expect(undoLastBoardChange(played, A)).toMatchObject({ ok: false, error: { kind: 'BOARD_UNDO_ASSISTED' } })
    const undone = voted(played, 'req-1')
    expect(inHand(undone, itemId)).toBe(true)
    expect(coinsIn(undone, C)).toBe(0)
    expect(sheet(undone, C)).toBe(sheet(state, C))
  })

  it('after the vote took the coin back, the board Undo cannot put it on again', () => {
    const { state, itemId } = withGift()
    const played = unwrap(play(state, itemId, [C]))
    const undone = voted(played, 'req-1')
    expect(inHand(undone, itemId)).toBe(true)
    expect(coinsIn(undone, C)).toBe(0)
    for (const playerId of [A, C]) expect(undoLastBoardChange(undone, playerId).ok).toBe(false)
    expect(coinsIn(undone, C)).toBe(0)
    expect(sheet(undone, C)).toBe(sheet(state, C))
  })

  it('needs another player of the game, and is refused otherwise', () => {
    const { state, itemId } = withGift()
    expect(play(state, itemId, []).ok).toBe(false)
    expect(play(state, itemId, [A]).ok).toBe(false)
    expect(play(state, itemId, ['nobody']).ok).toBe(false)
    expect(play(state, itemId, [C, D]).ok).toBe(false)
  })
})

describe('cancelling an action that was paid with A Gift from Afar', () => {
  const run = (state: GameState, baseline: GameState | undefined, playerId: string, requestId: string, cmd: CancellationCommand) =>
    applyCancellation(state, { playerId, requestId, command: cmd }, baseline)

  /** A, with Horseback Riding (trade for A and for the player named), pays its Silk with A Gift from Afar given to `to`. */
  function horseback(to = D, extra: readonly (readonly [string, string])[] = []) {
    const gift = withCardInHand(withTech(firstCivGame(), 'Horseback Riding'), GIFT)
    let working = gift.state
    const ids: Record<string, string> = {}
    for (const [name, owner] of [['Bread and Circuses', D], ['Jousting Tourney', B], ['Mark Twain', B], ['Primetime TV', B], ...extra] as const) {
      const given = withCardInHand(working, name, owner)
      working = given.state
      ids[`${name}:${owner}`] = given.itemId
    }
    const baseline = unwrap(markPhasesDone(working, { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const current = unwrap(performAssistedAction(baseline, {
      playerId: A, action: 'horsebackRiding', requestId: 'target', at: AT,
      payload: { targetId: B, payments: [choice(gift.itemId, to, 'Silk')] } as never,
    }))
    const logId = current.assistedActions[0]?.logId ?? ''
    return { baseline, current, logId, giftId: gift.itemId, ids }
  }

  const expectRewound = (done: GameState, s: ReturnType<typeof horseback>, to = D) => {
    // The effect is gone, the card stays discarded, the coin is returned, and the ability counts as used
    expect([trade(done, A), trade(done, B)]).toEqual([trade(s.baseline, A), trade(s.baseline, B)])
    expect(done.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
    expect(discarded(done, s.giftId)).toBe(true)
    expect(inHand(done, s.giftId)).toBe(false)
    expect(coinsIn(done, to)).toBe(0)
    expect(sheet(done, to)).toBe(sheet(s.baseline, to))
    expect(player(done, A).playerTurns.some((turn) => turn.usedActions.includes('card:Horseback Riding'))).toBe(true)
  }

  it('the setup really paid with the Gift and gave the coin', () => {
    const s = horseback()
    expect(coinsIn(s.current, D)).toBe(1)
    expect(sheet(s.current, D)).toBe(sheet(s.baseline, D) + 1)
    expect(trade(s.current, A)).toBeGreaterThan(trade(s.baseline, A))
    expect(trade(s.current, B)).toBeGreaterThan(trade(s.baseline, B))
  })

  it('keeps the coin on the Sheet of a recipient who is also the target of the ability, and the vote takes it off once', () => {
    const s = horseback(B)
    // The ability wrote the target's trade; the coin the payment gave must not be lost with the copy it planned from
    expect(coinsIn(s.current, B)).toBe(1)
    expect(sheet(s.current, B)).toBe(sheet(s.baseline, B) + 1)
    const undone = voted(s.current, 'target')
    expect(coinsIn(undone, B)).toBe(0)
    expect(sheet(undone, B)).toBe(sheet(s.baseline, B))
    expect(trade(undone, B)).toBe(trade(s.baseline, B))
  })

  it('Bread and Circuses of the recipient cancels the ability: trade taken back, card discarded, coin returned', () => {
    const s = horseback()
    const bread = s.ids['Bread and Circuses:' + D] ?? ''
    const view = cancellationView(s.current, D).responseCards.find((card) => card.itemId === bread)
    expect(view?.targets.map((target) => target.logId)).toEqual([s.logId])
    const done = unwrap(run(s.current, s.baseline, D, 'bc', { logId: s.logId, itemId: bread }))
    expectRewound(done, s)
    expect(discarded(done, bread)).toBe(true)
    expect(done.log.at(-1)?.publicLog).toContain('The coin Chul got was returned.')
    // The cancel card is named with its item number, as a played card is
    const number = player(s.current, D).items.find((item) => item.id === bread)?.itemNumber
    expect(number).toBeDefined()
    expect(done.log.at(-1)?.publicLog).toContain(`with Bread and Circuses item number #${number}`)
  })

  it.each([
    ['Jousting Tourney', 'Jousting Tourney:' + B],
    ['Primetime TV', 'Primetime TV:' + B],
    ['Mark Twain', 'Mark Twain:' + B],
  ])('%s cancels it too: the effect is undone, the card stays discarded and the coin is returned, not given again', (_name, key) => {
    const s = horseback()
    const done = unwrap(run(s.current, s.baseline, B, 'other', { logId: s.logId, itemId: s.ids[key] ?? '' }))
    expectRewound(done, s)
    expect(done.log.at(-1)?.publicLog).toContain('The coin Chul got was returned.')
  })

  it('Bread and Circuses of another player is refused, as it is for a Generous Gift or a Princely Gift', () => {
    // A Bread and Circuses of Itchi is not the recipient's
    const other = horseback(D, [['Bread and Circuses', C]])
    const view = cancellationView(other.current, C).responseCards.find((card) => card.itemId === (other.ids['Bread and Circuses:' + C] ?? ''))
    expect(view?.targets).toEqual([])
    expect(refusal(run(other.current, other.baseline, C, 'y', { logId: other.logId, itemId: other.ids['Bread and Circuses:' + C] ?? '' })))
      .toContain('The printed card text does not permit this target.')
    // A Generous Gift pays: nobody's Bread and Circuses reaches it, the coin of the Gift is what is aimed at a player
    const generous = withCardInHand(withTech(firstCivGame(), 'Horseback Riding'), 'A Generous Gift')
    const bread = withCardInHand(generous.state, 'Bread and Circuses', D)
    const baseline = unwrap(markPhasesDone(bread.state, { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const current = unwrap(performAssistedAction(baseline, { playerId: A, action: 'horsebackRiding', requestId: 'target', payload: { targetId: D } }))
    expect(refusal(run(current, baseline, D, 'z', { logId: current.assistedActions[0]?.logId ?? '', itemId: bread.itemId })))
      .toContain('The printed card text does not permit this target.')
  })

  it('Jousting Tourney also reaches an ability paid with a Generous Gift, and is refused for one paid with a token', () => {
    const generous = withCardInHand(withTech(firstCivGame(), 'Horseback Riding'), 'A Generous Gift')
    const joust = withCardInHand(generous.state, 'Jousting Tourney', B)
    const baseline = unwrap(markPhasesDone(joust.state, { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const current = unwrap(performAssistedAction(baseline, { playerId: A, action: 'horsebackRiding', requestId: 'target', payload: { targetId: D } }))
    const logId = current.assistedActions[0]?.logId ?? ''
    const done = unwrap(run(current, baseline, B, 'j', { logId, itemId: joust.itemId }))
    expect(discarded(done, generous.itemId)).toBe(true)
    expect(done.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
    // A token pays: the ability is a resource ability that is not a card
    const silk = withHutInHand(withCardInHand(withTech(firstCivGame(), 'Horseback Riding'), 'Jousting Tourney', B).state, 'Silk')
    const base2 = unwrap(markPhasesDone(silk.state, { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const cur2 = unwrap(performAssistedAction(base2, { playerId: A, action: 'horsebackRiding', requestId: 'target', payload: { targetId: D } }))
    const jousting = player(base2, B).items.find((item) => 'name' in item && item.name === 'Jousting Tourney')?.id ?? ''
    expect(refusal(run(cur2, base2, B, 'j2', { logId: cur2.assistedActions[0]?.logId ?? '', itemId: jousting })))
      .toContain('The printed card text does not permit this target.')
  })

  it('Bread and Circuses counters a Primetime TV that was aimed at the holder’s own ability, even one paid with a hut (human 2026-12-11)', () => {
    const withBread = withCardInHand(withTech(firstCivGame(), 'Horseback Riding'), 'Bread and Circuses', A)
    const withTv = withCardInHand(withBread.state, 'Primetime TV', B)
    const withBreadC = withCardInHand(withTv.state, 'Bread and Circuses', C)
    const silk = withHutInHand(withBreadC.state, 'Silk')
    const baseline = unwrap(markPhasesDone(silk.state, { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const current = unwrap(performAssistedAction(baseline, { playerId: A, action: 'horsebackRiding', requestId: 'target', payload: { targetId: D } }))
    const logId = current.assistedActions[0]?.logId ?? ''
    const done = unwrap(run(current, baseline, B, 'tv', { logId, itemId: withTv.itemId }))
    expect(done.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
    // Another player's Bread and Circuses is still refused: the cancel was not aimed at them
    expect(refusal(run(done, current, C, 'counter-c', { logId: 'cancellation:tv', itemId: withBreadC.itemId })))
      .toContain('The printed card text does not permit this target.')
    const back = unwrap(run(done, current, A, 'counter', { logId: 'cancellation:tv', itemId: withBread.itemId }))
    expect(back.assistedActions.map((r) => r.status)).toEqual(['applied'])
  })

  it('two Gifts to two players: a cancel by one recipient returns both coins and keeps both cards discarded', () => {
    const base = withTech(firstCivGame(), 'Pottery')
    const one = withCardInHand(base, GIFT)
    const two = withCardInHand(one.state, GIFT)
    const bread = withCardInHand(two.state, 'Bread and Circuses', D)
    const baseline = unwrap(markPhasesDone(bread.state, { playerId: A, turnNumber: 1, upToPhase: 'TRADE' }))
    const current = unwrap(performAssistedAction(baseline, {
      playerId: A, action: 'pottery', requestId: 'target', at: AT,
      payload: { resources: ['Iron', 'Wheat'], payments: [choice(one.itemId, C, 'Iron'), choice(two.itemId, D, 'Wheat')] } as never,
    }))
    expect([coinsIn(current, C), coinsIn(current, D)]).toEqual([1, 1])
    // Only Chul's Bread and Circuses reaches it, as only Chul's coin is aimed at him
    const done = unwrap(run(current, baseline, D, 'bc', { logId: current.assistedActions[0]?.logId ?? '', itemId: bread.itemId }))
    expect([coinsIn(done, C), coinsIn(done, D)]).toEqual([0, 0])
    expect([sheet(done, C), sheet(done, D)]).toEqual([sheet(baseline, C), sheet(baseline, D)])
    expect(discarded(done, one.itemId) && discarded(done, two.itemId)).toBe(true)
    expect(done.log.at(-1)?.publicLog).toContain('The coins Itchi and Chul got were returned.')
  })

  describe('a Gift from Afar played from the card list', () => {
    /** A plays the Gift as Iron for Itchi (a coin for C); C and D hold Bread and Circuses, B holds Jousting Tourney. */
    function played() {
      const gift = withCardInHand(sotTurn({ techs: ['Ecology'] }), GIFT)
      let working = gift.state
      const ids: Record<string, string> = {}
      for (const [name, owner] of [['Bread and Circuses', C], ['Bread and Circuses', D], ['Jousting Tourney', B]] as const) {
        const given = withCardInHand(working, name, owner)
        working = given.state
        ids[`${name}:${owner}`] = given.itemId
      }
      const current = unwrap(performAssistedAction(working, {
        playerId: A, action: 'playCard', requestId: 'target', at: AT, payload: { itemId: gift.itemId, targets: [C], resource: 'Iron' },
      }))
      return { baseline: working, current, logId: current.assistedActions[0]?.logId ?? '', giftId: gift.itemId, ids }
    }

    it('Bread and Circuses of the recipient cancels it: the card stays discarded and the coin is returned', () => {
      const s = played()
      expect(coinsIn(s.current, C)).toBe(1)
      const bread = s.ids['Bread and Circuses:' + C] ?? ''
      expect(cancellationView(s.current, C).responseCards.find((card) => card.itemId === bread)?.targets.map((target) => target.logId)).toEqual([s.logId])
      const done = unwrap(run(s.current, s.baseline, C, 'bc', { logId: s.logId, itemId: bread }))
      expect(done.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
      expect(discarded(done, s.giftId)).toBe(true)
      expect(coinsIn(done, C)).toBe(0)
      expect(sheet(done, C)).toBe(sheet(s.baseline, C))
      expect(done.log.at(-1)?.publicLog).toContain('The coin Itchi got was returned.')
    })

    it('Bread and Circuses of another player is refused', () => {
      const s = played()
      const bread = s.ids['Bread and Circuses:' + D] ?? ''
      expect(cancellationView(s.current, D).responseCards.find((card) => card.itemId === bread)?.targets).toEqual([])
      expect(refusal(run(s.current, s.baseline, D, 'bc', { logId: s.logId, itemId: bread }))).toContain('The printed card text does not permit this target.')
    })

    it('Jousting Tourney cancels it: the card stays discarded, the coin is returned and the line says so', () => {
      const s = played()
      const done = unwrap(run(s.current, s.baseline, B, 'jt', { logId: s.logId, itemId: s.ids['Jousting Tourney:' + B] ?? '' }))
      expect(done.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
      expect(discarded(done, s.giftId)).toBe(true)
      expect(inHand(done, s.giftId)).toBe(false)
      expect(coinsIn(done, C)).toBe(0)
      expect(sheet(done, C)).toBe(sheet(s.baseline, C))
      expect(done.log.at(-1)?.publicLog).toContain('The coin Itchi got was returned.')
    })
  })

  it('Civil Service cancels an ability paid with a Gift: the effect is undone, the card stays discarded and the coin is returned', () => {
    const gift = withCardInHand(withTech(firstCivGame(), 'Horseback Riding'), GIFT)
    const spy = withHutInHand(withTech(gift.state, 'Civil Service', B), 'Spy', B)
    const baseline = unwrap(markPhasesDone(spy.state, { playerId: A, turnNumber: 1, upToPhase: 'SOT' }))
    const current = unwrap(performAssistedAction(baseline, {
      playerId: A, action: 'horsebackRiding', requestId: 'target', at: AT,
      payload: { targetId: B, payments: [choice(gift.itemId, D, 'Silk')] } as never,
    }))
    expect(coinsIn(current, D)).toBe(1)
    const logId = current.assistedActions[0]?.logId ?? ''
    const done = unwrap(run(current, baseline, B, 'cs', { logId, tech: 'Civil Service', payment: { resource: 'Spy', kind: 'hut', id: spy.hutId } }))
    expect(done.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
    expect([trade(done, A), trade(done, B)]).toEqual([trade(baseline, A), trade(baseline, B)])
    expect(discarded(done, gift.itemId)).toBe(true)
    expect(coinsIn(done, D)).toBe(0)
    expect(sheet(done, D)).toBe(sheet(baseline, D))
    expect(player(done, B).playerTurns.some((turn) => turn.usedActions.includes('card:Civil Service'))).toBe(true)
    expect(done.log.at(-1)?.publicLog).toContain('The coin Chul got was returned.')
  })

  describe('a tech cancellation paid with A Gift from Afar as the Spy', () => {
    const placed = () => {
      let state = firstCivGame()
      state = { ...state, players: state.players.map((p) => ({ ...p, color: p.playerId === A ? 'Red' : p.playerId === B ? 'Blue' : 'Green' })) }
      const slot = state.board.slots[0]
      if (slot === undefined) throw new Error('no slot')
      const [x, y] = slotOrigin(state.board, slot)
      state = unwrap(placePiece(state, { playerId: A, assetId: 'tiles/america', x, y }))
      state = unwrap(placePiece(state, { playerId: A, assetId: 'cities/redcapital2', x: SQUARE_SIZE + 4, y: mapTop(state.board) + SQUARE_SIZE + 4 }))
      const cityId = state.board.pieces.at(-1)?.id ?? ''
      return { state: unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'TRADE' })), cityId }
    }
    /** B holds Writing and the Gift (as Spy); A devotes a city; B cancels with Writing, giving the coin to Itchi, who holds Bread and Circuses. */
    function writingScene() {
      const base = placed()
      const gift = withCardInHand(withTech(base.state, 'Writing', B), GIFT, B)
      const bread = withCardInHand(gift.state, 'Bread and Circuses', C)
      const joust = withCardInHand(bread.state, 'Jousting Tourney', A)
      const before = unwrap(performAssistedAction(joust.state, { playerId: A, action: 'devoteToTheArts', requestId: 'target', payload: { cityPieceId: base.cityId } }))
      const logId = before.assistedActions[0]?.logId ?? ''
      const done = unwrap(run(before, joust.state, B, 'cancel', { logId, tech: 'Writing', payment: { resource: 'Spy', kind: 'card', id: gift.itemId, giftTo: C } }))
      return { joust: joust.state, before, done, giftId: gift.itemId, breadId: bread.itemId, joustId: joust.itemId }
    }

    it('gives the coin, and a refusal names the recipient it lacks', () => {
      const base = placed()
      const gift = withCardInHand(withTech(base.state, 'Writing', B), GIFT, B)
      const current = unwrap(performAssistedAction(gift.state, { playerId: A, action: 'devoteToTheArts', requestId: 'target', payload: { cityPieceId: base.cityId } }))
      const logId = current.assistedActions[0]?.logId ?? ''
      expect(refusal(run(current, gift.state, B, 'w', { logId, tech: 'Writing', payment: { resource: 'Spy', kind: 'card', id: gift.itemId } })))
        .toContain(`Choose who receives the coin token of ${GIFT}`)
      const s = writingScene()
      expect(coinsIn(s.done, C)).toBe(1)
      expect(sheet(s.done, C)).toBe(sheet(s.before, C) + 1)
      expect(s.done.log.at(-1)?.publicLog).toContain('played A Gift from Afar')
      expect(s.done.log.at(-1)?.publicLog).toContain('giving Itchi a coin token')
    })

    it('Bread and Circuses of the recipient counters it: the cancel is undone, the card discarded, the coin returned', () => {
      const s = writingScene()
      const view = cancellationView(s.done, C).responseCards.find((card) => card.itemId === s.breadId)
      expect(view?.targets.map((target) => target.logId)).toEqual(['cancellation:cancel'])
      const back = unwrap(run(s.done, s.before, C, 'counter', { logId: 'cancellation:cancel', itemId: s.breadId }))
      expect(back.assistedActions.map((r) => r.status)).toEqual(['applied'])
      expect(discarded(back, s.giftId)).toBe(true)
      expect(coinsIn(back, C)).toBe(0)
      expect(sheet(back, C)).toBe(sheet(s.before, C))
      expect(player(back, B).playerTurns.some((turn) => turn.usedActions.includes('card:Writing'))).toBe(true)
      expect(back.log.at(-1)?.publicLog).toContain('The coin Itchi got was returned.')
    })

    it('Primetime TV on that Jousting Tourney makes it as if it never happened: the cancel stands and the coin is with the recipient once', () => {
      const base = placed()
      const gift = withCardInHand(withTech(base.state, 'Writing', B), GIFT, B)
      const joust = withCardInHand(gift.state, 'Jousting Tourney', A)
      const tv = withCardInHand(joust.state, 'Primetime TV', D)
      const before = unwrap(performAssistedAction(tv.state, { playerId: A, action: 'devoteToTheArts', requestId: 'target', payload: { cityPieceId: base.cityId } }))
      const logId = before.assistedActions[0]?.logId ?? ''
      const cancelled = unwrap(run(before, tv.state, B, 'cancel', { logId, tech: 'Writing', payment: { resource: 'Spy', kind: 'card', id: gift.itemId, giftTo: C } }))
      expect([coinsIn(cancelled, C), sheet(cancelled, C)]).toEqual([1, sheet(before, C) + 1])
      // Jousting Tourney stops the cancel: the action stands, the Gift card stays discarded, the coin goes back
      const countered = unwrap(run(cancelled, before, A, 'counter', { logId: 'cancellation:cancel', itemId: joust.itemId }))
      expect(countered.assistedActions.map((r) => r.status)).toEqual(['applied'])
      expect([coinsIn(countered, C), sheet(countered, C)]).toEqual([0, sheet(before, C)])
      expect(discarded(countered, gift.itemId)).toBe(true)
      // Primetime TV stops the Jousting Tourney: the cancel is back, with its coin once and the Gift still discarded
      const restored = unwrap(run(countered, cancelled, D, 'tv', { logId: 'cancellation:counter', itemId: tv.itemId }))
      expect(restored.assistedActions.map((r) => r.status)).toEqual(['cancelled'])
      expect([coinsIn(restored, C), sheet(restored, C)]).toEqual([1, sheet(before, C) + 1])
      expect(discarded(restored, gift.itemId)).toBe(true)
      expect(inHand(restored, gift.itemId, B)).toBe(false)
    })

    it('Jousting Tourney counters it as well, with the same outcome', () => {
      const s = writingScene()
      const back = unwrap(run(s.done, s.before, A, 'counter', { logId: 'cancellation:cancel', itemId: s.joustId }))
      expect(back.assistedActions.map((r) => r.status)).toEqual(['applied'])
      expect(discarded(back, s.giftId)).toBe(true)
      expect(coinsIn(back, C)).toBe(0)
    })

    it('Bread and Circuses of another player cannot counter it', () => {
      const base = placed()
      const gift = withCardInHand(withTech(base.state, 'Writing', B), GIFT, B)
      const bread = withCardInHand(gift.state, 'Bread and Circuses', D)
      const before = unwrap(performAssistedAction(bread.state, { playerId: A, action: 'devoteToTheArts', requestId: 'target', payload: { cityPieceId: base.cityId } }))
      const done = unwrap(run(before, bread.state, B, 'cancel', {
        logId: before.assistedActions[0]?.logId ?? '', tech: 'Writing', payment: { resource: 'Spy', kind: 'card', id: gift.itemId, giftTo: C },
      }))
      expect(refusal(run(done, before, D, 'counter', { logId: 'cancellation:cancel', itemId: bread.itemId })))
        .toContain('The printed card text does not permit this target.')
    })

    it('lists its Gift spies and the players who may receive the coin in the view of the one who cancels', () => {
      const base = placed()
      const gift = withCardInHand(withTech(base.state, 'Writing', B), GIFT, B)
      const entry = cancellationView(gift.state, B).techCancels.find((tech) => tech.tech === 'Writing')
      expect(entry?.giftSpies).toEqual([gift.itemId])
      expect(entry?.giftRecipients.map((recipient) => recipient.playerId)).toEqual([A, C, D])
      expect(cancellationView(gift.state, A).techCancels).toEqual([])
    })
  })
})
