/**
 * Port of `no.asgari.civilization.server.action.DrawActionTest`.
 *
 * The old Java tests are the reference. Every test below names its Java
 * counterpart. Where Java leaned on value equality
 * (`assertThat(list).doesNotContain(item)`), both id and value are checked,
 * since the port added a stable id per instance.
 */

import { describe, expect, it } from 'vitest'

import { draw, drawUnitsForBattle, revealAndDiscardBattlehand } from '../src/actions/draw.js'
import { discardItem } from '../src/actions/player.js'
import { drawBarbarians, discardBarbarians, drawWonder, drawWonderToBoard, loot, undoDiscardBarbarians } from '../src/actions/draw.js'
import { revealedFeed } from '../src/actions/game.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { playerAreas, wondersArea } from '../src/board.js'
import type { Item, ItemKind } from '../src/item.js'
import { isUnit, itemImage, itemName, itemValueEquals } from '../src/item.js'
import { deckWith } from '../src/item-number.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { SheetName } from '../src/sheet-name.js'
import { SHUFFLABLE_ITEMS, findSheetName } from '../src/sheet-name.js'
import type { GameState } from '../src/state.js'
import { barbarianDiscardUndoBlock, findPlayer, toPlayerView } from '../src/state.js'

import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const countInDeck = (state: GameState, sheetName: SheetName): number =>
  state.items.filter((item) => item.sheetName === sheetName).length

const lastDrawn = (state: GameState): Item => {
  const entry = state.log.at(-1)
  if (entry?.item == null) throw new Error('the last log entry carries no item')
  return entry.item
}

const handOf = (state: GameState, playerId: string): readonly Item[] =>
  findPlayer(state, playerId)?.items ?? []

/**
 * Java: the 17 `drawXAndMakeSureItsNoLongerInPBFCollection` tests.
 * They all share one shape, so they run as a table.
 */
describe('draw takes the item out of the deck and hands it to the player', () => {
  const cases: readonly { readonly sheetName: SheetName; readonly kind: ItemKind }[] = [
    { sheetName: 'CIV', kind: 'civ' },
    { sheetName: 'AIRCRAFT', kind: 'aircraft' },
    { sheetName: 'ARTILLERY', kind: 'artillery' },
    { sheetName: 'CITY_STATES', kind: 'citystate' },
    { sheetName: 'CULTURE_1', kind: 'cultureI' },
    { sheetName: 'CULTURE_2', kind: 'cultureII' },
    { sheetName: 'CULTURE_3', kind: 'cultureIII' },
    { sheetName: 'GREAT_PERSON', kind: 'greatperson' },
    { sheetName: 'HUTS', kind: 'hut' },
    { sheetName: 'INFANTRY', kind: 'infantry' },
    { sheetName: 'MOUNTED', kind: 'mounted' },
    { sheetName: 'TILES', kind: 'tile' },
    { sheetName: 'VILLAGES', kind: 'village' },
    { sheetName: 'ANCIENT_WONDERS', kind: 'wonder' },
    { sheetName: 'MEDIEVAL_WONDERS', kind: 'wonder' },
    { sheetName: 'MODERN_WONDERS', kind: 'wonder' },
  ]

  for (const { sheetName, kind } of cases) {
    it(`${sheetName} gives an item of kind ${kind}`, () => {
      const before = firstCivGame()
      const countBefore = countInDeck(before, sheetName)
      expect(countBefore).toBeGreaterThan(0)

      const after = unwrap(draw(before, { playerId: CASH1981, sheetName }))
      const item = lastDrawn(after)

      expect(item.kind).toBe(kind)
      expect(item.sheetName).toBe(sheetName)
      expect(countInDeck(after, sheetName)).toBe(countBefore - 1)
      // Java: assertThat(pbf.getItems()).doesNotContain(item)
      expect(after.items.some((deckItem) => deckItem.id === item.id)).toBe(false)
      // The item now sits in the hand of the player, hidden, with an owner;
      // a tile goes straight to the discard pile instead
      const destination = kind === 'tile' ? after.discardedItems : handOf(after, CASH1981)
      expect(destination.map((held) => held.id)).toContain(item.id)
      expect(item.hidden).toBe(true)
      expect(item.ownerId).toBe(CASH1981)
    })
  }

  it('a drawn tile is never in the hand: its card is discarded and shown in the revealed feed', () => {
    // An earlier public discard, so the feed order has to come from the draw line
    const withHut = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'HUTS' }))
    const hut = lastDrawn(withHut)
    const before = unwrap(
      discardItem(withHut, { playerId: CASH1981, sheetName: 'HUTS', itemNumber: hut.itemNumber, name: itemName(hut) }),
    )
    const after = unwrap(draw(before, { playerId: CASH1981, sheetName: 'TILES' }))
    const tile = lastDrawn(after)

    expect(handOf(after, CASH1981)).toEqual(handOf(before, CASH1981))
    expect(after.discardedItems.at(-1)?.id).toBe(tile.id)
    const feed = revealedFeed(after)
    expect(feed[0]?.item.id).toBe(tile.id)
    expect(feed[0]).toMatchObject({ discarded: true, playerId: CASH1981 })

    // A vote undo of the draw line still takes the card back to the deck
    const line = after.log.filter((entry) => entry.item?.id === tile.id).at(-1)
    if (line === undefined) throw new Error('no draw line')
    let undone = unwrap(initiateUndo(after, { logId: line.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) {
      undone = unwrap(vote(undone, { logId: line.id, playerId, vote: true }))
    }
    expect(undone.discardedItems.some((held) => held.id === tile.id)).toBe(false)
    expect(undone.items.some((deckItem) => deckItem.id === tile.id)).toBe(true)
  })
})

/**
 * Wonders are the exception: the owner asked for them to sit on the shared
 * board rather than in a hidden hand. `drawWonderToBoard` takes the wonder off
 * the deck, places it in the Wonders area, and names it in a public log line —
 * nothing goes into any hand.
 */
describe('drawWonderToBoard places the wonder on the board, not in a hand', () => {
  const wonderPieces = (state: GameState) =>
    state.board.pieces.filter((piece) => piece.category === 'wonder')

  it('takes the wonder off the deck and puts a piece in the Wonders area', () => {
    const before = firstCivGame()
    const countBefore = countInDeck(before, 'ANCIENT_WONDERS')
    expect(countBefore).toBeGreaterThan(0)

    const after = unwrap(drawWonderToBoard(before, CASH1981, 'ANCIENT_WONDERS'))

    expect(countInDeck(after, 'ANCIENT_WONDERS')).toBe(countBefore - 1)
    // Nothing was added to any hand
    expect(handOf(after, CASH1981)).toHaveLength(0)

    const pieces = wonderPieces(after)
    expect(pieces).toHaveLength(1)
    const piece = pieces[0]
    if (piece === undefined) throw new Error('no wonder piece')

    const area = wondersArea(after.board)
    expect(piece.x).toBeGreaterThanOrEqual(area.x)
    expect(piece.x + piece.width).toBeLessThanOrEqual(area.x + area.width + 1)
    expect(piece.y).toBeGreaterThanOrEqual(area.y)
  })

  it('names the wonder in a public log line', () => {
    const after = unwrap(drawWonderToBoard(firstCivGame(), CASH1981, 'ANCIENT_WONDERS'))
    const entry = after.log.at(-1)
    expect(entry?.publicLog).toMatch(/drew .+ and placed it in the Wonders area/)
    expect(entry?.playerId).toBe(CASH1981)
  })

  it('can credit the placement to System, for the start-of-game deal', () => {
    const after = unwrap(
      drawWonderToBoard(firstCivGame(), CASH1981, 'ANCIENT_WONDERS', 'system'),
    )
    const entry = after.log.at(-1)
    expect(entry?.username).toBe('System')
    expect(entry?.publicLog).toMatch(/^System: drew .+ and placed it in the Wonders area$/)
    expect(entry?.playerId).toBeNull()
  })

  it('the low-level helper places without a turn check (the start flow uses it off-turn)', () => {
    // KARANDRAS1 does not hold the turn in firstCivGame; the helper still places
    // the wonder, because the reveal flow calls it when it is nobody's turn.
    // The turn is enforced one level up, in `drawWonder` (tested below).
    const after = unwrap(drawWonderToBoard(firstCivGame(), KARANDRAS1, 'ANCIENT_WONDERS'))
    expect(wonderPieces(after)).toHaveLength(1)
  })

  it('drawWonder refuses a player who does not have the turn', () => {
    // KARANDRAS1 is not the starter in firstCivGame.
    const error = unwrapErr(drawWonder(firstCivGame(), { playerId: KARANDRAS1, sheetName: 'ANCIENT_WONDERS' }))
    expect(error.kind).toBe('NOT_YOUR_TURN')
  })

  it('drawWonder places on the board for the player whose turn it is', () => {
    const after = unwrap(drawWonder(firstCivGame(), { playerId: CASH1981, sheetName: 'ANCIENT_WONDERS' }))
    expect(wonderPieces(after)).toHaveLength(1)
    expect(handOf(after, CASH1981)).toHaveLength(0)
  })

  it('tidies several wonders into distinct slots in the Wonders area', () => {
    let state = firstCivGame()
    for (let i = 0; i < 3; i++) {
      state = unwrap(drawWonderToBoard(state, CASH1981, 'ANCIENT_WONDERS'))
    }
    const pieces = wonderPieces(state)
    expect(pieces).toHaveLength(3)
    expect(new Set(pieces.map((piece) => `${piece.x},${piece.y}`)).size).toBe(3)

    const area = wondersArea(state.board)
    for (const piece of pieces) {
      expect(piece.x).toBeGreaterThanOrEqual(area.x)
    }
  })
})

/**
 * Issue #172: Egypt's own starting wonder lands in Egypt's own player area
 * rather than the shared Wonders area, and is assigned to Egypt directly. Both
 * defaults (`actor: 'player'`, `destination: 'wonders'`) are unchanged; every
 * call site above this describe block, and every caller outside the engine,
 * relies on them and is unaffected.
 */
describe("drawWonderToBoard places a wonder in the drawing player's own area", () => {
  it("places the piece inside the player's own area, not the Wonders area", () => {
    const after = unwrap(
      drawWonderToBoard(firstCivGame(), CASH1981, 'ANCIENT_WONDERS', 'player', 'own-area'),
    )
    const piece = after.board.pieces.find((p) => p.category === 'wonder')
    if (piece === undefined) throw new Error('no wonder piece')

    const own = playerAreas(after.board, after.players).find((a) => a.playerId === CASH1981)
    if (own === undefined) throw new Error("no CASH1981 area")
    expect(piece.x).toBeGreaterThanOrEqual(own.x)
    expect(piece.x + piece.width).toBeLessThanOrEqual(own.x + own.width + 1)

    const wonders = wondersArea(after.board)
    expect(piece.x + piece.width <= wonders.x || piece.x >= wonders.x + wonders.width).toBe(true)
  })

  it('assigns the piece to the drawing player', () => {
    const after = unwrap(
      drawWonderToBoard(firstCivGame(), CASH1981, 'ANCIENT_WONDERS', 'player', 'own-area'),
    )
    const piece = after.board.pieces.find((p) => p.category === 'wonder')
    expect(piece?.ownerId).toBe(CASH1981)
  })

  it("logs 'placed it in <username>'s area', not 'the Wonders area'", () => {
    const after = unwrap(
      drawWonderToBoard(firstCivGame(), CASH1981, 'ANCIENT_WONDERS', 'player', 'own-area'),
    )
    const entry = after.log.at(-1)
    expect(entry?.publicLog).toMatch(/drew .+ and placed it in cash1981's area/)
  })

  it('a shared-area wonder is left unowned, unlike an own-area one', () => {
    const after = unwrap(drawWonderToBoard(firstCivGame(), CASH1981, 'ANCIENT_WONDERS'))
    const piece = after.board.pieces.find((p) => p.category === 'wonder')
    expect(piece?.ownerId).toBeUndefined()
  })
})

/** Java: `drawCivAndMakeSureItsNoLongerInPBFCollection` — the log requirements. */
describe('drawCiv', () => {
  it('logs privately and publicly, and finds the sheet through find("CIV")', () => {
    const civ = findSheetName('CIV')
    expect(civ).toBe('CIV')

    const state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: civ as SheetName }))
    const entry = state.log.at(-1)

    expect(entry?.playerId).toBe(CASH1981)
    expect(entry?.item?.kind).toBe('civ')
    // Java: assertThat(gameLog.getPrivateLog()).matches(".+drew.*Civ.+")
    expect(entry?.privateLog).toMatch(/.+drew.*Civ.+/)
    // Java: assertTrue(gameLog.getPublicLog().matches(".+drew.*Civ..*"))
    expect(entry?.publicLog).toMatch(/.+drew.*Civ..*/)
  })

  it('keeps the name of the civilization out of the public log', () => {
    const state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'CIV' }))
    const entry = state.log.at(-1)
    const item = lastDrawn(state)

    expect(entry?.privateLog).toContain(itemName(item))
    expect(entry?.publicLog).not.toContain(itemName(item))
  })

  it('the deck no longer holds an item equal by value', () => {
    const state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'CIV' }))
    const item = lastDrawn(state)
    expect(state.items.some((deckItem) => itemValueEquals(deckItem, item))).toBe(false)
  })
})

/** Java: `drawArtilleryAndMakeSureItsNoLongerInPBFCollection` — the image check. */
describe('drawArtillery', () => {
  it('the image filename has no spaces and ends in .png', () => {
    const state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'ARTILLERY' }))
    const image = itemImage(lastDrawn(state))

    expect(image).not.toBeNull()
    expect(image).not.toContain(' ')
    expect(image?.endsWith('.png')).toBe(true)
  })
})

/** Java: `drawItemAndMakeSureLogsAreStored`. */
describe('logging', () => {
  it('every draw adds one log entry', () => {
    const before = firstCivGame()
    const after = unwrap(draw(before, { playerId: CASH1981, sheetName: 'GREAT_PERSON' }))
    expect(after.log.length).toBe(before.log.length + 1)
  })
})

/**
 * Java: `makeSureSystemCorrectlyThrowsExceptionWhenNothingToShuffle`
 * (annotated `@Test(expected = NoMoreItemsException.class)`).
 */
describe('reshuffle', () => {
  it('emptying a deck with nothing discarded makes the next draw NO_MORE_ITEMS', () => {
    let state = firstCivGame()
    const aircrafts = countInDeck(state, 'AIRCRAFT')
    expect(aircrafts).toBeGreaterThan(0)

    for (let i = 0; i < aircrafts; i++) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))
    }
    expect(countInDeck(state, 'AIRCRAFT')).toBe(0)

    const error = unwrapErr(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))
    expect(error).toEqual({ kind: 'NO_MORE_ITEMS', what: 'Aircraft' })
  })

  it('discarded items go back into the deck and can be drawn again', () => {
    let state = firstCivGame()
    const aircrafts = countInDeck(state, 'AIRCRAFT')

    for (let i = 0; i < aircrafts; i++) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))
    }

    // Mimic the player discarding five aircraft, the way PlayerAction.discardItem does
    const player = findPlayer(state, CASH1981)
    if (player === undefined) throw new Error('missing player')
    const discarded = player.items.filter((item) => item.sheetName === 'AIRCRAFT').slice(0, 5)
    state = {
      ...state,
      discardedItems: [...state.discardedItems, ...discarded.map((i) => ({ ...i, hidden: true }))],
      players: state.players.map((p) =>
        p.playerId === CASH1981
          ? { ...p, items: p.items.filter((i) => !discarded.some((d) => d.id === i.id)) }
          : p,
      ),
    }

    const after = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))

    // Five put back, one drawn out again
    expect(countInDeck(after, 'AIRCRAFT')).toBe(4)
    expect(after.discardedItems).toHaveLength(0)
    // Java: logShuffle writes a System entry
    expect(after.log.some((e) => e.publicLog === 'Aircraft reshuffled and put back in the deck')).toBe(true)
  })

  it('reshuffle leaves discarded items of other kinds alone', () => {
    let state = firstCivGame()
    const aircrafts = countInDeck(state, 'AIRCRAFT')
    for (let i = 0; i < aircrafts; i++) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))
    }

    const player = findPlayer(state, CASH1981)
    if (player === undefined) throw new Error('missing player')
    const oneAircraft = player.items.find((item) => item.sheetName === 'AIRCRAFT')
    if (oneAircraft === undefined) throw new Error('missing aircraft')
    const someHut = state.items.find((item) => item.sheetName === 'HUTS')
    if (someHut === undefined) throw new Error('missing hut')

    state = { ...state, discardedItems: [oneAircraft, someHut] }
    const after = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))

    expect(after.discardedItems.map((i) => i.id)).toEqual([someHut.id])
  })

  it('a discarded card comes back with a number nobody can predict from the counter', () => {
    let state = firstCivGame()
    const aircrafts = countInDeck(state, 'AIRCRAFT')
    for (let i = 0; i < aircrafts; i++) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))
    }
    const card = handOf(state, CASH1981).find((item) => item.sheetName === 'AIRCRAFT')
    if (card === undefined) throw new Error('missing aircraft')
    state = unwrap(discardItem(state, { playerId: CASH1981, sheetName: 'AIRCRAFT', name: itemName(card) }))
    const counterBefore = state.itemCounter

    const after = unwrap(draw(state, { playerId: CASH1981, sheetName: 'AIRCRAFT' }))
    const drawn = lastDrawn(after)

    expect(drawn.id).toBe(card.id)
    expect(drawn.itemNumber).not.toBe(card.itemNumber)
    expect(drawn.itemNumber).not.toBe(counterBefore + 1)
    expect(drawn.itemNumber).toBeGreaterThanOrEqual(100_000)
    expect(after.itemCounter).toBe(counterBefore + 1)
    expect(handOf(after, CASH1981).some((item) => item.itemNumber === card.itemNumber)).toBe(false)
  })

  it('gives every returned card its own number', () => {
    const state = firstCivGame()
    const cards = state.items.filter((item) => SHUFFLABLE_ITEMS.has(item.sheetName)).slice(0, 400)
    const numbers = deckWith({ ...state, items: [] }, cards).items.map((item) => item.itemNumber)
    expect(new Set(numbers).size).toBe(cards.length)
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(100_000)
  })

  it('kinds outside SHUFFLABLE_ITEMS cannot be reshuffled', () => {
    // Java: reshuffleItems throws IllegalArgumentException for huts and
    // villages. The brief for this port assumed they are collected back from
    // the hands; Java does no such thing, and Java is the reference.
    let state = firstCivGame()
    const huts = countInDeck(state, 'HUTS')
    for (let i = 0; i < huts; i++) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    }

    const error = unwrapErr(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    expect(error).toEqual({ kind: 'NOT_SHUFFLABLE', sheetName: 'HUTS' })
  })
})

/** Java: `drawUnitForBattle`. */
describe('battle hand', () => {
  it('draws the right number of units, and empties on reveal', () => {
    let state = firstCivGame()
    for (const sheetName of ['INFANTRY', 'ARTILLERY', 'ARTILLERY', 'MOUNTED', 'MOUNTED'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }

    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 5 }))
    expect(findPlayer(state, CASH1981)?.battlehand).toHaveLength(5)

    // Java: ask for 99 units with 5 available and you get 5
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 99 }))
    expect(findPlayer(state, CASH1981)?.battlehand).toHaveLength(5)

    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 3 }))
    expect(findPlayer(state, CASH1981)?.battlehand).toHaveLength(3)

    state = unwrap(revealAndDiscardBattlehand(state, CASH1981))
    expect(findPlayer(state, CASH1981)?.battlehand).toHaveLength(0)
    // The units stay in the hand — Java does not move them to the discard pile
    expect(handOf(state, CASH1981).filter(isUnit)).toHaveLength(5)
  })

  it('reveals the exact units it names, so they show in the Revealed/Discarded panel', () => {
    // A bug found from a live game: the log line said these units were public
    // ("X reveals A, B, C from their battlehand"), but the hidden flag was
    // never actually flipped, so revealedFeed never showed them.
    let state = firstCivGame()
    for (const sheetName of ['INFANTRY', 'ARTILLERY', 'MOUNTED'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 3 }))
    const battlehandIds = new Set(findPlayer(state, CASH1981)!.battlehand.map((u) => u.id))
    expect(battlehandIds.size).toBe(3)

    state = unwrap(revealAndDiscardBattlehand(state, CASH1981))

    const revealedUnits = handOf(state, CASH1981).filter((item) => battlehandIds.has(item.id))
    expect(revealedUnits).toHaveLength(3)
    expect(revealedUnits.every((item) => !item.hidden)).toBe(true)

    const feed = revealedFeed(state)
    const feedById = new Map(feed.map((entry) => [entry.item.id, entry]))
    for (const id of battlehandIds) {
      expect(feedById.get(id)?.revealed).toBe(true)
    }
  })

  it('every draw and redraw is a public log line, also when there is no unit to draw', () => {
    let state = firstCivGame()
    const drawLines = (): number => state.log.filter((entry) => /has drawn \d+ units/.test(entry.publicLog ?? '')).length

    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 2 }))
    expect(drawLines()).toBe(1)

    for (const sheetName of ['INFANTRY', 'ARTILLERY', 'MOUNTED'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 2 }))
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 3 }))
    expect(drawLines()).toBe(3)
    expect(findPlayer(state, CASH1981)?.battlehand).toHaveLength(3)
  })

  it('opponents and spectators see how many units are drawn for a battle, not which', () => {
    let state = firstCivGame()
    for (const sheetName of ['INFANTRY', 'ARTILLERY', 'MOUNTED', 'MOUNTED'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 2 }))
    const battlehand = findPlayer(state, CASH1981)?.battlehand ?? []
    expect(battlehand).toHaveLength(2)

    for (const viewerId of [KARANDRAS1, 'onlooker']) {
      const view = toPlayerView(state, viewerId)
      const cash = view.opponents.find((opponent) => opponent.playerId === CASH1981)
      expect(cash?.numberOfBattlehandUnits).toBe(2)
      expect(cash).not.toHaveProperty('battlehand')
      const serialised = JSON.stringify(view)
      for (const unit of battlehand) {
        expect(serialised).not.toContain(unit.id)
        expect(serialised).not.toContain(`"itemNumber":${unit.itemNumber}`)
      }
    }
    expect(toPlayerView(state, CASH1981).you?.battlehand).toHaveLength(2)
  })

  it('shows the units only once they are revealed', () => {
    let state = firstCivGame()
    for (const sheetName of ['INFANTRY', 'ARTILLERY'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 2 }))
    const battlehand = findPlayer(state, CASH1981)?.battlehand ?? []
    state = unwrap(revealAndDiscardBattlehand(state, CASH1981))

    const cash = toPlayerView(state, KARANDRAS1).opponents.find((opponent) => opponent.playerId === CASH1981)
    expect(cash?.numberOfBattlehandUnits).toBe(0)
    const feed = revealedFeed(state)
    for (const unit of battlehand) expect(feed.some((entry) => entry.item.id === unit.id)).toBe(true)
  })

  it('does not reveal a unit that was never drawn into the battlehand', () => {
    let state = firstCivGame()
    for (const sheetName of ['INFANTRY', 'ARTILLERY', 'MOUNTED', 'MOUNTED'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }
    state = unwrap(drawUnitsForBattle(state, { playerId: CASH1981, numberOfDraws: 2 }))
    const battlehandIds = new Set(findPlayer(state, CASH1981)!.battlehand.map((u) => u.id))
    const allUnitIds = new Set(handOf(state, CASH1981).filter(isUnit).map((item) => item.id))
    expect(allUnitIds.size).toBe(4)

    state = unwrap(revealAndDiscardBattlehand(state, CASH1981))

    const stillHidden = handOf(state, CASH1981).filter(
      (item) => isUnit(item) && item.hidden && !battlehandIds.has(item.id),
    )
    // Exactly the two units never drawn into the battlehand — no more, no less.
    expect(stillHidden.map((item) => item.id).sort()).toEqual(
      [...allUnitIds].filter((id) => !battlehandIds.has(id)).sort(),
    )
    expect(stillHidden).toHaveLength(2)
  })
})

/** Java: `drawAndDiscardBarbarians`. */
describe('barbarians', () => {
  it('draws three and discards them to discardedItems', () => {
    let state = firstCivGame()
    expect(findPlayer(state, CASH1981)?.barbarians).toHaveLength(0)

    state = unwrap(drawBarbarians(state, CASH1981))
    expect(findPlayer(state, CASH1981)?.barbarians).toHaveLength(3)

    const discardedBefore = state.discardedItems.length
    state = unwrap(discardBarbarians(state, CASH1981))

    expect(findPlayer(state, CASH1981)?.barbarians).toHaveLength(0)
    expect(state.discardedItems).toHaveLength(discardedBefore + 3)
    expect(state.discardedItems.every((item) => item.ownerId === null)).toBe(true)
  })

  it('cannot draw more until they have been discarded', () => {
    const state = unwrap(drawBarbarians(firstCivGame(), CASH1981))
    const error = unwrapErr(drawBarbarians(state, CASH1981))
    expect(error).toEqual({ kind: 'BARBARIANS_NOT_DISCARDED', playerId: CASH1981 })
  })

  describe('taking back a Discard pressed by mistake', () => {
    const discarded = () => {
      const drawn = unwrap(drawBarbarians(firstCivGame(), CASH1981))
      const ids = (findPlayer(drawn, CASH1981)?.barbarians ?? []).map((unit) => unit.id)
      return { drawn, ids, state: unwrap(discardBarbarians(drawn, CASH1981)) }
    }

    it('gives the same units back, off the discard pile, and logs it', () => {
      const { drawn, ids, state } = discarded()
      expect(toPlayerView(state, CASH1981).you?.canUndoBarbarianDiscard).toBe(true)
      const undone = unwrap(undoDiscardBarbarians(state, CASH1981))
      expect(findPlayer(undone, CASH1981)?.barbarians.map((unit) => unit.id)).toEqual(ids)
      expect(findPlayer(undone, CASH1981)?.barbarians.every((unit) => unit.ownerId === CASH1981)).toBe(true)
      expect(undone.discardedItems).toHaveLength(drawn.discardedItems.length)
      expect(undone.discardedItems.some((item) => ids.includes(item.id))).toBe(false)
      expect(undone.log.at(-1)?.publicLog).toContain('takes back the discard of 3 barbarian units')
      // Taken back once: the Undo is closed again, and Discard works as before
      expect(toPlayerView(undone, CASH1981).you?.canUndoBarbarianDiscard).toBe(false)
      expect(unwrapErr(undoDiscardBarbarians(undone, CASH1981)).kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
      expect(findPlayer(unwrap(discardBarbarians(undone, CASH1981)), CASH1981)?.barbarians).toHaveLength(0)
    })

    it('is only the discarding player’s, and not offered before any Discard', () => {
      const { state } = discarded()
      expect(unwrapErr(undoDiscardBarbarians(state, KARANDRAS1)).kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
      expect(toPlayerView(state, KARANDRAS1).you?.canUndoBarbarianDiscard).toBe(false)
      expect(toPlayerView(firstCivGame(), CASH1981).you?.canUndoBarbarianDiscard).toBe(false)
    })

    it('is closed by a new draw: the later units are not mixed with the earlier ones', () => {
      const { state } = discarded()
      const redrawn = unwrap(drawBarbarians(state, CASH1981))
      expect(toPlayerView(redrawn, CASH1981).you?.canUndoBarbarianDiscard).toBe(false)
      expect(unwrapErr(undoDiscardBarbarians(redrawn, CASH1981)).kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
    })

    it('is refused when a unit left the discard pile, and nothing changes', () => {
      const { ids, state } = discarded()
      const gone: GameState = { ...state, discardedItems: state.discardedItems.filter((item) => item.id !== ids[0]) }
      const error = unwrapErr(undoDiscardBarbarians(gone, CASH1981))
      expect(error.kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
      expect(findPlayer(gone, CASH1981)?.barbarians).toHaveLength(0)
    })

    it('is each player’s own: another player’s draw or discard does not close it', () => {
      const { ids, state } = discarded()
      const other = unwrap(drawBarbarians(state, KARANDRAS1))
      expect(toPlayerView(other, CASH1981).you?.canUndoBarbarianDiscard).toBe(true)
      const otherDiscarded = unwrap(discardBarbarians(other, KARANDRAS1))
      expect(toPlayerView(otherDiscarded, CASH1981).you?.canUndoBarbarianDiscard).toBe(true)
      expect(toPlayerView(otherDiscarded, KARANDRAS1).you?.canUndoBarbarianDiscard).toBe(true)
      const back = unwrap(undoDiscardBarbarians(otherDiscarded, CASH1981))
      expect(findPlayer(back, CASH1981)?.barbarians.map((unit) => unit.id)).toEqual(ids)
      // The other player's own Undo is still open
      expect(toPlayerView(back, KARANDRAS1).you?.canUndoBarbarianDiscard).toBe(true)
    })

    it('closes when the turn moves on', () => {
      const { state } = discarded()
      let next = state
      for (const player of state.players) next = unwrap(markPhasesDone(next, { playerId: player.playerId, turnNumber: 1, upToPhase: 'RESEARCH' }))
      const error = unwrapErr(undoDiscardBarbarians(next, CASH1981))
      expect(error.kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
      expect(JSON.stringify(error)).toContain('moved on')
      expect(toPlayerView(next, CASH1981).you?.canUndoBarbarianDiscard).toBe(false)
    })

    it('closes when the battle it was discarded in is another one (or none)', () => {
      const { state } = discarded()
      const inBattle = { ...state, battle: { id: 'another-battle' } } as unknown as GameState
      expect(unwrapErr(undoDiscardBarbarians(inBattle, CASH1981)).kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
    })

    it('closes when a battle starts and ends in the same turn, although none is on at both moments', () => {
      const { state } = discarded()
      const afterBattle = { ...state, endedBattle: { battle: { id: 'a-battle-in-between' }, endedBy: KARANDRAS1 } } as unknown as GameState
      expect(unwrapErr(undoDiscardBarbarians(afterBattle, CASH1981)).kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
      expect(barbarianDiscardUndoBlock(afterBattle, CASH1981)).toContain('moved on')
    })

    it('is refused when the same cards are on the pile under other item numbers (a reshuffle and a new discard)', () => {
      const { state } = discarded()
      const renumbered: GameState = { ...state, discardedItems: state.discardedItems.map((item) => (isUnit(item) ? { ...item, itemNumber: item.itemNumber + 1000 } : item)) }
      expect(unwrapErr(undoDiscardBarbarians(renumbered, CASH1981)).kind).toBe('BARBARIAN_DISCARD_NOT_UNDOABLE')
    })

    it('gives a unit back as free to place when it left the arena before, and as in battle when it is still there', () => {
      const { ids, state } = discarded()
      const flagged: GameState = {
        ...state,
        discardedItems: state.discardedItems.map((item) => (ids.includes(item.id) && isUnit(item) ? { ...item, inBattle: true } : item)),
      }
      const free = unwrap(undoDiscardBarbarians(flagged, CASH1981))
      expect(findPlayer(free, CASH1981)?.barbarians.every((unit) => !unit.inBattle)).toBe(true)
      const first = state.discardedItems.find((item) => item.id === ids[0])
      const inArena = {
        ...flagged,
        battle: { id: 'b', arena: [{ id: 'slot', unit: first }], departedUnits: [] },
        barbarianDiscards: flagged.barbarianDiscards?.map((record) => ({ ...record, battleKey: 'on:b' })),
      } as unknown as GameState
      const held = unwrap(undoDiscardBarbarians(inArena, CASH1981))
      const inBattle = findPlayer(held, CASH1981)?.barbarians.map((unit) => unit.inBattle)
      expect(inBattle?.filter(Boolean)).toHaveLength(1)
      expect(findPlayer(held, CASH1981)?.barbarians.find((unit) => unit.id === ids[0])?.inBattle).toBe(true)
    })

    it('keeps what it records out of every projection', () => {
      const { state } = discarded()
      for (const viewer of [CASH1981, KARANDRAS1]) {
        expect(JSON.stringify(toPlayerView(state, viewer))).not.toContain('barbarianDiscards')
      }
    })
  })
})

/** Java: `simulateLoot`. */
describe('loot', () => {
  it('moves a village from one player to another', () => {
    let state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'VILLAGES' }))

    const villagesOf = (playerId: string): number =>
      handOf(state, playerId).filter((item) => item.sheetName === 'VILLAGES').length

    const fromBefore = villagesOf(CASH1981)
    const toBefore = villagesOf(KARANDRAS1)
    expect(fromBefore).toBeGreaterThan(0)

    state = unwrap(
      loot(state, {
        playerId: CASH1981,
        targetPlayerId: KARANDRAS1,
        sheetNames: new Set(['VILLAGES']),
      }),
    )

    expect(villagesOf(CASH1981)).toBe(fromBefore - 1)
    expect(villagesOf(KARANDRAS1)).toBe(toBefore + 1)
  })

  it('gives NOTHING_TO_LOOT when the player holds nothing of that kind', () => {
    const error = unwrapErr(
      loot(firstCivGame(), {
        playerId: CASH1981,
        targetPlayerId: KARANDRAS1,
        sheetNames: new Set(['VILLAGES']),
      }),
    )
    expect(error).toEqual({ kind: 'NOTHING_TO_LOOT', playerId: CASH1981 })
  })

  it('gives ITEM_NOT_LOOTABLE for items that are not Tradable', () => {
    // Java: only CultureI/II/III, Hut and Village implement Tradable.
    // Wonders do not.
    const state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'ANCIENT_WONDERS' }))
    const result = loot(state, {
      playerId: CASH1981,
      targetPlayerId: KARANDRAS1,
      sheetNames: new Set(['ANCIENT_WONDERS']),
    })
    expect(unwrapErr(result).kind).toBe('ITEM_NOT_LOOTABLE')
  })

  it('still refuses to loot a Great Person or a Civ card', () => {
    // Neither implements the old `Tradable` marker, so neither can be looted
    // (nor given away); this pins that line.
    for (const sheetName of ['GREAT_PERSON', 'CIV'] as const) {
      const state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName }))
      const result = loot(state, {
        playerId: CASH1981,
        targetPlayerId: KARANDRAS1,
        sheetNames: new Set([sheetName]),
      })
      expect(unwrapErr(result).kind).toBe('ITEM_NOT_LOOTABLE')
    }
  })

  it('treats Culture I, II and III as one random Culture Card pool', () => {
    // Java: `SheetName.CULTURE_CARD` is the EnumSet CULTURE_1/2/3 passed by
    // `DrawResource.loot` for the old client's single Culture Card button.
    let state = firstCivGame()
    for (const sheetName of ['CULTURE_1', 'CULTURE_2', 'CULTURE_3'] as const) {
      state = unwrap(draw(state, { playerId: CASH1981, sheetName }))
    }

    const receivedSheet = (rng: number): SheetName => {
      const looted = unwrap(
        loot({ ...state, rng }, {
          playerId: CASH1981,
          targetPlayerId: KARANDRAS1,
          sheetNames: new Set(['CULTURE_1', 'CULTURE_2', 'CULTURE_3']),
        }),
      )
      const received = handOf(looted, KARANDRAS1).at(-1)
      if (received === undefined) throw new Error('the target received no loot')
      return received.sheetName
    }

    // These fixed seeds select each of the three candidate positions. This
    // proves one pool is shuffled rather than silently preferring one level.
    expect(new Set([receivedSheet(0), receivedSheet(1), receivedSheet(5)])).toEqual(
      new Set<SheetName>(['CULTURE_1', 'CULTURE_2', 'CULTURE_3']),
    )
  })
})

/** Java: `DrawAction.draw` checked the turn and refused to draw technologies. */
describe('preconditions for drawing', () => {
  it('only the player whose turn it is may draw', () => {
    const error = unwrapErr(draw(firstCivGame(), { playerId: KARANDRAS1, sheetName: 'CIV' }))
    expect(error).toEqual({ kind: 'NOT_YOUR_TURN', playerId: KARANDRAS1 })
  })

  it('technologies cannot be drawn, they are chosen', () => {
    const error = unwrapErr(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'LEVEL_1_TECH' }))
    expect(error).toEqual({ kind: 'TECHS_ARE_CHOSEN_NOT_DRAWN', sheetName: 'LEVEL_1_TECH' })
  })

  it('an unknown player gives PLAYER_NOT_FOUND', () => {
    const error = unwrapErr(draw(firstCivGame(), { playerId: 'outsider', sheetName: 'CIV' }))
    expect(error).toEqual({ kind: 'PLAYER_NOT_FOUND', playerId: 'outsider' })
  })
})

describe('purity', () => {
  it('draw does not mutate the state it was given', () => {
    const before = firstCivGame()
    const snapshot = JSON.stringify(before)

    unwrap(draw(before, { playerId: CASH1981, sheetName: 'CIV' }))

    expect(JSON.stringify(before)).toBe(snapshot)
  })

  it('the same seed gives the same deck', () => {
    expect(firstCivGame('same').items.map((i) => i.itemNumber)).toEqual(
      firstCivGame('same').items.map((i) => i.itemNumber),
    )
  })

  it('a different seed gives a different deck order', () => {
    const a = firstCivGame('game-a').items.map((item) => itemName(item))
    const b = firstCivGame('game-b').items.map((item) => itemName(item))
    expect(a).not.toEqual(b)
  })

  it('item numbers are a plain count from 1, in a different order in each game', () => {
    const numbersOf = (seed: string): number[] => {
      const game = firstCivGame(seed)
      return [
        ...game.items.map((item) => item.itemNumber),
        ...game.items.flatMap((item) => (item.kind === 'civ' ? [item.startingTech.itemNumber] : [])),
        ...game.techs.map((tech) => tech.itemNumber),
        ...game.socialPolicies.map((policy) => policy.itemNumber),
      ]
    }
    const a = numbersOf('game-a')
    expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: a.length }, (_, index) => index + 1))
    // Not the catalogue order, and not the same as another game's
    expect(a).not.toEqual([...a].sort((x, y) => x - y))
    expect(numbersOf('game-c')).not.toEqual(a)
  })
})
