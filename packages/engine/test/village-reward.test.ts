/**
 * A village that gives a city-state or a Great Person resolves itself when it is drawn (issue #411).
 */

import type { HutItem } from '../src/item.js'
import { withPieceInArea } from './assisted-fixture.js'
import { describe, expect, it } from 'vitest'

import { performAssistedAction, reverseAssistedAction } from '../src/assisted.js'
import { placePiece, removePiece, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { draw } from '../src/actions/draw.js'
import { discardItem, revealItem } from '../src/actions/player.js'
import { initiateUndo } from '../src/actions/undo.js'
import { drawResolvingVillage } from '../src/actions/village-reward.js'
import { ownCityPieces } from '../src/city-founding.js'
import { openChoices } from '../src/computer/candidates.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import type { BoardPiece } from '../src/board.js'
import { describeError } from '../src/errors.js'
import { unwrap } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState, Playerhand } from '../src/state.js'
import { mapTokensOf } from '../src/zheng-he.js'
import { figureMovementOptions } from '../src/movement.js'
import { cardMoveFigureChoices, cardMoveSources } from '../src/card-movement.js'
import { galileoFiguresAt, galileoSources } from '../src/galileo.js'
import { steamPowerFiguresAt } from '../src/steam-power.js'
import { turnStatus } from '../src/turn.js'

import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

function put(state: GameState, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId: CASH1981,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
}

const me = (state: GameState): Playerhand => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no player')
  return found
}

function withTopCard(state: GameState, sheet: 'HUTS', name: string): GameState {
  const index = state.items.findIndex((item) => item.sheetName === sheet && item.kind === 'hut' && item.name === name)
  if (index < 0) throw new Error(`no ${sheet} ${name} in the deck`)
  const items = [...state.items]
  const [card] = items.splice(index, 1)
  items.splice(items.findIndex((item) => item.sheetName === sheet), 0, card as (typeof items)[number])
  return { ...state, items }
}

/** The village deck's next card is the one with this name. */
function withTopVillage(state: GameState, name: string): GameState {
  const index = state.items.findIndex((item) => item.sheetName === 'VILLAGES' && item.kind === 'village' && item.name === name)
  if (index < 0) throw new Error(`no village ${name} in the deck`)
  const items = [...state.items]
  const [card] = items.splice(index, 1)
  const first = items.findIndex((item) => item.sheetName === 'VILLAGES')
  items.splice(first, 0, card as (typeof items)[number])
  return { ...state, items }
}

function scene(village: string, token = 'resources/village'): { state: GameState; armyId: string } {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  const game: GameState = {
    ...base,
    players: base.players.map((player, index) => ({ ...player, color: colours[index] ?? 'Yellow', stats: { ...player.stats, mvmt: '3', stacking: 2 } })),
  }
  // An army draws a village by moving onto it only as the Zulu: every other civ must fight for it (ruling 113)
  const drawers: GameState = token === 'resources/village'
    ? { ...game, players: game.players.map((player) => (player.playerId === CASH1981 ? { ...player, civilization: { kind: 'civ', name: 'Zulu' } as unknown as Playerhand['civilization'] } : player)) }
    : game
  const placed = put(put(put(drawers, 'tiles/tile05', 0, 0), 'figures/redarmy', 3, 2), token, 3, 1)
  const army = placed.board.pieces.find((piece) => piece.category === 'figure') as BoardPiece
  return { state: token === 'resources/hut' ? withTopCard(placed, 'HUTS', village) : withTopVillage(placed, village), armyId: army.id }
}

const collect = (state: GameState, armyId: string): GameState =>
  unwrap(travelFigureCollecting(state, { playerId: CASH1981, pieceId: armyId, column: 3, row: 1, collectToken: true }))

describe('Native Art (Fame and Fortune p. 7)', () => {
  it.each([
    ['HUTS', 'resources/hut', 'Native Art (3)', 3],
    ['VILLAGES', 'resources/village', 'Native Art (6)', 6],
  ] as const)('%s immediately reveals, discards and pays for the collected token', (sheet, asset, name, amount) => {
    const { state, armyId } = scene(name, asset)
    const moved = collect(state, armyId)
    expect(me(moved).stats.culture).toBe(me(state).stats.culture + amount)
    expect(findPlayer(moved, KARANDRAS1)?.stats.culture).toBe(findPlayer(state, KARANDRAS1)?.stats.culture)
    expect(me(moved).items).toEqual(me(state).items)
    expect(moved.board.pieces.some((piece) => piece.assetId === asset)).toBe(false)
    expect(moved.discardedItems.filter((item) => item.sheetName === sheet)).toEqual([
      expect.objectContaining({ name, ownerId: CASH1981 }),
    ])
    expect(moved.board.history.at(-1)?.logLength).toBe(moved.log.length)
    expect(undoLastBoardChange(moved, CASH1981).ok).toBe(false)
  })

  it.each([
    ['HUTS', 'Native Art (3)', 3],
    ['VILLAGES', 'Native Art (6)', 6],
  ] as const)('resolves a loose %s draw and leaves unrelated cards private', (sheetName, name, amount) => {
    const base = withTopCard(firstCivGame(), 'HUTS', 'Wheat')
    const held = unwrap(draw(base, { playerId: CASH1981, sheetName: 'HUTS' }))
    const state = sheetName === 'HUTS' ? withTopCard(held, sheetName, name) : withTopVillage(held, name)
    const done = unwrap(drawResolvingVillage(state, { playerId: CASH1981, sheetName }))
    expect(me(done).stats.culture).toBe(me(state).stats.culture + amount)
    expect(me(done).items).toEqual(me(held).items)
    const publicLines = toPlayerView(done, KARANDRAS1).log.map((entry) => entry.publicLog).join(' ')
    expect(publicLines).toContain(name)
    expect(publicLines).toContain(`gained ${amount} (${me(done).stats.culture}) culture`)
    expect(publicLines).not.toContain('Wheat')
    const drawLine = done.log.find((line) => line.item?.id === done.discardedItems.at(-1)?.id && line.logType === 'ITEM')
    expect(drawLine?.superseded).toBe(true)
    expect(initiateUndo(done, { playerId: CASH1981, logId: drawLine?.id ?? '' }).ok).toBe(false)
  })

  it('removes the selected token on a manual draw and refuses a retry for that piece', () => {
    const { state } = scene('Native Art (3)', 'resources/hut')
    const fromPieceId = mapTokensOf(state.board)[0]?.piece.id ?? ''
    const input = { playerId: CASH1981, sheetName: 'HUTS' as const, fromPieceId }
    const done = unwrap(drawResolvingVillage(state, input))
    expect(me(done).stats.culture).toBe(me(state).stats.culture + 3)
    expect(mapTokensOf(done.board)).toHaveLength(0)
    expect(drawResolvingVillage(done, input).ok).toBe(false)
    expect(undoLastBoardChange(done, CASH1981).ok).toBe(false)
  })

  const inArea = (state: GameState, id: string): boolean => state.board.pieces.some((piece) => piece.id === id)

  it('takes a token off the area when an older card with no linked token is discarded', () => {
    const held = unwrap(draw(withTopVillage(firstCivGame(), 'Native Art (6)'), { playerId: CASH1981, sheetName: 'VILLAGES' }))
    const { state, piece } = withPieceInArea(held, 'resources/village')
    const done = unwrap(discardItem(state, { playerId: CASH1981, sheetName: 'VILLAGES', name: 'Native Art (6)' }))
    expect(inArea(done, piece.id)).toBe(false)
  })

  it('takes a token dragged to the area when its card is drawn and spent, but not one another card holds', () => {
    const dragged = withPieceInArea(withTopCard(firstCivGame(), 'HUTS', 'Native Art (3)'), 'resources/hut')
    expect(inArea(unwrap(drawResolvingVillage(dragged.state, { playerId: CASH1981, sheetName: 'HUTS' })), dragged.piece.id)).toBe(false)

    const first = unwrap(draw(withTopCard(firstCivGame(), 'HUTS', 'Wheat'), { playerId: CASH1981, sheetName: 'HUTS' }))
    const kept = withPieceInArea(withTopCard(first, 'HUTS', 'Native Art (3)'), 'resources/hut')
    expect(inArea(unwrap(drawResolvingVillage(kept.state, { playerId: CASH1981, sheetName: 'HUTS' })), kept.piece.id)).toBe(true)
  })

  it('keeps a token removed by hand off the board once an older card is discarded', () => {
    const { state } = scene('Native Art (3)', 'resources/hut')
    const pieceId = mapTokensOf(state.board)[0]?.piece.id ?? ''
    const held = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    const card = me(held).items.at(-1)!
    const linked: GameState = { ...held, tokenCollections: [{ historyId: 'old', pieceId, itemId: card.id, playerId: CASH1981, square: 'D2', under: null }] }
    const removed = unwrap(removePiece(linked, { playerId: CASH1981, pieceId }))
    const done = unwrap(discardItem(removed, { playerId: CASH1981, sheetName: 'HUTS', name: 'Native Art (3)' }))
    expect(undoLastBoardChange(done, CASH1981).ok).toBe(false)
  })

  it('keeps a removed token Zheng He had looked under off the board after a loose draw', () => {
    const { state } = scene('Native Art (3)', 'resources/hut')
    const pieceId = mapTokensOf(state.board)[0]?.piece.id ?? ''
    const card = state.items.find((item) => item.kind === 'hut' && item.name === 'Native Art (3)')!
    const bound: GameState = {
      ...state,
      items: state.items.filter((item) => item !== card),
      underTokens: [{ pieceId, item: card as HutItem, square: 'D2' }],
    }
    const removed = unwrap(removePiece(bound, { playerId: CASH1981, pieceId }))
    const done = unwrap(drawResolvingVillage(removed, { playerId: CASH1981, sheetName: 'HUTS' }))
    expect(me(done).stats.culture).toBe(me(state).stats.culture + 3)
    expect(undoLastBoardChange(done, CASH1981).ok).toBe(false)
  })

  it('pays once on Discard for an older hand, even if the player revealed the card first', () => {
    const state = withTopVillage(firstCivGame(), 'Native Art (6)')
    const input = { playerId: CASH1981, sheetName: 'VILLAGES' as const, name: 'Native Art (6)' }
    const held = unwrap(draw(state, input))
    const shown = unwrap(revealItem(held, input))
    expect(me(shown).stats.culture).toBe(me(state).stats.culture)
    const done = unwrap(discardItem(shown, input))
    expect(me(done).stats.culture).toBe(me(state).stats.culture + 6)
    expect(discardItem(done, input).ok).toBe(false)
    for (const line of done.log.filter((entry) => entry.item?.id === me(held).items[0]?.id)) {
      expect(initiateUndo(done, { playerId: CASH1981, logId: line.id }).ok).toBe(false)
    }
  })
})

describe('a village that is a city-state', () => {
  it('puts the city-state where the village was, under the army, and takes the village token and card away', () => {
    const { state, armyId } = scene('City-state')
    const moved = collect(state, armyId)
    const pieces = moved.board.pieces
    const cityState = pieces.find((piece) => piece.category === 'citystate')
    expect(cityState).toBeDefined()
    // Nothing is left of the village: no token on the map or in the area, no card in the hand
    expect(mapTokensOf(moved.board)).toHaveLength(0)
    expect(pieces.some((piece) => piece.assetId === 'resources/village')).toBe(false)
    expect(me(moved).items.some((item) => item.sheetName === 'VILLAGES')).toBe(false)
    expect(moved.discardedItems.some((item) => item.sheetName === 'VILLAGES')).toBe(true)
    expect(moved.discardedItems.some((item) => item.sheetName === 'CITY_STATES')).toBe(true)
    // Centred on the village's square and lying below the army
    const army = pieces.find((piece) => piece.id === armyId) as BoardPiece
    expect(pieces.indexOf(cityState as BoardPiece)).toBeLessThan(pieces.indexOf(army))
    expect(Math.abs((cityState as BoardPiece).x + (cityState as BoardPiece).width / 2 - 3.5 * SQUARE_SIZE)).toBeLessThanOrEqual(1)
    // Every move is in the public log
    const lines = moved.log.map((line) => line.publicLog)
    expect(lines.some((line) => line.includes('drew a city-state from the village on D2'))).toBe(true)
    expect(lines.some((line) => line.includes('removed the village token on D2'))).toBe(true)
    expect(moved.board.history.at(-1)?.logLength).toBe(moved.log.length)
  })

  it('is final: the board Undo refuses, since the player has seen the card', () => {
    const { state, armyId } = scene('City-state')
    const result = undoLastBoardChange(collect(state, armyId), CASH1981)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(describeError(result.error)).toContain('card')
  })
})

describe('a village that is a Great Person', () => {
  it('draws a Great Person as the system does and keeps the village card out of the hand', () => {
    const { state, armyId } = scene('Great person')
    const moved = collect(state, armyId)
    const greatPersons = me(moved).items.filter((item) => item.sheetName === 'GREAT_PERSON')
    // One card, or a choice between several (Organized Religion, the Greeks), exactly as a Great Person space draws
    expect(greatPersons.length).toBeGreaterThanOrEqual(1)
    expect(me(moved).items.some((item) => item.sheetName === 'VILLAGES')).toBe(false)
    expect(mapTokensOf(moved.board)).toHaveLength(0)
    expect(moved.board.pieces.some((piece) => piece.assetId === 'resources/village')).toBe(false)
    expect(moved.log.some((line) => line.publicLog.includes('drew a great person from the village on D2'))).toBe(true)
    expect(moved.log.some((line) => line.publicLog.includes('removed the village token on D2'))).toBe(true)
    expect(moved.board.history.at(-1)?.logLength).toBe(moved.log.length)
  })

  it('never shows the Great Person card to the other players', () => {
    const { state, armyId } = scene('Great person')
    const moved = collect(state, armyId)
    const card = me(moved).items.find((item) => item.sheetName === 'GREAT_PERSON')
    expect(JSON.stringify(toPlayerView(moved, KARANDRAS1))).not.toContain(card?.id ?? 'x')
    expect(JSON.stringify(moved.log.filter((line) => line.playerId !== CASH1981).map((line) => line.publicLog))).not.toContain(card?.id ?? 'x')
  })

  it('is final: the board Undo refuses', () => {
    const { state, armyId } = scene('Great person')
    expect(undoLastBoardChange(collect(state, armyId), CASH1981).ok).toBe(false)
  })
})

describe('any other village', () => {
  it('still goes into the hand with its token in the area', () => {
    const { state, armyId } = scene('Iron')
    const moved = collect(state, armyId)
    expect(me(moved).items.some((item) => item.sheetName === 'VILLAGES')).toBe(true)
    expect(moved.board.pieces.some((piece) => piece.assetId === 'resources/village')).toBe(true)
    expect(moved.board.pieces.some((piece) => piece.category === 'citystate')).toBe(false)
  })
})

describe('a hut that is a city-state', () => {
  it('places the city-state like a village does', () => {
    const { state, armyId } = scene('City-state', 'resources/hut')
    const moved = collect(state, armyId)
    expect(moved.board.pieces.some((piece) => piece.category === 'citystate')).toBe(true)
    expect(me(moved).items.some((item) => item.sheetName === 'HUTS')).toBe(false)
  })
})

describe('Friendly Barbarians (a hut)', () => {
  const found = () => {
    const { state, armyId } = scene('Friendly Barbarian', 'resources/hut')
    const moved = collect(state, armyId)
    return { moved, armyId }
  }
  const claim = (state: GameState, choice: string) => {
    const offer = state.barbarianOffers?.[0]
    if (offer === undefined) throw new Error('no offer')
    return performAssistedAction(state, { playerId: CASH1981, action: 'claimBarbarian', requestId: `r-${choice}`, payload: { offerId: offer.id, choice } })
  }

  it('is taken as an army by a computer that has its cities, and as either before that', () => {
    const offered = (state: GameState): readonly unknown[] =>
      openChoices(state, me(state)).map((move) => (move.kind === 'action' ? (move.payload as { readonly choice: string }).choice : move.kind))
    const { moved } = found()
    expect(offered(moved)).toContain('scout')
    const settled = put(put(put(moved, 'cities/redcapital2', 1, 1), 'cities/redcity2', 1, 3), 'cities/redmetropolis2', 3, 3)
    expect(ownCityPieces(settled, me(settled))).toHaveLength(3)
    expect(offered(settled)).toContain('army')
    expect(offered(settled)).not.toContain('scout')
  })

  it('opens an offer, discards the hut card and removes the token, and says so publicly', () => {
    const { moved } = found()
    expect(moved.barbarianOffers).toHaveLength(1)
    expect(me(moved).items.some((item) => item.sheetName === 'HUTS')).toBe(false)
    expect(mapTokensOf(moved.board)).toHaveLength(0)
    expect(moved.log.some((line) => line.publicLog.includes('found Friendly Barbarians in the hut on D2'))).toBe(true)
    expect(toPlayerView(moved, KARANDRAS1).you?.barbarianOffers).toEqual([])
    expect(toPlayerView(moved, CASH1981).you?.barbarianOffers).toHaveLength(1)
  })

  it('gives a free army on the hut square, and undo takes it off and reopens the offer', () => {
    const { moved } = found()
    const taken = unwrap(claim(moved, 'army'))
    expect(taken.barbarianOffers).toHaveLength(0)
    const armies = taken.board.pieces.filter((piece) => piece.assetId.endsWith('army') && piece.category === 'figure')
    expect(armies).toHaveLength(2)
    const record = taken.assistedActions.at(-1)
    // The board Undo cannot take the figure alone
    expect(undoLastBoardChange(taken, CASH1981).ok).toBe(false)
    const undone = unwrap(reverseAssistedAction(taken, record?.id ?? '', undefined, false))
    expect(undone.board.pieces.filter((piece) => piece.assetId.endsWith('army') && piece.category === 'figure')).toHaveLength(1)
    expect(undone.barbarianOffers).toHaveLength(1)
  })

  it('refuses a figure when the stacking limit is full, and offers a unit instead', () => {
    const { moved } = found()
    // The army stands on D3 and the hut lay on D2: fill D2 with two more armies (limit 2 in this game)
    const full = put(put(moved, 'figures/redarmy', 3, 1), 'figures/redscout', 3, 1)
    const view = toPlayerView(full, CASH1981).you?.barbarianOffers[0]
    expect(view?.choices.find((choice) => choice.choice === 'army')?.blocked).toContain('stacking limit')
    expect(claim(full, 'scout').ok).toBe(false)
    const unit = unwrap(claim(full, 'infantry'))
    expect(me(unit).items.some((item) => item.sheetName === 'INFANTRY')).toBe(true)
    expect(unit.barbarianOffers).toHaveLength(0)
  })

  it('gives a free unit card, and undo puts the card back', () => {
    const { moved } = found()
    const taken = unwrap(claim(moved, 'mounted'))
    expect(taken.log.some((line) => line.publicLog.includes('took a free mounted unit'))).toBe(true)
    const undone = unwrap(reverseAssistedAction(taken, taken.assistedActions.at(-1)?.id ?? '', undefined, false))
    expect(undone.barbarianOffers).toHaveLength(1)
    expect(me(undone).items.some((item) => item.sheetName === 'MOUNTED')).toBe(false)
    // The card returns with a fresh item number, so the number in the public draw line names nobody's later card
    const drawnId = taken.assistedActions.at(-1)?.effect.kind === 'barbarianClaim' ? taken.assistedActions.at(-1)?.effect : undefined
    const itemId = drawnId?.kind === 'barbarianClaim' ? drawnId.unit?.card.itemId : undefined
    const before = me(taken).items.find((item) => item.id === itemId)
    const back = undone.items.find((item) => item.id === itemId)
    expect(back).toBeDefined()
    expect(back?.itemNumber).not.toBe(before?.itemNumber)
  })

  it('offers no free figure on the centre of a city', () => {
    const { moved } = found()
    const city = put(moved, 'cities/redcity2', 3, 1)
    const view = toPlayerView(city, CASH1981).you?.barbarianOffers[0]
    expect(view?.choices.find((choice) => choice.choice === 'army')?.blocked).toContain('centre of a city')
    expect(view?.choices.find((choice) => choice.choice === 'scout')?.blocked).toContain('centre of a city')
    expect(view?.choices.find((choice) => choice.choice === 'infantry')?.blocked).toBeNull()
    expect(claim(city, 'army').ok).toBe(false)
  })

  it('does not give aircraft without Flight', () => {
    const { moved } = found()
    expect(claim(moved, 'aircraft').ok).toBe(false)
  })
})

describe('a Great Person village with a choice (Greeks)', () => {
  it('takes the marker of the card the player keeps', () => {
    const { state } = scene('Great person')
    const greeks: GameState = {
      ...state,
      players: state.players.map((player) =>
        player.playerId === CASH1981 ? { ...player, civilization: { kind: 'civ', name: 'Greeks' } as unknown as Playerhand['civilization'] } : player,
      ),
    }
    // The Greeks' army cannot draw it by moving: the village is drawn from its token
    const fromPieceId = mapTokensOf(greeks.board)[0]?.piece.id ?? ''
    const moved = unwrap(drawResolvingVillage(greeks, { playerId: CASH1981, sheetName: 'VILLAGES', fromPieceId }))
    const reward = me(moved).pendingRewards[0]
    expect(reward?.candidateIds.length).toBeGreaterThanOrEqual(2)
    // The id is transport-safe (the server's REQUEST_ID) whatever the square says
    expect(reward?.id).toMatch(/^[A-Za-z0-9._:-]{1,64}$/)
    const before = moved.board.pieces.length
    const kept = unwrap(
      performAssistedAction(moved, {
        playerId: CASH1981,
        action: 'chooseReward',
        requestId: 'keep-1',
        payload: { rewardId: reward?.id ?? '', itemId: reward?.candidateIds[0] ?? '' },
      }),
    )
    expect(me(kept).pendingRewards).toHaveLength(0)
    // The Great Person marker was taken into the area
    expect(kept.board.pieces.length).toBe(before + 1)
    // No assisted action owns that marker: the board Undo must not take it off and leave the card in the hand
    expect(undoLastBoardChange(kept, CASH1981).ok).toBe(false)
  })
})

// Official FAQ: a figure gained from the barbarian hut cannot move until the next turn
describe('a figure from Friendly Barbarians', () => {
  const taken = (choice: 'army' | 'scout') => {
    const { state, armyId } = scene('Friendly Barbarian', 'resources/hut')
    const moved = collect(state, armyId)
    const offer = moved.barbarianOffers?.[0]
    const claimed = unwrap(performAssistedAction(moved, { playerId: CASH1981, action: 'claimBarbarian', requestId: 'take', payload: { offerId: offer?.id ?? '', choice } }))
    const figure = claimed.board.pieces.at(-1) as BoardPiece
    return { claimed, figure }
  }
  const turn = (state: GameState) => turnStatus(state).currentTurn
  const optionsOf = (state: GameState, figure: BoardPiece, turnNumber: number) =>
    figureMovementOptions(state.board, { ...me(state), stackingLimit: 2 }, figure, turnNumber)

  it.each(['army', 'scout'] as const)('cannot travel or explore with the new %s this turn, and can the next', (choice) => {
    const { claimed, figure } = taken(choice)
    expect(figure.movement).toEqual({ turn: turn(claimed), used: 0, locked: true, reason: 'barbarian' })
    expect(optionsOf(claimed, figure, turn(claimed))).toMatchObject({ destinations: [], explore: [] })
    const refused = travelFigure(claimed, { playerId: CASH1981, pieceId: figure.id, column: 2, row: 1 })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(describeError(refused.error)).toContain('cannot move until the next turn')
    expect(optionsOf(claimed, figure, turn(claimed) + 1)?.destinations.length).toBeGreaterThan(0)
  })

  it('may be moved by a movement card, but not by Galileo, Steam Power or Hannibal', () => {
    const { claimed, figure } = taken('army')
    const cell = { column: 3, row: 1 }
    const board = claimed.board
    expect(cardMoveFigureChoices(board, me(claimed), cell, turn(claimed), 'one').map((p) => p.id)).toContain(figure.id)
    expect(cardMoveFigureChoices(board, me(claimed), cell, turn(claimed), 'hannibal').map((p) => p.id)).not.toContain(figure.id)
    // Hannibal may still move the army that walked there, so the square stays a source for him
    expect(cardMoveSources(board, me(claimed), turn(claimed), 'hannibal')).toContainEqual(cell)
    expect(galileoFiguresAt(board, me(claimed), cell).map((p) => p.id)).toContain(figure.id)
    expect(galileoSources(board, me(claimed), turn(claimed))).not.toContainEqual(cell)
    expect(steamPowerFiguresAt(board, me(claimed), cell, turn(claimed))).toEqual([])
    expect(steamPowerFiguresAt(board, me(claimed), cell, turn(claimed) + 1).length).toBeGreaterThan(0)
  })

  it('may move at once when the hut was not found on the move, as with a Zulu city', () => {
    const { state, armyId } = scene('Friendly Barbarian', 'resources/hut')
    const moved = collect(state, armyId)
    const offers = (moved.barbarianOffers ?? []).map(({ lockedTurn: _lockedTurn, ...offer }) => offer)
    const claimed = unwrap(performAssistedAction({ ...moved, barbarianOffers: offers }, { playerId: CASH1981, action: 'claimBarbarian', requestId: 'take', payload: { offerId: offers[0]?.id ?? '', choice: 'army' } }))
    expect(claimed.board.pieces.at(-1)?.movement).toBeUndefined()
  })
})

describe('declining Friendly Barbarians', () => {
  it('closes the offer without giving anything, and undo reopens it', () => {
    const { state, armyId } = scene('Friendly Barbarian', 'resources/hut')
    const moved = collect(state, armyId)
    const offer = moved.barbarianOffers?.[0]
    const declined = unwrap(performAssistedAction(moved, { playerId: CASH1981, action: 'claimBarbarian', requestId: 'no', payload: { offerId: offer?.id ?? '', choice: 'none' } }))
    expect(declined.barbarianOffers).toHaveLength(0)
    expect(declined.board.pieces.length).toBe(moved.board.pieces.length)
    const undone = unwrap(reverseAssistedAction(declined, declined.assistedActions.at(-1)?.id ?? '', undefined, false))
    expect(undone.barbarianOffers).toHaveLength(1)
  })

  it('does not let the board Undo restore a figure after the claim was undone', () => {
    const { state, armyId } = scene('Friendly Barbarian', 'resources/hut')
    const moved = collect(state, armyId)
    const offer = moved.barbarianOffers?.[0]
    const taken = unwrap(performAssistedAction(moved, { playerId: CASH1981, action: 'claimBarbarian', requestId: 'a', payload: { offerId: offer?.id ?? '', choice: 'army' } }))
    const undone = unwrap(reverseAssistedAction(taken, taken.assistedActions.at(-1)?.id ?? '', undefined, false))
    const armies = (s: GameState) => s.board.pieces.filter((piece) => piece.category === 'figure' && piece.assetId.endsWith('army')).length
    const result = undoLastBoardChange(undone, CASH1981)
    if (result.ok) expect(armies(result.value)).toBe(armies(undone))
  })
})

describe('the Draw button for villages', () => {
  it('draws a Great Person at once for a Great person village, and says so in the log', () => {
    const { state } = scene('Great person')
    const drawn = unwrap(drawResolvingVillage(state, { playerId: CASH1981, sheetName: 'VILLAGES', confirmedOutOfTurn: true }))
    expect(me(drawn).items.some((item) => item.sheetName === 'VILLAGES')).toBe(false)
    expect(me(drawn).items.some((item) => item.sheetName === 'GREAT_PERSON')).toBe(true)
    expect(drawn.log.some((line) => line.publicLog.includes('drew a great person from a village'))).toBe(true)
  })

  it('does not let the board Undo take the marker off and leave the card in the hand', () => {
    const { state } = scene('Great person')
    const drawn = unwrap(drawResolvingVillage(state, { playerId: CASH1981, sheetName: 'VILLAGES', confirmedOutOfTurn: true }))
    const result = undoLastBoardChange(drawn, CASH1981)
    expect(result.ok).toBe(false)
  })

  it('leaves any other village in the hand', () => {
    const { state } = scene('Iron')
    const drawn = unwrap(drawResolvingVillage(state, { playerId: CASH1981, sheetName: 'VILLAGES', confirmedOutOfTurn: true }))
    expect(me(drawn).items.some((item) => item.sheetName === 'VILLAGES')).toBe(true)
  })
})
