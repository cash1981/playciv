/** A Great Person revealed later in the phase counts for the whole of it (human, 2027-01-02, `late-reveal.ts`). */

import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { revealItem } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { cityActionsOf } from '../src/city-actions.js'
import { unwrap } from '../src/result.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2027-01-02T10:00:00.000Z'
const PLAYERS = [CASH1981, KARANDRAS1, ITCHI, CHUL]

function put(state: GameState, playerId: string, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId,
    assetId,
    x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
    y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
  }))
}

/** City Management open for everyone; Blue has a capital to devote. */
function scene(): GameState {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  const base = firstCivGame()
  let state: GameState = { ...base, players: base.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  const [x, y] = slotOrigin(state.board, state.board.slots[0]!)
  state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/america', x, y }))
  state = put(state, KARANDRAS1, 'cities/bluecapital2', 1, 1)
  return PLAYERS.reduce((next, playerId) => unwrap(markPhasesDone(next, { playerId, turnNumber: 1, upToPhase: 'TRADE' })), state)
}

const me = (state: GameState, playerId = CASH1981): Playerhand => findPlayer(state, playerId)!

const devote = (state: GameState, playerId = KARANDRAS1): GameState => {
  const city = cityActionsOf(state, me(state, playerId))[0]!
  return unwrap(performAssistedAction(state, {
    playerId, action: 'devoteToTheArts', requestId: 'devote-1', at: AT, payload: { cityPieceId: city.cityPieceId, culture: 2 },
  }))
}

/** Akira Kurosawa hidden in cash1981's hand, after Blue has devoted a city. */
function devotedWithHiddenKurosawa(): { readonly state: GameState; readonly itemId: string; readonly itemNumber: number } {
  const card = withCardInHand(devote(scene()), 'Akira Kurosawa')
  const item = me(card.state).items.find((each) => each.id === card.itemId)!
  return { state: card.state, itemId: card.itemId, itemNumber: item.itemNumber }
}

const reveal = (state: GameState, itemNumber: number): GameState =>
  unwrap(revealItem(state, { playerId: CASH1981, sheetName: 'GREAT_PERSON', itemNumber }))

function undoByVote(state: GameState, requestId: string, by: string): GameState {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)!
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: by }))
  for (const playerId of PLAYERS.filter((each) => each !== by)) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return next
}

describe('Akira Kurosawa revealed after a devotion of the same City Management', () => {
  it('pays for it, also when the turn of the one who reveals him is over', () => {
    const { state, itemNumber } = devotedWithHiddenKurosawa()
    const done = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'CM' }))
    for (const before of [state, done]) {
      const after = reveal(before, itemNumber)
      expect(me(after).stats.culture).toBe(me(before).stats.culture + 1)
      expect(after.log.at(-1)?.publicLog).toContain('Akira Kurosawa gives cash1981 1')
    }
  })

  it('pays when he is played as a card too, and the play takes it back', () => {
    const { state, itemId } = devotedWithHiddenKurosawa()
    const played = unwrap(performAssistedAction(state, {
      playerId: CASH1981, action: 'playCard', requestId: 'play-k', at: AT, payload: { itemId, targets: [] },
    }))
    expect(me(played).stats.culture).toBe(me(state).stats.culture + 1)
    const undone = undoByVote(played, 'play-k', CASH1981)
    expect(me(undone).stats.culture).toBe(me(state).stats.culture)
    // The devotion no longer remembers the payment: its own undo takes nothing from cash1981 again
    expect(me(undoByVote(undone, 'devote-1', KARANDRAS1)).stats.culture).toBe(me(state).stats.culture)
  })

  it('has it taken back with the devotion', () => {
    const { state, itemNumber } = devotedWithHiddenKurosawa()
    const after = reveal(state, itemNumber)
    expect(me(undoByVote(after, 'devote-1', KARANDRAS1)).stats.culture).toBe(me(state).stats.culture)
  })

  it('has it taken back when the reveal itself is undone', () => {
    const { state, itemNumber } = devotedWithHiddenKurosawa()
    const after = reveal(state, itemNumber)
    const entry = after.log.find((each) => each.logType === 'REVEAL' && each.playerId === CASH1981 && each.item?.kind === 'greatperson')!
    let next = unwrap(initiateUndo(after, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of PLAYERS.filter((each) => each !== CASH1981)) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(me(next).stats.culture).toBe(me(state).stats.culture)
  })

  it('pays nothing for a devotion once City Management is over', () => {
    const { state, itemNumber } = devotedWithHiddenKurosawa()
    const moved = PLAYERS.reduce((next, playerId) => unwrap(markPhasesDone(next, { playerId, turnNumber: 1, upToPhase: 'CM' })), state)
    expect(me(reveal(moved, itemNumber)).stats.culture).toBe(me(moved).stats.culture)
  })

  it('pays nothing for his own devotion', () => {
    const card = withCardInHand(devote(scene()), 'Akira Kurosawa', KARANDRAS1)
    const item = me(card.state, KARANDRAS1).items.find((each) => each.id === card.itemId)!
    const after = unwrap(revealItem(card.state, { playerId: KARANDRAS1, sheetName: 'GREAT_PERSON', itemNumber: item.itemNumber }))
    expect(me(after, KARANDRAS1).stats.culture).toBe(me(card.state, KARANDRAS1).stats.culture)
  })
})
