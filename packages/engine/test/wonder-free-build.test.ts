/**
 * The Start of Turn wonders that build for free: Taj Mahal (an unlocked building), The Great Wall (City Walls) and
 * The Hanging Gardens (an army or a scout on the wonder's square).
 *
 * The scene: America, a red capital on B2 and a red city on E2, Start of Turn open, Writing (Library) and Pottery
 * (Granary) revealed. The wonder stands on C2, in the outskirts of the capital.
 */

import { describe, expect, it } from 'vitest'

import { flipPieceUnchecked, placePiece, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { chooseSocialPolicy, chooseTech, revealSocialPolicy, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { mapCellOf } from '../src/blockade.js'
import { assistedAvailability, performAssistedAction } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { freeBuildingChoicesOf, walledAssetIdOf } from '../src/build-options.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { AssistedActionKind, GameState, Playerhand } from '../src/state.js'

import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-10-31T10:00:00.000Z'
const OTHERS = [KARANDRAS1, ITCHI, CHUL]
const TAJ = 'wonders/tajmahal'
const WALL = 'wonders/greatwall'
const GARDENS = 'wonders/hanginggardens'
const LIBRARY = 'buildings/library'

function put(state: GameState, assetId: string, column: number, row: number, playerId = CASH1981): GameState {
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

function scene(extraTechs: readonly string[] = []): GameState {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  const base = firstCivGame()
  let state: GameState = { ...base, players: base.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  const slot = state.board.slots[0]
  if (slot === undefined) throw new Error('no slot')
  const [x, y] = slotOrigin(state.board, slot)
  state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/america', x, y }))
  state = put(state, 'cities/redcapital2', 1, 1)
  state = put(state, 'cities/redcity2', 4, 1)
  for (const techName of ['Writing', 'Pottery', ...extraTechs]) {
    state = unwrap(chooseTech(state, { playerId: CASH1981, techName }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName }))
  }
  return state
}

/** The wonder on C2, owned by the player. */
function withWonder(state: GameState, assetId: string, ownerId = CASH1981): GameState {
  const placed = put(state, assetId, 2, 1)
  const piece = placed.board.pieces.at(-1)
  if (piece === undefined || piece.assetId !== assetId) throw new Error('the wonder was not placed')
  return unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: piece.id, ownerId }))
}

const me = (state: GameState): Playerhand => {
  const found = findPlayer(state, CASH1981)
  if (found === undefined) throw new Error('no player')
  return found
}

const act = (state: GameState, action: AssistedActionKind, payload?: Record<string, unknown>, requestId = 'req-1') =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action,
    requestId,
    at: AT,
    ...(payload === undefined ? {} : { payload: payload as never }),
  })

const status = (state: GameState, action: AssistedActionKind) => assistedAvailability(state, CASH1981, action)
const view = (state: GameState) => toPlayerView(state, CASH1981).you?.startOfTurn

function undoByVote(state: GameState, requestId: string): GameState {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of OTHERS) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return next
}

describe('Taj Mahal', () => {
  it('has no section without the wonder, and an opponent sees none of the owner choices', () => {
    expect(view(scene())?.tajMahal).toBeNull()
    const owned = withWonder(scene(), TAJ)
    expect(status(owned, 'tajMahalBuild').status).toBe('ready')
    // Own view only: an opponent's view carries none of the owner's choices
    expect(toPlayerView(owned, KARANDRAS1).you?.startOfTurn?.tajMahal).toBeNull()
  })

  it('builds an unlocked building for free, once a turn, and an undo gives it back', () => {
    const state = withWonder(scene(), TAJ)
    const square = freeBuildingChoicesOf(state, me(state))
      .find((choice) => choice.assetId === LIBRARY)
      ?.squares.find((candidate) => candidate.replaces === undefined)
    if (square === undefined) throw new Error('no square for the library')
    expect(view(state)?.tajMahal).toMatchObject({ status: 'ready' })

    const built = unwrap(act(state, 'tajMahalBuild', { cityPieceId: square.cityPieceId, assetId: LIBRARY, column: square.column, row: square.row }))
    expect(built.board.pieces.filter((piece) => piece.assetId === LIBRARY)).toHaveLength(1)
    expect(built.log.at(-1)?.publicLog).toBe(`cash1981 built a Library on ${square.label} for free with Taj Mahal`)
    expect(me(built).stats.trade).toBe(me(state).stats.trade)
    expect(status(built, 'tajMahalBuild').status).toBe('used')
    expect(unwrapErr(act(built, 'tajMahalBuild', { cityPieceId: square.cityPieceId, assetId: LIBRARY, column: square.column, row: square.row }, 'req-2'))).toBeDefined()

    const undone = undoByVote(built, 'req-1')
    expect(undone.board.pieces.filter((piece) => piece.assetId === LIBRARY)).toHaveLength(0)
    expect(status(undone, 'tajMahalBuild').status).toBe('ready')
  })

  it('refuses a building that is not unlocked and is closed after Start of Turn', () => {
    const state = withWonder(scene(), TAJ)
    expect(unwrapErr(act(state, 'tajMahalBuild', { cityPieceId: 'x', assetId: 'buildings/university', column: 2, row: 2 }))).toBeDefined()
    const later = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'SOT' }))
    expect(status(later, 'tajMahalBuild').status).toBe('wrong-phase')
  })

  it('is not undone by the board Undo, which leaves the vote to take the building back', () => {
    const state = withWonder(scene(), TAJ)
    const square = freeBuildingChoicesOf(state, me(state))
      .find((choice) => choice.assetId === LIBRARY)
      ?.squares.find((candidate) => candidate.replaces === undefined)
    if (square === undefined) throw new Error('no square')
    const built = unwrap(act(state, 'tajMahalBuild', { cityPieceId: square.cityPieceId, assetId: LIBRARY, column: square.column, row: square.row }))
    expect(undoLastBoardChange(built, CASH1981).ok).toBe(false)
  })
})

describe('The Great Wall', () => {
  const cityIds = (state: GameState) => state.board.pieces.filter((piece) => piece.category === 'city').map((piece) => piece.id)

  it('needs no Masonry: the wonder does the work of the tech', () => {
    const state = withWonder(scene(), WALL)
    expect(state.players.find((p) => p.playerId === CASH1981)?.techsChosen.some((tech) => tech.name === 'Masonry')).toBe(false)
    expect(status(state, 'greatWallWalls').status).toBe('ready')
    expect(view(state)?.greatWall).toMatchObject({ status: 'ready' })
    expect(view(state)?.greatWall?.cities).toHaveLength(2)
  })

  it('stops with the wonder when it is made obsolete (Monarchy, Gunpowder): the disabled wonder has no owner', () => {
    const state = withWonder(scene(), WALL)
    const piece = state.board.pieces.find((candidate) => candidate.assetId === WALL)
    if (piece === undefined) throw new Error('no wonder')
    const obsolete = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: piece.id, ownerId: null, disable: true }))
    expect(obsolete.board.pieces.find((candidate) => candidate.id === piece.id)).toMatchObject({ disabled: true, ownerId: null })
    expect(status(obsolete, 'greatWallWalls').status).toBe('not-owned')
    expect(unwrapErr(act(obsolete, 'greatWallWalls', { cityPieceId: cityIds(obsolete)[0] ?? '' }))).toBeDefined()
  })

  it('turns a chosen city marker to its walled side for free, once a turn', () => {
    const state = withWonder(scene(), WALL)
    const target = view(state)?.greatWall
    expect(target?.status).toBe('ready')
    expect(target?.cities).toHaveLength(2)
    const [cityId] = cityIds(state)
    if (cityId === undefined) throw new Error('no city')

    const walled = unwrap(act(state, 'greatWallWalls', { cityPieceId: cityId }))
    expect(walled.board.pieces.find((piece) => piece.id === cityId)?.assetId).toContain('walled')
    expect(walled.log.at(-1)?.publicLog).toContain('built City Walls')
    expect(status(walled, 'greatWallWalls').status).toBe('used')
    expect(view(walled)?.greatWall?.cities).toEqual([])
    expect(unwrapErr(act(walled, 'greatWallWalls', { cityPieceId: cityId }, 'req-2'))).toBeDefined()
    expect(undoLastBoardChange(walled, CASH1981).ok).toBe(false)

    const undone = undoByVote(walled, 'req-1')
    expect(undone.board.pieces.find((piece) => piece.id === cityId)?.assetId).not.toContain('walled')
    expect(status(undone, 'greatWallWalls').status).toBe('ready')
  })

  it('does not offer a city that has walls already, and refuses an unknown city', () => {
    const state = withWonder(scene(), WALL)
    const [cityId, otherId] = cityIds(state)
    if (cityId === undefined || otherId === undefined) throw new Error('no cities')
    const city = state.board.pieces.find((piece) => piece.id === cityId)
    const flipped = flipPieceUnchecked(state, { playerId: CASH1981, pieceId: cityId, assetId: walledAssetIdOf(city?.assetId ?? '') ?? '' })
    if (flipped === undefined) throw new Error('could not wall the city')
    expect(view(flipped)?.greatWall?.cities.map((offered) => offered.pieceId)).toEqual([otherId])
    expect(unwrapErr(act(flipped, 'greatWallWalls', { cityPieceId: cityId }))).toBeDefined()
    expect(unwrapErr(act(state, 'greatWallWalls', { cityPieceId: 'not-a-city' }, 'req-2'))).toBeDefined()
  })
})

describe('The Hanging Gardens', () => {
  const figures = (state: GameState, kind: 'army' | 'scout') =>
    state.board.pieces.filter((piece) => piece.assetId === `figures/red${kind}`)

  it('puts an army on the square of the wonder, for free, once a turn', () => {
    const state = withWonder(scene(), GARDENS)
    const shown = view(state)?.hangingGardens
    expect(shown).toMatchObject({ status: 'ready', square: 'C2' })
    expect(shown?.figures.map((figure) => figure.kind)).toEqual(['army', 'scout'])

    const built = unwrap(act(state, 'hangingGardensFigure', { figure: 'army' }))
    const [army] = figures(built, 'army')
    if (army === undefined) throw new Error('no army')
    expect(mapCellOf(built.board, army)).toEqual({ column: 2, row: 1 })
    expect(built.log.at(-1)?.publicLog).toBe('cash1981 built an army on C2 for free with The Hanging Gardens')
    expect(status(built, 'hangingGardensFigure').status).toBe('used')
    expect(unwrapErr(act(built, 'hangingGardensFigure', { figure: 'scout' }, 'req-2'))).toBeDefined()
    expect(undoLastBoardChange(built, CASH1981).ok).toBe(false)

    const undone = undoByVote(built, 'req-1')
    expect(figures(undone, 'army')).toHaveLength(0)
    expect(status(undone, 'hangingGardensFigure').status).toBe('ready')
  })

  const withMilitaryTradition = (state: GameState): GameState => {
    const chosen = unwrap(chooseSocialPolicy(state, { playerId: CASH1981, name: 'Military Tradition' }))
    return unwrap(revealSocialPolicy(chosen, { playerId: CASH1981, name: 'Military Tradition' }))
  }
  const FREE = 'militaryTradition:infantry'

  it('gives the free unit of Military Tradition for its army, in Start of Turn', () => {
    const state = withMilitaryTradition(withWonder(scene(), GARDENS))
    expect(status(state, FREE).status).toBe('wrong-phase')
    expect(status(unwrap(act(state, 'hangingGardensFigure', { figure: 'scout' })), FREE).status).toBe('wrong-phase')

    const built = unwrap(act(state, 'hangingGardensFigure', { figure: 'army' }))
    expect(status(built, FREE).status).toBe('ready')
    const drawn = unwrap(act(built, FREE, undefined, 'req-2'))
    expect(me(drawn).items.length).toBe(me(built).items.length + 1)
    expect(drawn.assistedActions.at(-1)?.phase).toBe('SOT')
    expect(status(drawn, FREE).status).toBe('used')

    // The army stays while its free unit does: the vote passes and the reversal is refused
    const line = drawn.log.find((candidate) => candidate.assistedActionId === 'req-1')
    if (line === undefined) throw new Error('no log line for the army')
    let asked = unwrap(initiateUndo(drawn, { logId: line.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI]) asked = unwrap(vote(asked, { logId: line.id, playerId, vote: true, at: AT }))
    const refused = unwrapErr(vote(asked, { logId: line.id, playerId: CHUL, vote: true, at: AT }))
    expect(refused.kind === 'ASSISTED_UNDO_BLOCKED' && refused.reason).toBe(
      'Military Tradition gave a free unit for this army. Undo the free unit first.',
    )
    expect(figures(undoByVote(undoByVote(drawn, 'req-2'), 'req-1'), 'army')).toHaveLength(0)
  })

  it('keeps the free unit for City Management when it is not taken in Start of Turn', () => {
    const built = unwrap(act(withMilitaryTradition(withWonder(scene(), GARDENS)), 'hangingGardensFigure', { figure: 'army' }))
    const later = unwrap(markPhasesDone(built, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
    expect(status(later, FREE).status).toBe('ready')
  })

  it('can be declined (nothing happens) and takes a scout as well', () => {
    const state = withWonder(scene(), GARDENS)
    expect(figures(state, 'scout')).toHaveLength(0)
    const built = unwrap(act(state, 'hangingGardensFigure', { figure: 'scout' }))
    expect(figures(built, 'scout')).toHaveLength(1)
    expect(unwrapErr(act(state, 'hangingGardensFigure', { figure: 'navy' }, 'req-3'))).toBeDefined()
  })

  it('is refused for a player who does not own the wonder', () => {
    const state = withWonder(scene(), GARDENS, KARANDRAS1)
    expect(status(state, 'hangingGardensFigure').status).toBe('not-owned')
    expect(unwrapErr(act(state, 'hangingGardensFigure', { figure: 'army' }))).toBeDefined()
  })
})
