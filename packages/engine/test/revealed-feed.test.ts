/**
 * Tests for `revealedFeed` — the chronological feed behind the Revealed and
 * Discarded Items panel (issue #51).
 *
 * The feed shows only public information: discarded items and non-hidden hand
 * items. A hidden hand item and a hidden tech must never appear. An item that is
 * revealed and later discarded is one row carrying both facts.
 */

import { describe, expect, it } from 'vitest'

import { discardBarbarians, draw, drawBarbarians, reshuffleItems } from '../src/actions/draw.js'
import { revealedFeed } from '../src/actions/game.js'
import { deckWith } from '../src/item-number.js'
import { performAssistedAction } from '../src/assisted.js'
import { spendResource } from '../src/assisted-resources.js'
import { chooseTech, discardItem, revealItem, revealTech } from '../src/actions/player.js'
import { itemName } from '../src/item.js'
import { unwrap } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { findPlayer } from '../src/state.js'

import { chivalryTurn, withCardInHand, withHutInHand, withSheetCoins } from './assisted-fixture.js'
import { advanceTurn, AT } from './culture-advance-fixture.js'
import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

function handItem(state: GameState, sheetName: string) {
  const item = findPlayer(state, CASH1981)?.items.find((it) => it.sheetName === sheetName)
  if (item === undefined) throw new Error(`no ${sheetName} in hand`)
  return item
}

describe('revealedFeed', () => {
  it('is empty in a freshly started game', () => {
    expect(revealedFeed(firstCivGame())).toHaveLength(0)
  })

  it('shows a revealed-but-kept item with the revealing player', () => {
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    const hut = handItem(state, 'HUTS')
    state = unwrap(
      revealItem(state, { playerId: CASH1981, sheetName: 'HUTS', itemNumber: hut.itemNumber }),
    )

    const feed = revealedFeed(state)
    expect(feed).toHaveLength(1)
    expect(feed[0]?.item.id).toBe(hut.id)
    expect(feed[0]?.revealed).toBe(true)
    expect(feed[0]?.discarded).toBe(false)
    expect(feed[0]?.username).toBe('cash1981')
  })

  it('does not show a hidden hand item', () => {
    let state = firstCivGame()
    // Drawn but never revealed: it stays hidden in the hand.
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    expect(revealedFeed(state)).toHaveLength(0)
  })

  it('shows a revealed-then-discarded item once, carrying both facts', () => {
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'CULTURE_1' }))
    const card = handItem(state, 'CULTURE_1')
    state = unwrap(
      revealItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
      }),
    )
    state = unwrap(
      discardItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
        name: itemName(card),
      }),
    )

    const feed = revealedFeed(state)
    const rows = feed.filter((entry) => entry.item.itemNumber === card.itemNumber)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.revealed).toBe(true)
    expect(rows[0]?.discarded).toBe(true)
    expect(rows[0]?.username).toBe('cash1981')
  })

  it('shows a discarded item even when it was never revealed', () => {
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'CULTURE_1' }))
    const card = handItem(state, 'CULTURE_1')
    state = unwrap(
      discardItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
        name: itemName(card),
      }),
    )

    const feed = revealedFeed(state)
    expect(feed).toHaveLength(1)
    expect(feed[0]?.revealed).toBe(false)
    expect(feed[0]?.discarded).toBe(true)
  })

  it('never lets a technology into the feed, even one with a REVEAL log entry', () => {
    let state = firstCivGame()
    // Techs live in techsChosen, never in the hand or discard pile. Reveal one so
    // a REVEAL log entry carries it: the feed's log walk must still refuse to add
    // it, because the walk only ever enriches a row already in the public set.
    state = unwrap(chooseTech(state, { playerId: CASH1981, techName: 'Navy' }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Navy' }))
    expect(state.log.some((entry) => entry.logType === 'REVEAL' && entry.item?.kind === 'tech')).toBe(
      true,
    )
    expect(revealedFeed(state).some((entry) => entry.item.kind === 'tech')).toBe(false)
  })

  it('keeps a historical discard after a reshuffle or hidden redraw', () => {
    // The discard was public. Keeping it in the feed is history, not a claim
    // about where the card is now, so a later reshuffle and hidden draw must not
    // erase it. Revealed cards that leave the public set without a discard still
    // vanish, which the next test covers.
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'CULTURE_1' }))
    const card = handItem(state, 'CULTURE_1')
    state = unwrap(
      revealItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
      }),
    )
    state = unwrap(
      discardItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
        name: itemName(card),
      }),
    )
    const before = revealedFeed(state).find((entry) => entry.item.itemNumber === card.itemNumber)
    expect(before?.discarded).toBe(true)

    const reshuffled: GameState = {
      ...state,
      discardedItems: state.discardedItems.filter((item) => item.itemNumber !== card.itemNumber),
    }
    const after = revealedFeed(reshuffled).find((entry) => entry.item.itemNumber === card.itemNumber)
    expect(after?.discarded).toBe(true)
    expect(after?.revealed).toBe(true)
  })

  it('does not resurrect a revealed card that left the public set without a discard', () => {
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'CULTURE_1' }))
    const card = handItem(state, 'CULTURE_1')
    state = unwrap(
      revealItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
      }),
    )
    expect(revealedFeed(state).some((entry) => entry.item.itemNumber === card.itemNumber)).toBe(true)

    const hiddenAgain: GameState = {
      ...state,
      players: state.players.map((player) =>
        player.playerId === CASH1981
          ? {
              ...player,
              items: player.items.map((item) =>
                item.itemNumber === card.itemNumber ? { ...item, hidden: true } : item,
              ),
            }
          : player,
      ),
    }
    expect(
      revealedFeed(hiddenAgain).some((entry) => entry.item.itemNumber === card.itemNumber),
    ).toBe(false)
  })

  it('keeps an assisted card-play discard after a Great Person reshuffle', () => {
    const { state, itemId } = withCardInHand(chivalryTurn(), 'St. Francis of Assisi')
    const played = unwrap(
      performAssistedAction(state, {
        playerId: CASH1981,
        action: 'playCard',
        requestId: 'req-francis',
        at: '2026-10-27T20:11:21.179Z',
        payload: { itemId, targets: [] },
      }),
    )
    const card = played.discardedItems.find((item) => itemName(item) === 'St. Francis of Assisi')
    if (card === undefined) throw new Error('Francis was not discarded')
    const found = revealedFeed(played).find((entry) => entry.item.itemNumber === card.itemNumber)
    expect(found?.discarded).toBe(true)

    const reshuffled = unwrap(reshuffleItems(played, 'GREAT_PERSON'))
    expect(reshuffled.discardedItems.some((item) => item.itemNumber === card.itemNumber)).toBe(false)
    const after = revealedFeed(reshuffled).find((entry) => entry.item.itemNumber === card.itemNumber)
    expect(after?.discarded).toBe(true)
    expect(after === undefined ? undefined : itemName(after.item)).toBe('St. Francis of Assisi')
  })

  it('dates a played card that is already in the discard pile, so it sorts newest first', () => {
    // The card is discarded into the pile, which seeds a row without a
    // timestamp. Its play line is when it entered the feed, so the feed must use
    // that time; otherwise the card sits at the bottom of the history and the
    // first page of the panel never shows it (issue #297).
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    const hut = handItem(state, 'HUTS')
    state = unwrap(
      revealItem(state, { playerId: CASH1981, sheetName: 'HUTS', itemNumber: hut.itemNumber }),
    )
    state = {
      ...state,
      log: state.log.map((entry) =>
        entry.logType === 'REVEAL' && entry.item?.itemNumber === hut.itemNumber
          ? { ...entry, createdAt: '2026-01-01T00:00:00.000Z' }
          : entry,
      ),
    }
    const { state: withCard, itemId } = withCardInHand(withSheetCoins(state), 'Counterfeiters')
    const played = unwrap(
      performAssistedAction(withCard, {
        playerId: CASH1981,
        action: 'playCard',
        requestId: 'req-card',
        at: AT,
        payload: { itemId, targets: [KARANDRAS1] },
      }),
    )

    const feed = revealedFeed(played)
    const row = feed.find((entry) => entry.item.id === itemId)
    expect(row?.discarded).toBe(true)
    expect(row?.createdAt).toBe(AT)
    expect(feed[0]?.item.id).toBe(itemId)
  })

  it('keeps a culture card discarded by a reward choice after a culture reshuffle', () => {
    const state = advanceTurn({ techs: ['Mysticism'] })
    const advanced = unwrap(
      performAssistedAction(state, {
        playerId: CASH1981,
        action: 'cultureAdvance',
        requestId: 'adv-culture',
        at: AT,
      }),
    )
    const pending = findPlayer(advanced, CASH1981)?.pendingRewards[0]
    if (pending === undefined) throw new Error('no card choice')
    const [keptId, discardedId] = pending.candidateIds
    if (keptId === undefined || discardedId === undefined) throw new Error('not enough candidates')
    const chosen = unwrap(
      performAssistedAction(advanced, {
        playerId: CASH1981,
        action: 'chooseReward',
        requestId: 'choose-culture',
        at: AT,
        payload: { rewardId: pending.id, itemId: keptId },
      }),
    )
    const discarded = chosen.discardedItems.find((item) => item.id === discardedId)
    if (discarded === undefined) throw new Error('the other card was not discarded')
    expect(
      revealedFeed(chosen).some(
        (entry) => entry.item.itemNumber === discarded.itemNumber && entry.discarded,
      ),
    ).toBe(true)

    const reshuffled = unwrap(reshuffleItems(chosen, 'CULTURE_1'))
    expect(reshuffled.discardedItems.some((item) => item.id === discardedId)).toBe(false)
    const stillDiscarded = revealedFeed(reshuffled).find(
      (entry) => entry.item.itemNumber === discarded.itemNumber && entry.discarded,
    )
    expect(stillDiscarded).toBeDefined()

    // Draw it hidden into the other player's hand. The public history keeps the
    // card face and discarder, but not the new holder or its hidden state.
    const card = reshuffled.items.find((item) => item.id === discardedId)
    if (card === undefined) throw new Error('discarded card missing from the reshuffled deck')
    const hidden = {
      ...reshuffled,
      items: reshuffled.items.filter((item) => item.id !== discardedId),
      players: reshuffled.players.map((player) =>
        player.playerId === KARANDRAS1
          ? { ...player, items: [...player.items, { ...card, hidden: true, ownerId: KARANDRAS1 }] }
          : player,
      ),
    }
    const row = revealedFeed(hidden).find((entry) => entry.item.itemNumber === discarded.itemNumber)
    expect(row?.discarded).toBe(true)
    expect(row?.item.ownerId).not.toBe(KARANDRAS1)
    expect(JSON.stringify(row)).not.toContain(KARANDRAS1)

    // Returned to the deck again (an undone draw) it is renumbered once more; the history still shows the discard
    const returned = {
      ...hidden,
      ...deckWith(hidden, [card]),
    }
    const returnedCard = returned.items.find((item) => item.id === discardedId)
    expect(returnedCard?.itemNumber).not.toBe(card.itemNumber)
    const afterReturn = revealedFeed(returned)
    expect(afterReturn.some((entry) => entry.item.itemNumber === returnedCard?.itemNumber)).toBe(false)
    expect(afterReturn.some((entry) => entry.item.itemNumber === discarded.itemNumber && entry.discarded)).toBe(true)
  })

  it('shows a resource hut spent by an assisted ability in the discard feed', () => {
    const { state, hutId } = withHutInHand(firstCivGame(), 'Wheat')
    const spent = unwrap(spendResource(state, CASH1981, 'Wheat'))
    const row = revealedFeed(spent.state).find((entry) => entry.item.id === hutId)
    expect(row?.discarded).toBe(true)
  })

  it('orders the feed newest first by log timestamp', () => {
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    const hut = handItem(state, 'HUTS')
    state = unwrap(
      revealItem(state, { playerId: CASH1981, sheetName: 'HUTS', itemNumber: hut.itemNumber }),
    )
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'CULTURE_1' }))
    const card = handItem(state, 'CULTURE_1')
    state = unwrap(
      revealItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
      }),
    )

    // The engine leaves createdAt null (time is passed in by the server); stamp
    // the reveal entries so the hut looks older than the culture card.
    const stamped: GameState = {
      ...state,
      log: state.log.map((entry) => {
        if (entry.logType !== 'REVEAL' || entry.item === null) return entry
        if (entry.item.itemNumber === hut.itemNumber) {
          return { ...entry, createdAt: '2026-01-01T10:00:00.000Z' }
        }
        if (entry.item.itemNumber === card.itemNumber) {
          return { ...entry, createdAt: '2026-01-02T10:00:00.000Z' }
        }
        return entry
      }),
    }

    const feed = revealedFeed(stamped)
    expect(feed.map((entry) => entry.item.itemNumber)).toEqual([card.itemNumber, hut.itemNumber])
  })

  it('newest first even without a timestamp or a matching log entry, using seed order as a fallback (issue #68)', () => {
    // discardBarbarians logs one free-text line naming no item (unlike
    // discardItem, which logs a DISCARD entry per card and so already gets a
    // distinct logOrder — that would resolve on the second sort key, not the
    // one this test targets). None of the discarded barbarians get enriched
    // with a createdAt or a logOrder, so they are genuinely tied and must
    // fall through to the seed-order tiebreak.
    let state = firstCivGame()
    state = unwrap(drawBarbarians(state, CASH1981))
    const barbarians = findPlayer(state, CASH1981)!.barbarians
    expect(barbarians.length).toBeGreaterThan(1)

    state = unwrap(discardBarbarians(state, CASH1981))

    expect(state.log.some((entry) => entry.item !== null)).toBe(false)

    const feed = revealedFeed(state)
    const feedOrder = feed
      .map((entry) => entry.item.itemNumber)
      .filter((n) => barbarians.some((b) => b.itemNumber === n))
    // Seeded in barbarians[] order (index 0..n-1); newest-first must reverse it.
    expect(feedOrder).toEqual([...barbarians].reverse().map((b) => b.itemNumber))
  })

  it('labels a discarded barbarian unit "Barbarians" rather than leaving it unattributed', () => {
    // discardBarbarians deliberately clears ownerId (matching Java), and its
    // log line names no single item, so the row can never be enriched with a
    // real playerId. A generic label beats showing nothing at all, but no
    // player identity is invented: playerId stays null.
    let state = firstCivGame()
    state = unwrap(drawBarbarians(state, CASH1981))
    const barbarians = findPlayer(state, CASH1981)!.barbarians
    state = unwrap(discardBarbarians(state, CASH1981))

    const rows = revealedFeed(state).filter((entry) =>
      barbarians.some((b) => b.itemNumber === entry.item.itemNumber),
    )
    expect(rows.length).toBe(barbarians.length)
    for (const row of rows) {
      expect(row.playerId).toBeNull()
      expect(row.username).toBe('Barbarians')
      expect(row.discarded).toBe(true)
    }
  })
})
