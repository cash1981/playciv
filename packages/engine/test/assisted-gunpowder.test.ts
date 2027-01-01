/**
 * Gunpowder's effect (issue #327): "obsolete an ancient or medieval wonder, or destroy a building of your choice". How it is paid
 * is in `assisted-unit-techs.test.ts` and `assisted-resource-cards.test.ts`; here the two modes: a wonder is marked disabled
 * through the board history as the hand-made disable does, a building is removed from the board, and the undo vote puts either
 * back exactly or is refused with a reason.
 */

import { describe, expect, it } from 'vitest'

import { placePiece, removePiece, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, performAssistedAction } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop, piecesAtStep } from '../src/board.js'
import { destroyableBuildingsOf } from '../src/destroy-buildings.js'
import { obsoletableWondersOf } from '../src/obsolete-wonders.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'
import type { Government } from '../src/government.js'

import { player, resourcePattern, resourceText, withCardInHand, withHutInHand } from './assisted-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

const AT = '2026-11-13T12:00:00.000Z'

const put = (state: GameState, playerId: string, assetId: string, column: number, row: number): GameState => {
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
const idOf = (state: GameState, assetId: string): string => {
  const found = state.board.pieces.filter((piece) => piece.assetId === assetId).at(-1)
  if (found === undefined) throw new Error(`no ${assetId}`)
  return found.id
}
const pieceOf = (state: GameState, id: string) => state.board.pieces.find((piece) => piece.id === id)

const press = (state: GameState, payload: Record<string, unknown>, requestId = 'req-1', confirmedRepeat = false) =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action: 'gunpowder',
    requestId,
    at: AT,
    payload: payload as never,
    ...(confirmedRepeat ? { confirmedRepeat } : {}),
  })
const refused = (result: ReturnType<typeof press>): string => unwrapErr(result).kind
const tryVote = (state: GameState, requestId: string) => {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of [KARANDRAS1, ITCHI]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return vote(next, { logId: entry.id, playerId: CHUL, vote: true, at: AT })
}
const hasHut = (state: GameState, name: string): boolean => player(state).items.some((item) => item.kind === 'hut' && item.name === name && !item.used)
const resources = ['Iron', 'Wheat']

/**
 * A refusal made on a state that holds what would be spent: it is an error, the state was not touched (no record, no log line,
 * tokens still in the hand) and a second look at it is byte for byte the first.
 */
function refusedUntouched(base: GameState, payload: Record<string, unknown>): void {
  expect(hasHut(base, 'Iron') && hasHut(base, 'Wheat')).toBe(true)
  const before = JSON.stringify(base)
  expect(refused(press(base, payload))).toBe('ASSISTED_ACTION_REJECTED')
  expect(JSON.stringify(base)).toBe(before)
  expect(base.assistedActions).toHaveLength(0)
}

/**
 * Cash is Red, Karandras Blue. Karandras: a blue city on J10 with a Library on K10 in its outskirts, the Pyramids (ancient),
 * Machu Picchu (medieval) and Big Ben (modern) owned, and the Colossus unowned. Cash: a red city on B2 with a Market on C2 and
 * Stonehenge owned. Gunpowder revealed, an Iron and a Wheat in hand, City Management open.
 */
function scene() {
  const colors: Record<string, string> = { [CASH1981]: 'Red', [KARANDRAS1]: 'Blue', [ITCHI]: 'Green', [CHUL]: 'Yellow' }
  const base = firstCivGame()
  let state: GameState = { ...base, players: base.players.map((p) => ({ ...p, color: colors[p.playerId] ?? p.color })) }
  state = put(state, KARANDRAS1, 'cities/bluecity2', 9, 9)
  state = put(state, KARANDRAS1, 'buildings/library', 10, 9)
  state = put(state, CASH1981, 'cities/redcity2', 1, 1)
  state = put(state, CASH1981, 'buildings/market', 2, 1)
  const owned = (assetId: string, ownerId: string | null, at: number): GameState => {
    state = put(state, CASH1981, assetId, 14, at)
    return ownerId === null ? state : unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: idOf(state, assetId), ownerId }))
  }
  state = owned('wonders/pyramids', KARANDRAS1, 2)
  state = owned('wonders/machupichu', KARANDRAS1, 4)
  state = owned('wonders/bigben', KARANDRAS1, 6)
  state = owned('wonders/colossus', null, 8)
  state = owned('wonders/stonehenge', CASH1981, 10)
  state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: CASH1981, techName: 'Gunpowder' })), { playerId: CASH1981, techName: 'Gunpowder' }))
  state = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
  state = withHutInHand(withHutInHand(state, 'Iron').state, 'Wheat').state
  return state
}

describe('Gunpowder: obsolete an ancient or medieval wonder', () => {
  const obsolete = (state: GameState, wonderPieceId: string, requestId = 'req-1', confirmed = false) =>
    press(state, { resources, mode: 'obsolete', wonderPieceId }, requestId, confirmed)

  it('lists the ancient and medieval wonders a player owns, the player\'s own included, and not modern, unowned or disabled ones', () => {
    const state = scene()
    const eras = ['Ancient', 'Medieval'] as const
    expect(obsoletableWondersOf(state.board, state.players, eras).map((wonder) => [wonder.label, wonder.ownerUsername])).toEqual([
      ['The Pyramids', 'Karandras1'],
      ['Machu Pichu', 'Karandras1'],
      ['Stonehenge', 'cash1981'],
    ])
    const disabled = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: idOf(state, 'wonders/pyramids'), ownerId: null, disable: true }))
    expect(obsoletableWondersOf(disabled.board, disabled.players, eras).map((wonder) => wonder.label)).not.toContain('The Pyramids')
  })

  it('disables an ancient and a medieval wonder through the board history like the hand-made disable, paying the two resources', () => {
    for (const assetId of ['wonders/pyramids', 'wonders/machupichu']) {
      const state = scene()
      const id = idOf(state, assetId)
      const used = unwrap(obsolete(state, id))
      expect(pieceOf(used, id)).toMatchObject({ ownerId: null, disabled: true })
      expect(hasHut(used, 'Iron') || hasHut(used, 'Wheat')).toBe(false)
      expect(used.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toMatch(new RegExp(`^cash1981 used Gunpowder: spent ${resourcePattern(state, 'Iron')} and ${resourcePattern(state, 'Wheat')}, obsoleting .* of Karandras1: the wonder is disabled$`))
      const entry = used.board.history.at(-1)
      const hand = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: id, ownerId: null, disable: true }))
      expect(entry?.change).toEqual(hand.board.history.at(-1)?.change)
      expect(piecesAtStep(used.board.history, used.board.history.length).find((piece) => piece.id === id)).toMatchObject({ ownerId: null, disabled: true })
      expect(used.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'gunpowder', mode: 'obsolete', wonder: { pieceId: id, historyId: entry?.id } })
    }
  })

  it('refuses the player\'s own wonder, with nothing spent', () => {
    const state = scene()
    refusedUntouched(state, { resources, mode: 'obsolete', wonderPieceId: idOf(state, 'wonders/stonehenge') })
  })

  it('refuses a modern wonder, an unowned one, a disabled one, a building and a malformed payload, with nothing spent', () => {
    const state = scene()
    const gone = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: idOf(state, 'wonders/pyramids'), ownerId: null, disable: true }))
    for (const [base, payload] of [
      [state, { resources, mode: 'obsolete', wonderPieceId: idOf(state, 'wonders/bigben') }],
      [state, { resources, mode: 'obsolete', wonderPieceId: idOf(state, 'wonders/colossus') }],
      [gone, { resources, mode: 'obsolete', wonderPieceId: idOf(state, 'wonders/pyramids') }],
      [state, { resources, mode: 'obsolete', wonderPieceId: idOf(state, 'buildings/library') }],
      [state, { resources, mode: 'obsolete', wonderPieceId: 'nope' }],
      [state, { resources, mode: 'obsolete' }],
      [state, { resources, mode: 'raze' }],
      [state, { resources }],
    ] as const) {
      refusedUntouched(base, payload as never)
    }
    // And a good press on the same state does spend them, so the checks above are not vacuous
    const paid = unwrap(obsolete(state, idOf(state, 'wonders/pyramids')))
    expect(hasHut(paid, 'Iron') || hasHut(paid, 'Wheat')).toBe(false)
  })

  it('the board Undo cannot take the disable back alone; the vote restores owner and flag, returns the tokens and frees the use', () => {
    const state = scene()
    const id = idOf(state, 'wonders/pyramids')
    const used = unwrap(obsolete(state, id))
    expect(undoLastBoardChange(used, CASH1981)).toMatchObject({ ok: false })
    const undone = unwrap(tryVote(used, 'req-1'))
    expect(pieceOf(undone, id)).toMatchObject({ ownerId: KARANDRAS1, disabled: false })
    expect(hasHut(undone, 'Iron') && hasHut(undone, 'Wheat')).toBe(true)
    expect(player(undone).playerTurns.at(-1)?.usedActions).not.toContain('card:Gunpowder')
    expect(undone.log.at(-1)?.publicLog).toContain('is enabled again and back with Karandras1')
    expect(undoLastBoardChange(undone, CASH1981)).toMatchObject({ ok: false })
  })

  it('refuses the undo when the owner or the disabled mark changed since, or the wonder is gone', () => {
    const state = scene()
    const id = idOf(state, 'wonders/pyramids')
    const used = unwrap(obsolete(state, id))
    const reassigned = unwrap(setWonderOwner(used, { playerId: CASH1981, pieceId: id, ownerId: ITCHI }))
    expect(JSON.stringify(unwrapErr(tryVote(reassigned, 'req-1')))).toContain('was changed since')
    const gone = unwrap(removePiece(used, { playerId: CASH1981, pieceId: id }))
    expect(JSON.stringify(unwrapErr(tryVote(gone, 'req-1')))).toContain('no longer on the board')
  })
})

describe('Gunpowder: destroy a building', () => {
  const destroy = (state: GameState, buildingPieceId: string, requestId = 'req-1', confirmed = false) =>
    press(state, { resources, mode: 'destroy', buildingPieceId }, requestId, confirmed)

  it('lists every building on a map square, whoever\'s, with the square and the player whose outskirts hold it', () => {
    const state = scene()
    expect(destroyableBuildingsOf(state, state.players).map((building) => [building.label, building.square, building.ownerUsername])).toEqual([
      ['Library', 'K10', 'Karandras1'],
      ['Market', 'C2', 'cash1981'],
    ])
  })

  it('removes the building from the board through the history, naming it, its square and whose outskirts it stood in', () => {
    const state = scene()
    const id = idOf(state, 'buildings/library')
    const used = unwrap(destroy(state, id))
    expect(pieceOf(used, id)).toBeUndefined()
    expect(used.board.pieces).toHaveLength(state.board.pieces.length - 1)
    expect(used.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toBe(
      `cash1981 used Gunpowder: spent ${resourceText(state, 'Iron')} and ${resourceText(state, 'Wheat')}, destroying Library on K10 (in Karandras1's outskirts)`,
    )
    const entry = used.board.history.at(-1)
    expect(entry?.change).toMatchObject({ kind: 'remove', piece: { id } })
    expect(used.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'gunpowder', mode: 'destroy', building: { label: 'Library', square: 'K10', historyId: entry?.id } })
    // A replay shows the building gone, one step back shows it
    expect(piecesAtStep(used.board.history, used.board.history.length).some((piece) => piece.id === id)).toBe(false)
    expect(piecesAtStep(used.board.history, used.board.history.length - 1).some((piece) => piece.id === id)).toBe(true)
    // The player's own building is never a target
    refusedUntouched(state, { resources, mode: 'destroy', buildingPieceId: idOf(state, 'buildings/market') })
  })

  it('names a building outside every outskirts, or in those of two colours, as having no single owner', () => {
    const state = put(scene(), CASH1981, 'buildings/harbor', 6, 14)
    const used = unwrap(destroy(state, idOf(state, 'buildings/harbor')))
    expect(used.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toContain("destroying Harbor on G15 (in no single player's outskirts)")
    // A Red city two squares from the Blue one: the Library on K10 stands in both outskirts
    const shared = put(scene(), CASH1981, 'cities/redcity2', 11, 9)
    expect(destroyableBuildingsOf(shared, shared.players).find((building) => building.label === 'Library')?.ownerUsername).toBeNull()
    const both = unwrap(destroy(shared, idOf(shared, 'buildings/library')))
    expect(both.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toContain("destroying Library on K10 (in no single player's outskirts)")
  })

  it('refuses a wonder, a city, a missing id and a malformed payload, with nothing spent', () => {
    const state = scene()
    for (const buildingPieceId of [idOf(state, 'wonders/pyramids'), idOf(state, 'cities/bluecity2'), 'nope']) {
      refusedUntouched(state, { resources, mode: 'destroy', buildingPieceId })
    }
    refusedUntouched(state, { resources, mode: 'destroy' })
    expect(state.board.pieces.some((piece) => piece.assetId === 'buildings/library')).toBe(true)
    const paid = unwrap(destroy(state, idOf(state, 'buildings/library')))
    expect(hasHut(paid, 'Iron') || hasHut(paid, 'Wheat')).toBe(false)
  })

  it('the board Undo cannot take the removal back alone; the vote puts the building back exactly and returns the tokens', () => {
    const state = scene()
    const id = idOf(state, 'buildings/library')
    const before = pieceOf(state, id)
    const used = unwrap(destroy(state, id))
    expect(undoLastBoardChange(used, CASH1981)).toMatchObject({ ok: false })
    const undone = unwrap(tryVote(used, 'req-1'))
    expect(pieceOf(undone, id)).toEqual(before)
    expect(hasHut(undone, 'Iron') && hasHut(undone, 'Wheat')).toBe(true)
    expect(undone.log.at(-1)?.publicLog).toContain('Library was put back on K10')
    expect(undoLastBoardChange(undone, CASH1981)).toMatchObject({ ok: false })
  })

  it('refuses the undo, changing nothing, when another build has used the supply place the destroy freed', () => {
    const state = scene()
    const used = unwrap(destroy(state, idOf(state, 'buildings/library')))
    // A Library and a University come from one pool of six: the freed place is taken by six others on the board
    let full = used
    for (const [index, assetId] of ['buildings/library', 'buildings/library', 'buildings/library', 'buildings/university', 'buildings/university', 'buildings/university'].entries()) {
      full = put(full, ITCHI, assetId, 3 + index, 13)
    }
    expect(JSON.stringify(unwrapErr(tryVote(full, 'req-1')))).toContain('would use more of the supply than is left (0 left)')
    // One fewer on the board and the place is there again
    const room = { ...full, board: { ...full.board, pieces: full.board.pieces.slice(0, -1) } }
    expect(pieceOf(unwrap(tryVote(room, 'req-1')), idOf(state, 'buildings/library'))).toBeDefined()
  })

  it('refuses the undo when the piece is on the board again or another building or wonder now stands on its square', () => {
    const state = scene()
    const id = idOf(state, 'buildings/library')
    const used = unwrap(destroy(state, id))
    const back: GameState = { ...used, board: { ...used.board, pieces: [...used.board.pieces, pieceOf(state, id)!] } }
    expect(JSON.stringify(unwrapErr(tryVote(back, 'req-1')))).toContain('is on the board again')
    const taken = put(used, CASH1981, 'buildings/market', 10, 9)
    expect(JSON.stringify(unwrapErr(tryVote(taken, 'req-1')))).toContain('now stands on K10')
    // A city or a city-state on the square would be stacked on too
    for (const [assetId, owner] of [['cities/redcity2', CASH1981], ['city-states/cs1', CASH1981]] as const) {
      const occupied = put(used, owner, assetId, 10, 9)
      expect(JSON.stringify(unwrapErr(tryVote(occupied, 'req-1')))).toContain('now stands on K10')
    }
    // Nothing else changed: a building on another square does not stop it
    const elsewhere = put(used, CASH1981, 'buildings/market', 12, 12)
    expect(pieceOf(unwrap(tryVote(elsewhere, 'req-1')), id)).toBeDefined()
  })
})

describe('Gunpowder: availability', () => {
  /** The turn with no building on the map and no wonder owned. */
  const bare = (): GameState => {
    const state = scene()
    return {
      ...state,
      board: { ...state.board, pieces: state.board.pieces.filter((piece) => piece.category !== 'building' && !(piece.category === 'wonder')) },
    }
  }

  it('is not usable with nothing to obsolete and nothing to destroy, and says why', () => {
    expect(assistedAvailability(bare(), CASH1981, 'gunpowder')).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('nothing to do') })
    refusedUntouched(bare(), { resources, mode: 'destroy', buildingPieceId: 'x' })
  })

  it('is not usable when only the player\'s own wonder and building are there', () => {
    const state = scene()
    const own = new Set(['wonders/stonehenge', 'buildings/market'])
    const onlyOwn = {
      ...state,
      board: { ...state.board, pieces: state.board.pieces.filter((piece) => (piece.category !== 'building' && piece.category !== 'wonder') || own.has(piece.assetId)) },
    }
    expect(assistedAvailability(onlyOwn, CASH1981, 'gunpowder')).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('nothing to do') })
  })

  it('stays ready with one of the two possible and says which is not', () => {
    const noWonder = { ...scene(), board: { ...scene().board, pieces: scene().board.pieces.filter((piece) => piece.category !== 'wonder') } }
    expect(assistedAvailability(noWonder, CASH1981, 'gunpowder')).toMatchObject({ status: 'ready', warning: 'No other player owns an ancient or medieval wonder, so there is none to obsolete.' })
    const noBuilding = { ...scene(), board: { ...scene().board, pieces: scene().board.pieces.filter((piece) => piece.category !== 'building') } }
    expect(assistedAvailability(noBuilding, CASH1981, 'gunpowder')).toMatchObject({ status: 'ready', warning: 'No building but your own stands on the map, so there is none to destroy.' })
    expect(assistedAvailability(scene(), CASH1981, 'gunpowder')).not.toHaveProperty('warning')
  })
})

describe('Gunpowder on the Pyramids: their owner goes into Anarchy without the government\'s own tech (unofficial ruling 236)', () => {
  const governing = (state: GameState, government: Government): GameState => ({
    ...state,
    players: state.players.map((p) => (p.playerId === KARANDRAS1 ? { ...p, government } : p)),
  })
  const karandras = (state: GameState) => player(state, KARANDRAS1)
  const obsoletePyramids = (state: GameState) => unwrap(press(state, { resources, mode: 'obsolete', wonderPieceId: idOf(state, 'wonders/pyramids') }))

  it('puts the owner in Anarchy and says so; the undo vote gives the government back', () => {
    const state = governing(scene(), 'Monarchy')
    const used = obsoletePyramids(state)
    expect(karandras(used).government).toBe('Anarchy')
    expect(used.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toMatch(/the wonder is disabled; Karandras1 does not know Monarchy without the Pyramids and goes into Anarchy$/)
    expect(used.assistedActions.at(-1)?.effect).toMatchObject({ wonder: { anarchy: { targetId: KARANDRAS1, from: 'Monarchy' } } })
    const undone = unwrap(tryVote(used, 'req-1'))
    expect(karandras(undone).government).toBe('Monarchy')
    expect(undone.log.at(-1)?.publicLog).toContain('back in Monarchy')
  })

  it('leaves a government the owner unlocked with a revealed tech, and Despotism', () => {
    const learned = unwrap(revealTech(unwrap(chooseTech(governing(scene(), 'Monarchy'), { playerId: KARANDRAS1, techName: 'Monarchy' })), { playerId: KARANDRAS1, techName: 'Monarchy' }))
    expect(karandras(obsoletePyramids(learned)).government).toBe('Monarchy')
    expect(karandras(obsoletePyramids(scene())).government).toBe('Despotism')
  })

  it('keeps a revealed Dr. Martin Luther King\'s holder out of Anarchy, with a note that a government must be taken', () => {
    const king = withCardInHand(governing(scene(), 'Monarchy'), 'Dr. Martin Luther King', KARANDRAS1)
    const revealed: GameState = { ...king.state, players: king.state.players.map((p) => p.playerId !== KARANDRAS1 ? p
      : { ...p, items: p.items.map((item) => (item.id === king.itemId ? { ...item, hidden: false } : item)) }) }
    const used = obsoletePyramids(revealed)
    expect(karandras(used).government).toBe('Monarchy')
    expect(used.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toContain('must take a government they unlocked')
  })

  it('leaves the government alone when another wonder of the owner is obsoleted', () => {
    // The Pyramids are out of play already (disabled by hand), so Monarchy is not known; Machu Picchu going changes nothing
    const state = governing(scene(), 'Monarchy')
    const gone = unwrap(setWonderOwner(state, { playerId: CASH1981, pieceId: idOf(state, 'wonders/pyramids'), ownerId: null, disable: true }))
    const used = unwrap(press(gone, { resources, mode: 'obsolete', wonderPieceId: idOf(gone, 'wonders/machupichu') }))
    expect(karandras(used).government).toBe('Monarchy')
    expect(used.log.find((entry) => entry.assistedActionId === 'req-1')?.publicLog).toMatch(/the wonder is disabled$/)
  })

  it('leaves the government alone on undo when the owner has left Anarchy since', () => {
    const used = obsoletePyramids(governing(scene(), 'Monarchy'))
    const moved = governing(used, 'Despotism')
    const undone = unwrap(tryVote(moved, 'req-1'))
    expect(karandras(undone).government).toBe('Despotism')
    expect(undone.log.at(-1)?.publicLog).toContain('has left Anarchy since')
  })
})
