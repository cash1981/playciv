/**
 * Roaming Horde (culture event, level II, Movement; #352): the player picks an army or a city of another player within four
 * squares (no diagonals) of a village token or revealed village icon on the map, and rank II barbarians attack it at once. The
 * player of the card plays the barbarians; the target places first, except against a walled city. Killing is by hand as in any
 * battle; Code of Laws is the target's only.
 */

import { describe, expect, it } from 'vitest'

import {
  endBattleAction,
  endBattleTurn,
  initiateBattle,
  killArenaUnit,
  moveArenaUnit,
  placeUnitInArena,
} from '../src/actions/arena.js'
import { placePiece, removePiece, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { discardBarbarians, draw, drawBarbarians, drawUnitsForBattle, undoDiscardBarbarians } from '../src/actions/draw.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { withdrawFromGame } from '../src/actions/game.js'
import { applyCancellation } from '../src/cancellation.js'
import { performAssistedAction, reverseAssistedAction } from '../src/assisted.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { cityCenterCells, mapCellOf } from '../src/blockade.js'
import { collectMapToken } from '../src/actions/collect-token.js'
import { seedTileTokens } from '../src/actions/tile-tokens.js'
import { hordeVillageCells } from '../src/culture-horde.js'
import { mapTokensOf } from '../src/zheng-he.js'
import { squareLabel } from '../src/build-options.js'
import { cityDefenceOf } from '../src/city-defence.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { findPlayer, toPlayerView } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as RED, CHUL, ITCHI, KARANDRAS1 as BLUE, firstCivGame } from './fixture.js'

const HORDE = 'Roaming Horde'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return {
    ...base,
    players: base.players.map((candidate, index) => ({
      ...candidate,
      color: colours[index] ?? 'Yellow',
      stats: { ...candidate.stats, mvmt: '8', stacking: 4 },
    })),
  }
}

function place(state: GameState, assetId: string, column: number, row: number, playerId = RED): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(
    placePiece(coverMap(state), {
      playerId,
      assetId,
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
      y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
    }),
  )
}

/** Blue's Start of Turn, Trade and City Management are done: Movement is open, where the card is played. */
const inMovement = (state: GameState): GameState => unwrap(markPhasesDone(state, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' }))

/** Red's army on D2 (column 3, row 1) and a village token on G2: three squares apart. Blue plays the card. */
function scene(): GameState {
  return inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 6, 1))
}

const blue = (state: GameState): Playerhand => {
  const found = findPlayer(state, BLUE)
  if (found === undefined) throw new Error('no Blue')
  return found
}

/** The card in Blue's hand and its own view of it. */
const held = (state: GameState) => {
  const card = withCardInHand(state, HORDE, BLUE)
  const view = playableCardsOf(card.state, blue(card.state)).find((candidate) => candidate.itemId === card.itemId)
  if (view === undefined) throw new Error('the card is not listed')
  return { ...card, view }
}

const squaresOf = (state: GameState) => held(state).view.horde?.squares ?? []

type Pick = { column: number; row: number; ownerId: string; kind: 'army' | 'city' }
const army = (column: number, row: number, ownerId = RED): Pick => ({ column, row, ownerId, kind: 'army' })
const city = (column: number, row: number, ownerId = RED): Pick => ({ column, row, ownerId, kind: 'city' })

const play = (state: GameState, itemId: string, horde?: Pick, extra: Record<string, unknown> = {}, requestId = 'req-1') =>
  performAssistedAction(state, {
    playerId: BLUE,
    action: 'playCard',
    requestId,
    at: '2026-12-11T10:00:00.000Z',
    payload: { itemId, targets: [], ...(horde === undefined ? {} : { horde }), ...extra },
  })

const reason = (result: ReturnType<typeof play>): string => {
  const error = unwrapErr(result)
  return 'reason' in error ? String(error.reason) : JSON.stringify(error)
}

/** Blue plays the card on Red's army on D2 in the standard scene. */
function playedScene(pick: Pick = army(3, 1)) {
  const card = held(scene())
  return { ...card, before: card.state, played: unwrap(play(card.state, card.itemId, pick)) }
}

const barbariansOf = (state: GameState, playerId = BLUE) => findPlayer(state, playerId)?.barbarians ?? []

describe('the squares Roaming Horde lists', () => {
  it('lists an army of another player within four squares of a village token, with its owner and distance', () => {
    const view = held(scene()).view
    expect(view.horde?.range).toBe(4)
    expect(view.horde?.squares).toEqual([
      {
        column: 3, row: 1, label: 'D2', distance: 3,
        targets: [{ kind: 'army', ownerId: RED, ownerName: 'cash1981', label: "cash1981's army" }],
      },
    ])
    expect(view.status).toBe('ready')
    expect(view.automatic).toContain('rank II barbarians')
  })

  it('counts exactly four squares in and five squares out, and no diagonals', () => {
    // The army is on D2; a village on H2 is 4 squares away, on I2 5
    expect(squaresOf(inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 7, 1))).map((square) => square.distance)).toEqual([4])
    expect(squaresOf(inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 8, 1)))).toEqual([])
    // A village on G3 is 3 along the row and 1 along the column: 4. On H3 it is 5, although a king's move would make it 4
    expect(squaresOf(inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 6, 2))).map((square) => square.distance)).toEqual([4])
    expect(squaresOf(inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 7, 2)))).toEqual([])
  })

  it('measures from the nearest village, and a village on the target square itself counts', () => {
    const state = place(place(scene(), 'resources/village', 3, 1), 'resources/village', 9, 9)
    expect(squaresOf(state).map((square) => square.distance)).toEqual([0])
  })

  it('does not list a square when no village is on the map, and says so', () => {
    const state = inMovement(place(game(), 'figures/redarmy', 3, 1))
    const view = held(state).view
    expect(view.horde?.squares).toEqual([])
    expect(view.status).toBe('unavailable')
    expect(view.reason).toContain('No village token or revealed village icon is on the map')
  })

  it('says how far it reaches when armies and villages exist but none is within four squares', () => {
    const view = held(inMovement(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 9, 1))).view
    expect(view.status).toBe('unavailable')
    expect(view.reason).toContain('within 4 squares (no diagonals)')
  })

  it('treats a village icon with a building, a wonder or a Great Person on it as not revealed, and a figure on it as revealed', () => {
    for (const [what, assetId] of [
      ['a building', 'buildings/market'],
      ['a wonder', 'wonders/pyramids'],
      ['a Great Person marker', 'great people/builder'],
    ] as const) {
      const covered = place(scene(), assetId, 6, 1)
      expect(squaresOf(covered), what).toEqual([])
    }
    // Another village still in reach keeps the card playable; only the covered one stops counting
    const twoVillages = place(place(scene(), 'buildings/market', 6, 1), 'resources/village', 7, 1)
    expect(squaresOf(twoVillages).map((square) => square.label)).toEqual(['D2'])
    // A figure on the village does not matter, and an army standing on it is itself a target
    const figureOnIt = place(scene(), 'figures/bluescout', 6, 1, BLUE)
    expect(squaresOf(figureOnIt).map((square) => square.label)).toEqual(['D2'])
    const armyOnIt = place(inMovement(place(game(), 'resources/village', 6, 1)), 'figures/redarmy', 6, 1)
    expect(squaresOf(armyOnIt).map((square) => square.label)).toEqual(['G2'])
  })

  it('lists a group of armies as one target, and never a scout or a Great Person', () => {
    const group = place(place(scene(), 'figures/redarmy', 3, 1), 'figures/redarmy', 3, 1)
    expect(squaresOf(group)).toHaveLength(1)
    expect(squaresOf(group)[0]?.targets).toHaveLength(1)
    // Scouts alone offer nothing
    const scouts = inMovement(place(place(game(), 'figures/redscout', 3, 1), 'resources/village', 6, 1))
    expect(squaresOf(scouts)).toEqual([])
    // A square with armies and scouts offers the armies only
    const mixed = place(scene(), 'figures/redscout', 3, 1)
    expect(squaresOf(mixed)[0]?.targets.map((target) => target.kind)).toEqual(['army'])
    // A Great Person marker is no target
    const person = inMovement(place(place(game(), 'great people/builder', 3, 1), 'resources/village', 6, 1))
    expect(squaresOf(person)).toEqual([])
  })

  it('lists a city of another player on its centre squares, within four squares of a village', () => {
    const state = inMovement(place(place(game(), 'cities/redcity2', 3, 1), 'resources/village', 6, 1))
    const squares = squaresOf(state)
    expect(squares).toHaveLength(1)
    expect(squares[0]).toMatchObject({ column: 3, row: 1, label: 'D2', distance: 3, targets: [{ kind: 'city', ownerId: RED, label: "cash1981's city" }] })
    // The outskirts are not the city token
    expect(squaresOf(inMovement(place(place(game(), 'cities/redcity2', 3, 4), 'resources/village', 3, 1))).map((square) => square.label)).toEqual(['D5'])
    // A metropolis offers both centre squares that are in range
    const metropolis = inMovement(place(place(game(), 'cities/redmetropolis2', 3, 3), 'resources/village', 7, 3))
    const piece = metropolis.board.pieces.find((candidate) => candidate.category === 'city')
    const centres = cityCenterCells(metropolis.board, piece ?? (() => { throw new Error('no city') })())
    expect(centres).toHaveLength(2)
    const inRange = (centres ?? []).filter((cell) => Math.abs(cell.column - 7) + Math.abs(cell.row - 3) <= 4).map((cell) => cell.column)
    expect(inRange.length).toBeGreaterThan(0)
    expect(squaresOf(metropolis).map((square) => square.column)).toEqual(inRange.sort((a, b) => a - b))
  })

  it('lists the army and the city of one owner on one square apart, and one entry per owner', () => {
    const state = inMovement(place(place(place(place(game(), 'cities/redcity2', 3, 1), 'figures/redarmy', 3, 1), 'figures/greenarmy', 3, 1, ITCHI), 'resources/village', 6, 1))
    const targets = squaresOf(state)[0]?.targets.map((target) => `${target.ownerId}:${target.kind}`).sort()
    expect(targets).toEqual([`${ITCHI}:army`, `${RED}:army`, `${RED}:city`].sort())
  })

  it('never lists the player\'s own armies and cities, nor a city-state', () => {
    const state = inMovement(place(place(place(game(), 'figures/bluearmy', 3, 1, BLUE), 'cities/bluecity2', 3, 3, BLUE), 'resources/village', 6, 1))
    expect(squaresOf(state)).toEqual([])
    // A city-state is nobody's city, however close the village
    const cityState = inMovement(place(place(game(), 'city-states/cs1', 3, 1), 'resources/village', 6, 1))
    expect(cityState.board.pieces.some((piece) => piece.category === 'citystate')).toBe(true)
    expect(squaresOf(cityState)).toEqual([])
  })

  it('does not list the armies of a player who has left the game', () => {
    const state = scene()
    const left = unwrap(withdrawFromGame(state, RED))
    expect(left.players.some((candidate) => candidate.playerId === RED)).toBe(false)
    expect(squaresOf(left)).toEqual([])
  })

  it('lists nothing for any other card', () => {
    const card = withCardInHand(scene(), 'Defection', BLUE)
    expect(playableCardsOf(card.state, blue(card.state)).find((candidate) => candidate.itemId === card.itemId)?.horde).toBeNull()
  })
})

describe('the printed village icons', () => {
  /** tiles/tile04 lies in the first slot: its village icon is on printed row 1, column 1 (the same on the map at rotation 0). */
  const tileScene = () => {
    const base = game()
    const slot = base.board.slots[0]
    if (slot === undefined) throw new Error('no slot')
    const [x, y] = slotOrigin(base.board, slot)
    const laid = unwrap(placePiece(base, { playerId: RED, assetId: 'tiles/tile04', x, y }))
    const tile = laid.board.pieces.find((piece) => piece.assetId === 'tiles/tile04')
    // The token is laid when the tile is explored; the printed icon is on the tile whether it was or not
    return { state: seedTileTokens(laid, tile?.id ?? '', RED), icon: { column: slot.x + 1, row: slot.y + 1 } }
  }
  const tokenOn = (state: GameState) => mapTokensOf(state.board).find((entry) => entry.piece.assetId === 'resources/village')
  const withArmyNear = (state: GameState, icon: { column: number; row: number }): GameState =>
    inMovement(place(state, 'figures/redarmy', icon.column + 2, icon.row + 1))

  it('counts the village token of a laid tile and its printed icon as one square', () => {
    const { state, icon } = tileScene()
    expect(tokenOn(state)).toBeDefined()
    expect(hordeVillageCells(state)).toEqual([icon])
    expect(squaresOf(withArmyNear(state, icon))).toHaveLength(1)
  })

  it('still counts the printed icon after its token has been collected', () => {
    const { state, icon } = tileScene()
    const token = tokenOn(state)
    if (token === undefined) throw new Error('no token')
    const collected = collectMapToken(state, RED, token, { chineseCulture: false })
    if (collected === undefined) throw new Error('the token could not be collected')
    expect(collected.board.pieces.some((piece) => piece.assetId === 'resources/village' && mapCellOfPiece(collected, piece.id) !== null)).toBe(false)
    expect(hordeVillageCells(collected)).toEqual([icon])
    const played = withArmyNear(collected, icon)
    expect(squaresOf(played)).toHaveLength(1)
    const card = held(played)
    expect(unwrap(play(card.state, card.itemId, army(icon.column + 2, icon.row + 1))).battle).not.toBeNull()
  })

  it('follows a turned tile: the icon is on the square the seeded token lies on, collected or not', () => {
    for (const rotation of [90, 180, 270] as const) {
      const base = game()
      const slot = base.board.slots[0]
      if (slot === undefined) throw new Error('no slot')
      const [x, y] = slotOrigin(base.board, slot)
      const laid = unwrap(placePiece(base, { playerId: RED, assetId: 'tiles/tile04', x, y, rotation }))
      const tile = laid.board.pieces.find((piece) => piece.assetId === 'tiles/tile04')
      const seeded = seedTileTokens(laid, tile?.id ?? '', RED)
      const token = tokenOn(seeded)
      if (token === undefined) throw new Error('no token')
      const cell = mapCellOf(seeded.board, token.piece)
      expect(cell, String(rotation)).not.toBeNull()
      expect(hordeVillageCells(seeded), String(rotation)).toEqual([cell])
      const collected = collectMapToken(seeded, RED, token, { chineseCulture: false })
      expect(hordeVillageCells(collected ?? seeded), String(rotation)).toEqual([cell])
    }
  })

  it('does not count an icon with a building, a wonder or a Great Person on it, token or not', () => {
    for (const assetId of ['buildings/market', 'wonders/pyramids', 'great people/builder']) {
      const { state, icon } = tileScene()
      const covered = place(state, assetId, icon.column, icon.row)
      expect(hordeVillageCells(covered), assetId).toEqual([])
      const token = tokenOn(covered)
      const collected = token === undefined ? undefined : collectMapToken(covered, RED, token, { chineseCulture: false })
      expect(hordeVillageCells(collected ?? covered), assetId).toEqual([])
    }
  })

  it('counts no icon on a facedown tile or an empty slot', () => {
    expect(hordeVillageCells(coverMap(game()))).toEqual([])
    expect(hordeVillageCells(game())).toEqual([])
  })
})

describe('when Roaming Horde can be played', () => {
  it('is ready in the player\'s own Movement phase', () => {
    expect(held(scene()).view.status).toBe('ready')
  })

  it('is not playable in Start of Turn, Trade or City Management, and not after Movement', () => {
    const base = place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 6, 1)
    const phases = ['SOT', 'TRADE', 'CM', 'MOVEMENT', 'RESEARCH'] as const
    const expected: Record<string, string> = { SOT: 'wrong-phase', TRADE: 'wrong-phase', CM: 'wrong-phase', MOVEMENT: 'ready', RESEARCH: 'wrong-phase' }
    const done: Record<string, 'SOT' | 'TRADE' | 'CM' | 'MOVEMENT' | undefined> = { SOT: undefined, TRADE: 'SOT', CM: 'TRADE', MOVEMENT: 'CM', RESEARCH: 'MOVEMENT' }
    for (const phase of phases) {
      const upTo = done[phase]
      const state = upTo === undefined ? base : unwrap(markPhasesDone(base, { playerId: BLUE, turnNumber: 1, upToPhase: upTo }))
      expect(held(state).view.status, phase).toBe(expected[phase])
    }
  })

  it('is not playable in another player\'s Movement phase: only the own phase counts', () => {
    // Red is in Movement, Blue is still in Start of Turn
    const state = unwrap(markPhasesDone(place(place(game(), 'figures/redarmy', 3, 1), 'resources/village', 6, 1), { playerId: RED, turnNumber: 1, upToPhase: 'CM' }))
    const view = held(state).view
    expect(view.status).toBe('wrong-phase')
    const refused = reason(play(withCardInHand(state, HORDE, BLUE).state, withCardInHand(state, HORDE, BLUE).itemId, army(3, 1)))
    expect(refused).toContain('start of turn')
  })

  it('is not playable while a battle is on', () => {
    const card = held(scene())
    const opened = unwrap(play(card.state, card.itemId, army(3, 1)))
    const another = withCardInHand(opened, HORDE, BLUE)
    const view = playableCardsOf(another.state, blue(another.state)).find((candidate) => candidate.itemId === another.itemId)
    expect(view?.status).toBe('unavailable')
    expect(view?.reason).toContain('battle')
  })

  it('is not playable while the player holds barbarians, and says to discard them first', () => {
    const state = unwrap(drawBarbarians(scene(), BLUE))
    const view = held(state).view
    expect(view.status).toBe('unavailable')
    expect(view.reason).toContain('Discard your barbarians first')
    const card = withCardInHand(state, HORDE, BLUE)
    expect(reason(play(card.state, card.itemId, army(3, 1)))).toContain('Discard your barbarians first')
    // Once they are discarded the card is ready again
    expect(held(unwrap(discardBarbarians(state, BLUE))).view.status).toBe('ready')
  })

  it('is not playable when the barbarian decks cannot give three units', () => {
    const base = scene()
    const view = held({ ...base, items: base.items.filter((item) => !['INFANTRY', 'ARTILLERY', 'MOUNTED'].includes(item.sheetName)), discardedItems: [] }).view
    expect(view.status).toBe('unavailable')
    expect(view.reason).toContain('No barbarian units are left')
  })
})

describe('playing Roaming Horde on a target', () => {
  it('opens a battle the barbarians attack, rank II, with the target first, and gives the player three barbarians', () => {
    const { played, before } = playedScene()
    expect(played.battle).toMatchObject({
      attacker: { kind: 'barbarians', playerId: BLUE },
      defender: { kind: 'player', playerId: RED },
      turn: 'defender',
      barbarianRank: 2,
      arena: [],
      departedUnits: [],
    })
    expect(played.battle?.defendedCityId).toBeUndefined()
    expect(barbariansOf(played)).toHaveLength(3)
    expect(barbariansOf(played, RED)).toHaveLength(0)
    // The input state is untouched
    expect(before.battle).toBeNull()
    expect(barbariansOf(before)).toHaveLength(0)
  })

  it('discards the card and records the effect, with the target among the targets', () => {
    const { played, itemId } = playedScene()
    expect(blue(played).items.some((item) => item.id === itemId)).toBe(false)
    expect(played.discardedItems.some((item) => item.id === itemId)).toBe(true)
    const record = played.assistedActions.at(-1)
    expect(record?.effect).toMatchObject({
      kind: 'playCard',
      name: HORDE,
      targets: [RED],
      horde: { targetId: RED, kind: 'army', square: { column: 3, row: 1, label: 'D2' }, battleId: played.battle?.id, barbarianIds: barbariansOf(played).map((unit) => unit.id) },
    })
  })

  it('writes one public line naming the owner and the square, and nothing about the units', () => {
    const { played, before } = playedScene()
    const added = played.log.slice(before.log.length)
    const lines = added.map((entry) => entry.publicLog)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain("cash1981's army on D2 is attacked by rank II barbarians")
    expect(lines[0]).toContain('cash1981 places first')
    expect(lines[0]).toContain('played Roaming Horde')
    expect(lines.join('\n')).not.toMatch(/barbarian units/)
    for (const unit of barbariansOf(played)) expect(JSON.stringify(added)).not.toContain(unit.id)
  })

  it('says armies when a group is attacked', () => {
    const card = held(place(scene(), 'figures/redarmy', 3, 1))
    const played = unwrap(play(card.state, card.itemId, army(3, 1)))
    expect(played.log.at(-1)?.publicLog).toContain("cash1981's armies on D2 are attacked by rank II barbarians")
  })

  it('attacks a city: the battle names it, so it adds its defence, and the target places first in an unwalled city', () => {
    const state = inMovement(place(place(game(), 'cities/redcity2', 3, 1), 'resources/village', 6, 1))
    const card = held(state)
    const played = unwrap(play(card.state, card.itemId, city(3, 1)))
    const cityPiece = state.board.pieces.find((piece) => piece.category === 'city')
    expect(played.battle).toMatchObject({ turn: 'defender', defendedCityId: cityPiece?.id, barbarianRank: 2 })
    expect(cityDefenceOf(played, played.battle ?? (() => { throw new Error('no battle') })())?.total).toBe(6)
    expect(played.log.at(-1)?.publicLog).toContain("cash1981's city on D2 is attacked by rank II barbarians")
  })

  it('lets the barbarians open against a walled city, and adds the walls to its defence', () => {
    const state = inMovement(place(place(game(), 'cities/redcitywalled2', 3, 1), 'resources/village', 6, 1))
    const card = held(state)
    const played = unwrap(play(card.state, card.itemId, city(3, 1)))
    expect(played.battle?.turn).toBe('attacker')
    expect(cityDefenceOf(played, played.battle ?? (() => { throw new Error('no battle') })())?.total).toBe(10)
    expect(played.log.at(-1)?.publicLog).toContain('the barbarians place first')
  })

  it('attacks a metropolis on its second centre square, and names that square', () => {
    const state = inMovement(place(place(game(), 'cities/redmetropolis2', 3, 3), 'resources/village', 6, 3))
    const piece = state.board.pieces.find((candidate) => candidate.category === 'city')
    const centres = cityCenterCells(state.board, piece ?? (() => { throw new Error('no city') })()) ?? []
    const second = centres[1]
    if (second === undefined) throw new Error('no second centre')
    const card = held(state)
    expect(squaresOf(state).some((square) => square.column === second.column && square.row === second.row)).toBe(true)
    const played = unwrap(play(card.state, card.itemId, city(second.column, second.row)))
    expect(played.battle?.defendedCityId).toBe(piece?.id)
    expect(played.assistedActions.at(-1)?.effect).toMatchObject({ horde: { kind: 'city', square: { column: second.column, row: second.row } } })
    expect(played.log.at(-1)?.publicLog).toContain(`city on ${squareLabelOf(second)} is attacked`)
  })

  it('attacks the army, not the city, when both stand on one square, and the other way round', () => {
    const state = inMovement(place(place(place(game(), 'cities/redcity2', 3, 1), 'figures/redarmy', 3, 1), 'resources/village', 6, 1))
    const card = held(state)
    const onArmy = unwrap(play(card.state, card.itemId, army(3, 1)))
    expect(onArmy.battle?.defendedCityId).toBeUndefined()
    const onCity = unwrap(play(card.state, card.itemId, city(3, 1)))
    expect(onCity.battle?.defendedCityId).toBeDefined()
  })

  it('lets the player choose between two owners on one square', () => {
    const state = inMovement(place(place(place(game(), 'figures/redarmy', 3, 1), 'figures/greenarmy', 3, 1, ITCHI), 'resources/village', 6, 1))
    const card = held(state)
    const onGreen = unwrap(play(card.state, card.itemId, army(3, 1, ITCHI)))
    expect(onGreen.battle?.defender).toEqual({ kind: 'player', playerId: ITCHI })
    expect(onGreen.assistedActions.at(-1)?.effect).toMatchObject({ targets: [ITCHI] })
    expect(onGreen.log.at(-1)?.publicLog).toContain("Itchi's army on D2")
  })

  it('does not touch the board: no piece moves, no board entry is written', () => {
    const { played, before } = playedScene()
    expect(played.board.pieces).toEqual(before.board.pieces)
    expect(played.board.history).toEqual(before.board.history)
  })
})

describe('what Roaming Horde refuses', () => {
  it('is refused without a chosen target: the card stays in the hand', () => {
    const card = held(scene())
    const refused = unwrapErr(play(card.state, card.itemId, undefined))
    expect(refused.kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(JSON.stringify(refused)).toContain('Choose the army or city on the map')
    expect(blue(card.state).items.some((item) => item.id === card.itemId)).toBe(true)
  })

  it('is refused for a square that is not a target: empty, out of range, own army, scouts only, the wrong owner or kind', () => {
    const state = place(place(place(scene(), 'figures/bluearmy', 4, 1, BLUE), 'figures/redscout', 5, 1), 'figures/greenarmy', 3, 1, ITCHI)
    const card = held(state)
    for (const pick of [army(7, 7), army(4, 1, BLUE), army(5, 1), army(3, 1, CHUL), city(3, 1), army(3, 1, 'nobody')]) {
      expect(reason(play(card.state, card.itemId, pick)), JSON.stringify(pick)).toContain('is not a target of Roaming Horde')
    }
  })

  it('is refused for a target that has moved out of reach since the list was read', () => {
    // A green army in reach keeps the card playable, so the missing red army is what gets refused
    const card = held(place(scene(), 'figures/greenarmy', 5, 2, ITCHI))
    const armyPiece = card.state.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')
    const gone = unwrap(removePiece(card.state, { playerId: RED, pieceId: armyPiece?.id ?? '' }))
    expect(reason(play(gone, card.itemId, army(3, 1)))).toContain('is not a target of Roaming Horde')
  })

  it('is refused when it names a player: the target is on the map, not in the player list', () => {
    const card = held(scene())
    expect(reason(play(card.state, card.itemId, army(3, 1), { targets: [RED] }))).toContain('names no player')
  })

  it('is refused for another card sent with a horde payload', () => {
    const card = withCardInHand(place(scene(), 'figures/bluearmy', 0, 1, BLUE), 'Defection', BLUE)
    expect(reason(play(card.state, card.itemId, army(3, 1), { defection: { column: 3, row: 1, pieceIds: [] } }))).toContain('does not attack a target on the map')
  })

  it('is refused while a battle is on or barbarians are held, also when sent directly', () => {
    const card = held(scene())
    const opened = unwrap(play(card.state, card.itemId, army(3, 1)))
    const second = withCardInHand(opened, HORDE, BLUE)
    expect(reason(play(second.state, second.itemId, army(3, 1), {}, 'req-2'))).toContain('battle')
  })
})

describe('the target of Roaming Horde can cancel or consent', () => {
  const withUnitedNations = (state: GameState, ownerId: string): GameState => {
    const placed = unwrap(placePiece(state, { playerId: ownerId, assetId: 'wonders/unitednations', x: 40, y: 700 }))
    const piece = placed.board.pieces.at(-1)
    if (piece === undefined) throw new Error('the wonder was not placed')
    return unwrap(setWonderOwner(placed, { playerId: ownerId, pieceId: piece.id, ownerId }))
  }

  it('needs the agreement of the target who owns the United Nations, and says so in the line', () => {
    const card = held(withUnitedNations(scene(), RED))
    expect(card.view.unitedNations).toEqual([RED])
    expect(JSON.stringify(unwrapErr(play(card.state, card.itemId, army(3, 1))))).toContain('United Nations')
    const agreed = unwrap(play(card.state, card.itemId, army(3, 1), { consents: [RED] }))
    expect(agreed.log.at(-1)?.publicLog).toContain('(United Nations)')
    expect(agreed.battle).not.toBeNull()
  })

  it('is cancelled by Bread and Circuses of the target, which rewinds the battle and the barbarians', () => {
    const base = scene()
    const card = held(base)
    const bread = withCardInHand(card.state, 'Bread and Circuses', RED)
    const baseline = bread.state
    const played = unwrap(play(baseline, card.itemId, army(3, 1)))
    const logId = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: RED, requestId: 'cancel', command: { logId, itemId: bread.itemId } }, baseline))
    expect(cancelled.battle).toBeNull()
    expect(barbariansOf(cancelled)).toHaveLength(0)
    // The barbarian cards are back in the decks, the cancelled card is spent
    expect(cancelled.items.length).toBe(baseline.items.length)
    expect(cancelled.discardedItems.some((item) => item.id === card.itemId)).toBe(true)
  })

  it('cannot be cancelled by Bread and Circuses of a player who is not the target', () => {
    const card = held(scene())
    const bread = withCardInHand(card.state, 'Bread and Circuses', ITCHI)
    const played = unwrap(play(bread.state, card.itemId, army(3, 1)))
    const logId = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''
    const refused = unwrapErr(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId, itemId: bread.itemId } }, bread.state))
    expect(JSON.stringify(refused)).toContain('does not permit this target')
  })

  it('is cancelled by Jousting Tourney of anyone, and a cancel renumbers the barbarian cards that return to the decks', () => {
    const card = held(scene())
    const joust = withCardInHand(card.state, 'Jousting Tourney', ITCHI)
    const baseline = joust.state
    const played = unwrap(play(baseline, card.itemId, army(3, 1)))
    const drawn = new Map(barbariansOf(played).map((unit) => [unit.id, unit.itemNumber]))
    const logId = played.assistedActions.find((record) => record.id === 'req-1')?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, baseline))
    expect(cancelled.battle).toBeNull()
    for (const [id, number] of drawn) {
      const back = cancelled.items.find((item) => item.id === id)
      expect(back?.ownerId).toBeNull()
      expect(back?.itemNumber).not.toBe(number)
    }
  })
})

/** Undo vote on the card's line: the asker votes yes, the others follow. */
function undoVote(state: GameState, voters = true): GameState {
  const logId = state.assistedActions.at(-1)?.logId ?? ''
  let next = unwrap(initiateUndo(state, { logId, playerId: BLUE }))
  for (const voter of state.players.filter((candidate) => candidate.playerId !== BLUE)) {
    next = unwrap(vote(next, { logId, playerId: voter.playerId, vote: voters }))
  }
  return next
}

describe('taking Roaming Horde back with an undo vote', () => {
  it('returns the card, calls the battle off and puts the three barbarians back in their decks, renumbered', () => {
    const { played, before, itemId } = playedScene()
    const drawn = barbariansOf(played)
    const reversed = undoVote(played)
    expect(reversed.battle).toBeNull()
    expect(reversed.endedBattle).toBeNull()
    expect(barbariansOf(reversed)).toHaveLength(0)
    expect(blue(reversed).items.some((item) => item.id === itemId)).toBe(true)
    expect(reversed.discardedItems.some((item) => item.id === itemId)).toBe(false)
    for (const unit of drawn) {
      const back = reversed.items.find((item) => item.id === unit.id)
      expect(back).toMatchObject({ ownerId: null, hidden: true })
      // A new number, so the one the player saw cannot be matched to a later draw
      expect(back?.itemNumber).not.toBe(unit.itemNumber)
    }
    expect(reversed.items.length).toBe(before.items.length)
    expect(reversed.assistedActions.at(-1)?.status).toBe('undone')
    expect(reversed.log.at(-1)?.publicLog).toContain('the battle against the barbarians was called off')
  })

  it('puts the ended battle back that the card cleared', () => {
    const base = scene()
    const fought = unwrap(endBattleAction(unwrap(initiateBattleBetween(base)), { playerId: RED }))
    expect(fought.endedBattle).not.toBeNull()
    const card = held(fought)
    const played = unwrap(play(card.state, card.itemId, army(3, 1)))
    expect(played.endedBattle).toBeNull()
    expect(undoVote(played).endedBattle).toEqual(fought.endedBattle)
  })

  it('is refused once a unit has been placed in the battle', () => {
    const { played } = playedScene()
    const placed = placeBarbarian(played, 0, 0)
    const logId = placed.assistedActions.at(-1)?.logId ?? ''
    let state = unwrap(initiateUndo(placed, { logId, playerId: BLUE }))
    for (const voter of placed.players.filter((candidate) => candidate.playerId !== BLUE)) {
      const result = vote(state, { logId, playerId: voter.playerId, vote: true })
      if (!result.ok) {
        expect(JSON.stringify(result.error)).toContain('A battle against the barbarians has begun')
        return
      }
      state = result.value
    }
    throw new Error('the undo should have been refused')
  })

  it('is refused once the target has placed a unit, or the battle turn has moved on', () => {
    const { played } = playedScene()
    const targetPlaced = placeTarget(withBattlehand(played, RED), 0, 0)
    expect(refusedUndo(targetPlaced)).toContain('has begun')
    const turned = unwrap(endBattleTurn(played, { playerId: RED }))
    expect(refusedUndo(turned)).toContain('has begun')
  })

  it('is refused once the target has drawn a battle force, since calling the fight off would leave those cards in their hand', () => {
    const { played } = playedScene()
    const drawn = withBattlehand(played, RED)
    expect(refusedUndo(drawn)).toContain('has drawn or revealed a battle force')
  })

  it('is refused once the battle has ended, and when a barbarian has left the hand', () => {
    const { played } = playedScene()
    const ended = unwrap(endBattleAction(played, { playerId: BLUE }))
    expect(refusedUndo(ended)).toContain('A battle against the barbarians has ended')
    const discarded = unwrap(discardBarbarians(played, BLUE))
    expect(refusedUndo(discarded)).toContain('no longer all in')
  })

  it('takes the barbarians back after a Discard by mistake in the battle, so the card can be undone again', () => {
    const { played } = playedScene()
    const hand = (state: GameState) => (state.players.find((p) => p.playerId === BLUE)?.barbarians ?? []).map((unit) => unit.id)
    const discarded = unwrap(discardBarbarians(played, BLUE))
    expect(hand(discarded)).toEqual([])
    // The battle is on, so drawing new ones is refused: this is the only way back
    const back = unwrap(undoDiscardBarbarians(discarded, BLUE))
    expect(hand(back)).toEqual(hand(played))
    expect(back.battle).toEqual(played.battle)
    // The refusal "no longer all in" of the card's own Undo is gone: the barbarians are in the hand again
    expect(() => refusedUndo(back)).toThrow('the undo should have been refused')
  })

  it('still succeeds after the target has withdrawn from the game', () => {
    const { played, itemId } = playedScene()
    const left = unwrap(withdrawFromGame(played, RED))
    expect(left.players.some((candidate) => candidate.playerId === RED)).toBe(false)
    // The vote machinery counts the seats of the table; what is asked here is that the reversal itself does not need the target
    const state = unwrap(reverseAssistedAction(left, left.assistedActions.at(-1)?.id ?? '', '2026-12-11T11:00:00.000Z'))
    expect(state.battle).toBeNull()
    expect(barbariansOf(state)).toHaveLength(0)
    expect(blue(state).items.some((item) => item.id === itemId)).toBe(true)
  })

  it('is refused by a single no, which leaves the battle on', () => {
    const { played } = playedScene()
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    let state = unwrap(initiateUndo(played, { logId, playerId: BLUE }))
    state = unwrap(vote(state, { logId, playerId: RED, vote: false }))
    expect(state.battle).not.toBeNull()
    expect(barbariansOf(state)).toHaveLength(3)
  })

  it('is not touched by the board Undo of an earlier placement: the battle and the barbarians stay', () => {
    const card = held(place(scene(), 'figures/bluescout', 0, 0, BLUE))
    const played = unwrap(play(card.state, card.itemId, army(3, 1)))
    const undone = unwrap(undoLastBoardChange(played, BLUE))
    expect(undone.battle?.id).toBe(played.battle?.id)
    expect(barbariansOf(undone)).toHaveLength(3)
  })
})

describe('what the others see of Roaming Horde', () => {
  it('shows the squares in the own view of the player holding the card only', () => {
    const card = held(scene())
    expect(card.view.horde?.squares.length).toBe(1)
    // Red holds a card that Roaming Horde's neighbours would list: its entry has no horde data, and Blue's list is nowhere in Red's view
    const redCard = withCardInHand(card.state, 'Drought', RED)
    const other = toPlayerView(redCard.state, RED)
    expect(JSON.stringify(other)).not.toContain(card.itemId)
    const redEntry = other.you?.playableCards.find((entry) => entry.itemId === redCard.itemId)
    expect(redEntry).toBeDefined()
    expect(redEntry?.horde).toBeNull()
    expect(JSON.stringify(other.you?.playableCards ?? [])).not.toContain('"distance"')
    expect(JSON.stringify(other.you?.playableCards ?? [])).not.toContain('Roaming Horde')
    expect(toPlayerView(card.state, BLUE).you?.playableCards.find((entry) => entry.itemId === card.itemId)?.horde?.squares).toHaveLength(1)
  })

  it('keeps the barbarian units of the player out of the target\'s view and out of every log line', () => {
    const { played } = playedScene()
    const units = barbariansOf(played)
    const view = JSON.stringify(toPlayerView(played, RED))
    const spectator = JSON.stringify(toPlayerView(played, ITCHI))
    for (const unit of units) {
      expect(view).not.toContain(unit.id)
      expect(spectator).not.toContain(unit.id)
    }
    expect(toPlayerView(played, RED).opponents.find((opponent) => opponent.playerId === BLUE)?.numberOfBarbarians).toBe(3)
    // The record's effect is never in a public view
    expect(view).not.toContain('barbarianIds')
    expect(spectator).not.toContain('barbarianIds')
    // The public log of everyone names the owner and the square, nothing else
    for (const entry of played.log) {
      expect(toPlayerView(played, RED).log.find((line) => line.id === entry.id)?.publicLog ?? '').not.toMatch(/Infantry|Artillery|Mounted/)
    }
  })

  it('writes no private line about the units either: the controller sees them only in their hand', () => {
    const { played, before } = playedScene()
    const added = played.log.slice(before.log.length)
    expect(added.every((entry) => entry.privateLog === '' || !/barbarian/i.test(entry.privateLog.replace('rank II barbarians', '')))).toBe(true)
  })
})

describe('a battle opened by Roaming Horde from start to end', () => {
  it('gives the target the Code of Laws coin when they win, and nobody when the barbarians win', () => {
    // Target wins: both sides place, the barbarian unit is killed
    let state = withTech(scene(), RED, 'Code of Laws')
    const card = held(state)
    let played = unwrap(play(card.state, card.itemId, army(3, 1)))
    played = withBattlehand(played, RED)
    // The target places first
    played = placeTarget(played, 0, 0, 5)
    played = unwrap(endBattleTurn(played, { playerId: RED }))
    played = placeBarbarian(played, 0, 0)
    const barbarian = played.battle?.arena.find((unit) => unit.side === 'attacker')
    played = unwrap(killArenaUnit(played, { playerId: BLUE, arenaUnitId: barbarian?.id ?? '' }))
    const won = unwrap(endBattleAction(played, { playerId: BLUE }))
    expect(coins(won, RED)).toBe(1)
    expect(coins(won, BLUE)).toBe(0)
    expect(won.log.some((entry) => entry.publicLog.includes('cash1981 gains a coin on Code of Laws for winning'))).toBe(true)
    // The target's killed unit is not the issue here; the controller's units stay with them (Discard barbarians)
    expect(barbariansOf(won)).toHaveLength(3)

    // Barbarians win: the target has no unit, the barbarians have one
    state = withTech(withTech(scene(), RED, 'Code of Laws'), BLUE, 'Code of Laws')
    const second = held(state)
    let lost = unwrap(play(second.state, second.itemId, army(3, 1)))
    lost = unwrap(endBattleTurn(lost, { playerId: RED }))
    lost = placeBarbarian(lost, 0, 0)
    const ended = unwrap(endBattleAction(lost, { playerId: BLUE }))
    expect(coins(ended, RED)).toBe(0)
    expect(coins(ended, BLUE)).toBe(0)
    expect(ended.log.some((entry) => entry.publicLog.includes('Barbarians won with'))).toBe(true)
    // The barbarians have no loot: no item moves between the hands
    expect(blue(ended).items.length).toBe(blue(lost).items.length)
  })

  it('moves a barbarian unit for the player of the card only', () => {
    const { played } = playedScene()
    const placed = placeBarbarian(played, 0, 0)
    const id = placed.battle?.arena[0]?.id ?? ''
    expect(unwrapErr(moveArenaUnit(placed, { playerId: RED, arenaUnitId: id, position: 2 })).kind).toBe('NOT_IN_THIS_BATTLE')
    expect(unwrap(moveArenaUnit(placed, { playerId: BLUE, arenaUnitId: id, position: 2 })).battle?.arena[0]?.position).toBe(2)
  })
})

const squareLabelOf = (cell: { column: number; row: number }): string => squareLabel(cell)

const mapCellOfPiece = (state: GameState, pieceId: string) => {
  const piece = state.board.pieces.find((candidate) => candidate.id === pieceId)
  return piece === undefined ? null : mapCellOf(state.board, piece)
}

// -- helpers that need the arena ---------------------------------------------------------------------------

const initiateBattleBetween = (state: GameState) => initiateBattle(state, { initiatorId: RED, opponentId: ITCHI })

function withTech(state: GameState, playerId: string, techName: string): GameState {
  return unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName })), { playerId, techName }))
}

const coins = (state: GameState, playerId: string): number => findPlayer(state, playerId)?.stats.coinSources.codeOfLaws ?? 0

/** Draws `count` infantry into the player's battlehand (confirmed out of turn: only the start player holds the turn). */
function withBattlehand(state: GameState, playerId: string, count = 2): GameState {
  let next = state
  for (let i = 0; i < count; i++) next = unwrap(draw(next, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
  return unwrap(drawUnitsForBattle(next, { playerId, numberOfDraws: count }))
}

/** Blue places barbarian number `index` on `position`, with the printed card's stats as the web sends them. */
function placeBarbarian(state: GameState, index: number, position: number): GameState {
  const unit = barbariansOf(state)[index]
  if (unit === undefined) throw new Error('no barbarian unit')
  return unwrap(placeUnitInArena(state, { playerId: BLUE, unitId: unit.id, side: 'attacker', position, attack: unit.attack, health: unit.health }))
}

/** Red places a unit of their battlehand on `position`. */
function placeTarget(state: GameState, index: number, position: number, health = 3): GameState {
  const unit = findPlayer(state, RED)?.battlehand[index]
  if (unit === undefined) throw new Error('no battlehand unit')
  return unwrap(placeUnitInArena(state, { playerId: RED, unitId: unit.id, side: 'defender', position, attack: 1, health }))
}

/** The message of the refusal of an undo vote on the card, which comes with the last yes. */
function refusedUndo(state: GameState): string {
  const logId = state.assistedActions.at(-1)?.logId ?? ''
  let next = unwrap(initiateUndo(state, { logId, playerId: BLUE }))
  for (const voter of state.players.filter((candidate) => candidate.playerId !== BLUE)) {
    const result = vote(next, { logId, playerId: voter.playerId, vote: true })
    if (!result.ok) return JSON.stringify(result.error)
    next = result.value
  }
  throw new Error('the undo should have been refused')
}
