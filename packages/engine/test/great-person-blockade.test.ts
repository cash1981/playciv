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
    expect(blocked.log.at(-1)?.publicLog).toContain('loses Henry Ford')

    const army = blocked.board.pieces.find((piece) => piece.assetId === 'figures/bluearmy')
    if (army === undefined) throw new Error('no army')
    const lifted = reconcileGreatPersonBlockades(unwrap(removePiece(blocked, { playerId: KARANDRAS1, pieceId: army.id })))
    expect(marked(lifted)).toEqual([])
    expect(lifted.log.at(-1)?.publicLog).toContain('has Henry Ford back in play')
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

  it('counts and marks faceup cards only: the type of a hidden card changes nothing in public', () => {
    const run = (hiddenType: string): GameState =>
      reconcileGreatPersonBlockades(blockadeFirst(withCards(tokens(game()), [['Henry Ford', BUILDER], ['Secret', hiddenType, true]])))
    const same = run(BUILDER)
    const other = run('Scientist')
    // One faceup card and a free token: it works whatever the hidden card is, and no hidden card has a mark
    expect(marked(same)).toEqual([])
    expect(marked(other)).toEqual([])
    expect(same.log).toEqual(other.log)
    expect(same.rng).toEqual(other.rng)
    expect(coinSourcesOf(same, cash(same))).toEqual(coinSourcesOf(other, cash(other)))
    expect(activeGreatPerson(same, cash(same), 'Henry Ford')).toBe(activeGreatPerson(other, cash(other), 'Henry Ford'))

    // Both tokens blockaded: the faceup card goes out; the opponent's view holds no card names and no marks
    const out = reconcileGreatPersonBlockades(blockadeSecond(same))
    expect(marked(out)).toEqual(['Henry Ford'])
    const view = JSON.stringify(toPlayerView(out, KARANDRAS1).opponents)
    expect(view).not.toContain('Secret')
    expect(view).not.toContain('blockaded')
  })

  it('clears the mark of a card that goes hidden again and ignores a type with no token on the map', () => {
    const out = reconcileGreatPersonBlockades(blockadeFirst(withCards(put(game(), CASH1981, 'great people/builder', 3, 3), [['Henry Ford', BUILDER]])))
    expect(marked(out)).toEqual(['Henry Ford'])
    const hiddenAgain = { ...out, players: out.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: p.items.map((i) => ({ ...i, hidden: true })) } : p)) }
    expect(marked(reconcileGreatPersonBlockades(hiddenAgain))).toEqual([])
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

  it('hidden cards: the one played second is refused when the first already uses the free token', () => {
    const scene = (cards: readonly [name: string, hidden: boolean][], tokenCount = 2): GameState => {
      let state = put(game(), CASH1981, 'great people/artist', 3, 3)
      if (tokenCount === 2) state = put(state, CASH1981, 'great people/artist', 6, 6)
      for (const [name, hidden] of cards) {
        const held = withCardInHand(state, name)
        state = {
          ...held.state,
          players: held.state.players.map((p) => (p.playerId === CASH1981 ? { ...p, items: p.items.map((i) => (i.id === held.itemId ? { ...i, hidden } : i)) } : p)),
        }
      }
      return reconcileGreatPersonBlockades(blockadeFirst(state))
    }
    const status = (state: GameState, name: string): string | undefined => {
      const item = cash(state).items.find((candidate) => candidate.kind === 'greatperson' && candidate.name === name)
      return playableCardsOf(state, cash(state)).find((card) => card.itemId === item?.id)?.status
    }
    // Two Artist tokens, one blockaded, two hidden Artist cards: nothing is marked and either may be played first
    const both = scene([['Valmiki', true], ['Jerry Garcia', true]])
    expect(marked(both)).toEqual([])
    expect(status(both, 'Valmiki')).toBeDefined()
    expect(status(both, 'Jerry Garcia')).not.toBe('unavailable')
    expect(status(both, 'Valmiki')).not.toBe('unavailable')
    // Valmiki faceup uses the free token: Jerry cannot come into play, and Valmiki stays in play
    const first = scene([['Valmiki', false], ['Jerry Garcia', true]])
    expect(marked(first)).toEqual([])
    expect(status(first, 'Jerry Garcia')).toBe('unavailable')
    expect(activeGreatPerson(first, cash(first), 'Valmiki')).toBe(true)
    // The refusal never depends on another hidden card: a hidden Scientist card changes nothing
    const other = scene([['Valmiki', false], ['Jerry Garcia', true], ['Sir Isaac Newton', true]])
    expect(status(other, 'Jerry Garcia')).toBe('unavailable')
    })
})
