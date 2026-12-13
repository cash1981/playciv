/**
 * Which Great Person card a blockade puts out of play (issue #418, `great-person-blockade.ts`): FAQ 2.0 p. 5 keeps a type's
 * cards working while one token of it is free, and the human's rule (a card needs a token of its own) makes each blockaded
 * token take one card out of play once the tokens left over for the cards are used up. A single card and its bonuses
 * go out when every token of its type is blockaded.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, removePiece, undoLastBoardChange } from '../src/actions/board.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { isGreatPersonBlockaded } from '../src/blockade.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { coinSourcesOf } from '../src/coins.js'
import { cultureHandSizeOf } from '../src/culture-hand.js'
import { activeGreatPerson, stackingLimitOf } from '../src/great-person-effects.js'
import { cardsOutOfPlay, reconcileGreatPersonBlockades } from '../src/great-person-blockade.js'
import { reconcileHenryFordMovement } from '../src/henry-ford.js'
import type { GreatPersonItem } from '../src/item.js'
import { unwrap } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'
import { isImmuneToAnarchy } from '../src/sot.js'

import { withCardInHand } from './assisted-fixture.js'
import { CASH1981, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const BUILDER = 'Builder or Inventor'

/** Cash is Red, Karandras Blue, Itchi Green. */
function game(): GameState {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green' }
  const state = firstCivGame()
  return { ...state, players: state.players.map((player) => ({ ...player, color: colors[player.playerId] ?? player.color })) }
}

function put(state: GameState, playerId: string, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId,
      assetId,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
    }),
  )
}

const cash = (state: GameState): Playerhand => findPlayer(state, CASH1981) as Playerhand

function withCards(state: GameState, cards: readonly [name: string, type: string, hidden?: boolean][]): GameState {
  const items = cards.map(([name, type, hidden], index): GreatPersonItem => ({
    id: `gp-${name}`,
    itemNumber: 900 + index,
    kind: 'greatperson',
    sheetName: 'GREAT_PERSON',
    name,
    type,
    description: null,
    used: false,
    hidden: hidden === true,
    ownerId: CASH1981,
  }))
  return { ...state, players: state.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: [...p.items, ...items] } : p)) }
}

/** Two Builder tokens at (3,3) and (6,6); an enemy army on the first. */
const tokens = (state: GameState): GameState => put(put(state, CASH1981, 'great people/builder', 3, 3), CASH1981, 'great people/builder', 6, 6)
const blockadeFirst = (state: GameState): GameState => put(state, KARANDRAS1, 'figures/bluearmy', 3, 3)
const blockadeSecond = (state: GameState): GameState => put(state, KARANDRAS1, 'figures/bluescout', 6, 6)

const marked = (state: GameState): string[] =>
  cash(state).items.flatMap((item) => (item.kind === 'greatperson' && item.blockaded === true ? [item.name] : []))

describe('cardsOutOfPlay', () => {
  it('follows the number of cards, tokens and blockaded tokens', () => {
    // faceup cards, tokens, blockaded tokens → cards out
    const rows: readonly [number, number, number, number][] = [
      [1, 1, 0, 0],
      [1, 1, 1, 1],
      [1, 2, 1, 0],
      [1, 2, 2, 1],
      [2, 2, 0, 0],
      [2, 2, 1, 1],
      [2, 2, 2, 2],
      [2, 3, 1, 0],
      [2, 3, 2, 1],
      [2, 3, 3, 2],
      [2, 0, 0, 0],
      [0, 2, 2, 0],
    ]
    for (const [cards, tokenCount, blockaded, out] of rows) expect([cards, tokenCount, blockaded, cardsOutOfPlay(cards, tokenCount, blockaded)]).toEqual([cards, tokenCount, blockaded, out])
  })
})

describe('one card of a type', () => {
  it('goes out with its token and comes back when the figure leaves', () => {
    const free = reconcileGreatPersonBlockades(withCards(put(game(), CASH1981, 'great people/builder', 3, 3), [['Henry Ford', BUILDER]]))
    expect(marked(free)).toEqual([])
    expect(activeGreatPerson(free, cash(free), 'Henry Ford')).toBe(true)

    const blocked = reconcileGreatPersonBlockades(blockadeFirst(free))
    expect(marked(blocked)).toEqual(['Henry Ford'])
    expect(activeGreatPerson(blocked, cash(blocked), 'Henry Ford')).toBe(false)
    expect(blocked.log.at(-1)?.publicLog).toContain('has Builder or Inventor Great Person card Henry Ford disabled by a blockade')

    const army = blocked.board.pieces.find((piece) => piece.assetId === 'figures/bluearmy')
    if (army === undefined) throw new Error('no army')
    const lifted = reconcileGreatPersonBlockades(unwrap(removePiece(blocked, { playerId: KARANDRAS1, pieceId: army.id })))
    expect(marked(lifted)).toEqual([])
    expect(lifted.log.at(-1)?.publicLog).toContain('has Builder or Inventor Great Person card Henry Ford enabled again')
  })

  it('keeps working while a second token is free, since it has a token of its own', () => {
    const state = reconcileGreatPersonBlockades(blockadeFirst(withCards(tokens(game()), [['Henry Ford', BUILDER]])))
    expect(marked(state)).toEqual([])
    expect(activeGreatPerson(state, cash(state), 'Henry Ford')).toBe(true)
  })

  it('switches off the bonuses of each type of card: stacking, coin, culture hand, Anarchy immunity and travel speed', () => {
    const cases: readonly [name: string, type: string, token: string, reading: (s: GameState) => unknown][] = [
      ['Louis Pasteur', 'Scientist', 'great people/scientist', (s) => stackingLimitOf(s, cash(s))],
      ['Adam Smith', 'Merchant or Explorer', 'great people/merchant', (s) => coinSourcesOf(s, cash(s)).adamSmith],
      ['Valmiki', 'Artist or Thinker', 'great people/artist', (s) => cultureHandSizeOf(s, cash(s))],
      ['Dr. Martin Luther King', 'Humanitarian', 'great people/humanitarian', (s) => isImmuneToAnarchy(s, cash(s))],
    ]
    for (const [name, type, token, reading] of cases) {
      const free = reconcileGreatPersonBlockades(withCards(put(game(), CASH1981, token, 3, 3), [[name, type]]))
      const blocked = reconcileGreatPersonBlockades(blockadeFirst(free))
      expect([name, reading(blocked)]).not.toEqual([name, reading(free)])
    }

    // Henry Ford: written into Movement while the card is in play, taken off while it is out, and put back
    const base = withCards(put(game(), CASH1981, 'great people/builder', 3, 3), [['Henry Ford', BUILDER, true]])
    const hidden = base
    const revealed = { ...hidden, players: hidden.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: p.items.map((i) => ({ ...i, hidden: false })) } : p)) }
    const written = reconcileHenryFordMovement(hidden, reconcileGreatPersonBlockades(revealed))
    expect(cash(written).stats.mvmt).toBe('3')
    const blocked = blockadeFirst(written)
    const cut = reconcileHenryFordMovement(written, reconcileGreatPersonBlockades(blocked))
    expect(cash(cut).stats.mvmt).toBe('2')
    expect(cash(cut).stats.henryFordInMovement).toBe('blockaded')
  })
})

describe('several cards of a type', () => {
  const two = (): GameState => withCards(tokens(game()), [['Henry Ford', BUILDER], ['Frank Lloyd Wright', BUILDER]])

  it('takes exactly one card out of play for one blockaded token, and the other keeps working', () => {
    const state = reconcileGreatPersonBlockades(blockadeFirst(two()))
    expect(marked(state)).toHaveLength(1)
    const [out] = marked(state)
    const other = ['Henry Ford', 'Frank Lloyd Wright'].find((name) => name !== out) as string
    expect(activeGreatPerson(state, cash(state), out as string)).toBe(false)
    expect(activeGreatPerson(state, cash(state), other)).toBe(true)
  })

  it('keeps the same card out between actions, so Movement does not flap', () => {
    const first = reconcileGreatPersonBlockades(blockadeFirst(two()))
    const again = reconcileGreatPersonBlockades(first)
    expect(again).toBe(first)
    // The random draw is the game's own seeded one: the same state gives the same pick
    expect(marked(reconcileGreatPersonBlockades(blockadeFirst(two())))).toEqual(marked(first))
    // And Henry Ford's Movement is the same after the next action as after this one
    const ford = (state: GameState) => reconcileHenryFordMovement(state, reconcileGreatPersonBlockades(state))
    expect(cash(ford(first)).stats.mvmt).toBe(cash(ford(ford(first))).stats.mvmt)
  })

  it('takes both out when both tokens are blockaded, then gives one back when a token is freed', () => {
    const both = reconcileGreatPersonBlockades(blockadeSecond(blockadeFirst(two())))
    expect(marked(both).sort()).toEqual(['Frank Lloyd Wright', 'Henry Ford'])
    const scout = both.board.pieces.find((piece) => piece.assetId === 'figures/bluescout')
    if (scout === undefined) throw new Error('no scout')
    const freed = reconcileGreatPersonBlockades(unwrap(removePiece(both, { playerId: KARANDRAS1, pieceId: scout.id })))
    expect(marked(freed)).toHaveLength(1)
    // The card that stayed out is one that was already out
    expect(marked(both)).toContain(marked(freed)[0])
  })

  it('gives the card back when the board Undo takes the enemy figure away', () => {
    const blocked = reconcileGreatPersonBlockades(blockadeFirst(two()))
    expect(marked(blocked)).toHaveLength(1)
    const undone = reconcileGreatPersonBlockades(unwrap(undoLastBoardChange(blocked, KARANDRAS1)))
    expect(marked(undone)).toEqual([])
  })

  it('counts hidden cards too: one of two cards is out whether they are faceup or hidden, and only the owner sees a hidden mark', () => {
    const state = reconcileGreatPersonBlockades(
      blockadeFirst(withCards(tokens(game()), [['Henry Ford', BUILDER], ['Secret Builder', BUILDER, true]])),
    )
    const names = cash(state).items.flatMap((item) => (item.kind === 'greatperson' && item.blockaded === true ? [item.name] : []))
    expect(names).toHaveLength(1)
    // A faceup card is named in the public log; a hidden one is not, but its type is, and the line says the pick was random
    const logText = JSON.stringify(state.log)
    expect(logText).not.toContain('Secret Builder')
    expect(logText.includes('has Builder or Inventor Great Person card Henry Ford disabled by a blockade')).toBe(names[0] === 'Henry Ford')
    expect(logText.includes('has a random hidden Builder or Inventor Great Person card disabled by a blockade')).toBe(names[0] === 'Secret Builder')
    // An opponent's view holds neither the hidden name nor a mark
    const view = JSON.stringify(toPlayerView(state, KARANDRAS1).opponents)
    expect(view).not.toContain('Secret Builder')
    expect(view).not.toContain('blockaded')
    // Both tokens blockaded: both cards are out
    const out = reconcileGreatPersonBlockades(blockadeSecond(state))
    expect(cash(out).items.filter((item) => item.kind === 'greatperson' && item.blockaded === true)).toHaveLength(2)
  })

  it('keeps the mark of a card that goes hidden again, and ignores a type with no token on the map', () => {
    const out = reconcileGreatPersonBlockades(blockadeFirst(withCards(put(game(), CASH1981, 'great people/builder', 3, 3), [['Henry Ford', BUILDER]])))
    const hiddenAgain = { ...out, players: out.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: p.items.map((i) => ({ ...i, hidden: true })) } : p)) }
    expect(marked(reconcileGreatPersonBlockades(hiddenAgain))).toEqual(['Henry Ford'])
    const noTokens = reconcileGreatPersonBlockades(withCards(game(), [['Henry Ford', BUILDER]]))
    expect(marked(noTokens)).toEqual([])
    expect(isGreatPersonBlockaded(noTokens, cash(noTokens), { type: BUILDER })).toBe(false)
  })

  it('takes the mark off a card that leaves the hand, so it does not carry into its next owner', () => {
    const out = reconcileGreatPersonBlockades(blockadeFirst(withCards(put(game(), CASH1981, 'great people/builder', 3, 3), [['Henry Ford', BUILDER]])))
    const card = cash(out).items.find((item) => item.kind === 'greatperson')
    if (card === undefined) throw new Error('no card')
    expect(card.kind === 'greatperson' && card.blockaded).toBe(true)
    const discarded = {
      ...out,
      players: out.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: p.items.filter((i) => i.id !== card.id) } : p)),
      discardedItems: [...out.discardedItems, card],
    }
    const after = reconcileGreatPersonBlockades(discarded)
    expect(after.discardedItems.some((item) => item.kind === 'greatperson' && item.blockaded === true)).toBe(false)
  })

  it('two hidden Artist cards with two tokens, one blockaded: one is marked and refused, the other can be played', () => {
    const ARTIST = 'Artist or Thinker'
    let state = blockadeFirst(put(put(game(), CASH1981, 'great people/artist', 3, 3), CASH1981, 'great people/artist', 6, 6))
    for (const name of ['Valmiki', 'Jerry Garcia']) state = withCardInHand(state, name).state
    state = reconcileGreatPersonBlockades(state)
    const held = cash(state).items.filter((item) => item.kind === 'greatperson' && item.type === ARTIST)
    expect(held.every((item) => item.hidden)).toBe(true)
    const statuses = playableCardsOf(state, cash(state)).filter((card) => card.name === 'Valmiki' || card.name === 'Jerry Garcia')
    expect(statuses).toHaveLength(2)
    expect(statuses.filter((card) => card.status === 'unavailable')).toHaveLength(1)
    expect(marked(state)).toHaveLength(1)
    // Nothing about it is public: the log is silent and an opponent sees no mark or name
    expect(JSON.stringify(state.log)).not.toMatch(/Valmiki|Jerry Garcia/)
    expect(JSON.stringify(state.log)).toContain('has a random hidden Artist or Thinker Great Person card disabled by a blockade')
    expect(JSON.stringify(toPlayerView(state, KARANDRAS1).opponents)).not.toMatch(/Valmiki|Jerry Garcia|blockaded/)
  })

  it('says so without "random" when every hidden card of the type goes, and when a hidden card comes back', () => {
    const base = withCards(tokens(game()), [['Secret One', BUILDER, true], ['Secret Two', BUILDER, true]])
    const all = reconcileGreatPersonBlockades(blockadeSecond(blockadeFirst(base)))
    const lines = all.log.map((entry) => entry.publicLog)
    expect(lines.filter((line) => line.includes('has a hidden Builder or Inventor Great Person card disabled by a blockade'))).toHaveLength(2)
    expect(lines.some((line) => line.includes('random'))).toBe(false)
    expect(lines.some((line) => line.includes('Secret'))).toBe(false)
    // A token is freed: one card is back, still without a name
    const freed = unwrap(removePiece(all, { playerId: KARANDRAS1, pieceId: all.board.pieces.find((piece) => piece.assetId === 'figures/bluescout')?.id as string }))
    const after = reconcileGreatPersonBlockades(freed)
    expect(after.log.map((entry) => entry.publicLog).some((line) => line.includes('has a hidden Builder or Inventor Great Person card enabled again'))).toBe(true)
    expect(marked(after)).toHaveLength(1)
  })

  it('on a save with no marks, Henry Ford\'s point follows the pick at once (marker written, partial blockade)', () => {
    // Ford and a second Builder card, two tokens, one blockaded; Movement carries Ford's point and the marker says so
    const stale = blockadeFirst(withCards(tokens(game()), [['Henry Ford', BUILDER], ['Archimedes', BUILDER]]))
    const withMarker = {
      ...stale,
      players: stale.players.map((p) => (p.playerId === CASH1981 ? { ...p, stats: { ...p.stats, mvmt: '4', henryFordInMovement: 'written' as const } } : p)),
    }
    const settled = reconcileHenryFordMovement(withMarker, reconcileGreatPersonBlockades(withMarker))
    const fordOut = marked(settled).includes('Henry Ford')
    expect(marked(settled)).toHaveLength(1)
    expect(cash(settled).stats.mvmt).toBe(fordOut ? '3' : '4')
    expect(cash(settled).stats.henryFordInMovement).toBe(fordOut ? 'blockaded' : 'written')
  })

  it('a faceup, kept card the blockade picked is unavailable, not "in effect"', () => {
    const held = withCardInHand(game(), 'William Shakespeare')
    const state = {
      ...held.state,
      players: held.state.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: p.items.map((i) => (i.id === held.itemId ? { ...i, hidden: false, blockaded: true } : i)) } : p)),
    }
    const listed = playableCardsOf(state, cash(state)).find((card) => card.itemId === held.itemId)
    expect(listed?.status).toBe('unavailable')
    expect(listed?.inEffect).toBe(false)
  })
})
