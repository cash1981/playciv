/**
 * Board history, undo and shared state over HTTP.
 *
 * The engine tests cover the rules; these check that the routes wire them up
 * and that two players really see the same board.
 */

import type { App } from '../src/app.js'
import { beforeEach, describe, expect, it } from 'vitest'

import { SQUARE_SIZE, findBoardAsset, mapTop, placePiece, unwrap } from '@civ/engine'
import type { GameState, GreatPersonItem } from '@civ/engine'

import { createTestApp } from '../src/app.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { dropStartMarker, inject } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

async function register(username: string): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      username,
      password: 'secret',
      email: `${username}@example.com`,
      securityAnswer: 'writing',
    },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { token: string }).token
}

/** A started two-player game, and the token of whoever got the first turn. */
async function startedGame(
  name: string,
): Promise<{ gameId: string; starter: string; waiting: string; starterName: string }> {
  const creator = await register(`${name}-a`)
  const created = await inject(app, {
    method: 'POST',
    url: '/api/games',
    headers: bearer(creator),
    payload: { name, numOfPlayers: 2 },
  })
  const gameId = (await created.json() as { id: string }).id

  const other = await register(`${name}-b`)
  await inject(app, {
    method: 'POST',
    url: `/api/games/${gameId}/join`,
    headers: bearer(other),
    payload: {},
  })

  // These tests start from an empty board; the marker has its own test in chat-orders-turns.test.ts
  await dropStartMarker(repo, gameId)
  const state = await repo.findGame(gameId)
  const starterName = state?.players.find((player) => player.yourTurn)?.username
  const starter = starterName === `${name}-a` ? creator : other
  return { gameId, starter, waiting: starter === creator ? other : creator, starterName: starterName ?? '' }
}

const place = (gameId: string, token: string, assetId: string, x: number, y: number) =>
  inject(app, {
    method: 'POST',
    url: `/api/games/${gameId}/board/pieces`,
    headers: bearer(token),
    payload: { assetId, x, y },
  })

describe('player areas', () => {
  it('the view carries one area per player plus the shared Wonders area, below the map', async () => {
    const { gameId, starter } = await startedGame('Areas')
    const view = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(starter),
    })

    const areas = (await view.json() as { boardAreas: { username: string; y: number }[] }).boardAreas
    // Two players, then the shared Wonders area at the right.
    expect(areas).toHaveLength(3)
    expect(areas.at(-1)?.username).toBe('Wonders')
    // The two-player map is 8 rows of 94, so the band starts below the map at 752
    expect(areas.every((area) => area.y > 752)).toBe(true)
  })

  it('a piece dropped in an area tidies into a slot', async () => {
    const { gameId, starter } = await startedGame('Tidy')
    const view = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(starter),
    })
    const area = (await view.json() as { boardAreas: { x: number; y: number }[] }).boardAreas[0]
    if (area === undefined) throw new Error('no area')

    // Drop two huts at the same untidy spot
    await place(gameId, starter, 'resources/hut', area.x + 37, area.y + 61)
    const second = await place(gameId, starter, 'resources/hut', area.x + 37, area.y + 61)

    const pieces = (await second.json() as { board: { pieces: { x: number }[] } }).board.pieces
    expect(pieces).toHaveLength(2)
    expect(pieces[0]?.x).not.toBe(pieces[1]?.x)
  })

  it('rejects a placement once a two-player resource supply is exhausted', async () => {
    const { gameId, starter } = await startedGame('Supply')
    await place(gameId, starter, 'resources/wheat', 0, 0)
    await place(gameId, starter, 'resources/wheat', 0, 0)

    const exhausted = await place(gameId, starter, 'resources/wheat', 0, 0)
    expect(exhausted.status).toBe(409)
    expect((await exhausted.json() as { error: string }).error).toBe('BOARD_ASSET_LIMIT_REACHED')
  })

  it('rejects a third scout of one colour with 409 (issue #204)', async () => {
    const { gameId, starter } = await startedGame('Scouts')
    await place(gameId, starter, 'figures/redscout', 0, 0)
    await place(gameId, starter, 'figures/redscout', 0, 0)

    const third = await place(gameId, starter, 'figures/redscout', 0, 0)
    expect(third.status).toBe(409)
    expect((await third.json() as { error: string }).error).toBe('BOARD_ASSET_LIMIT_REACHED')
  })

  it.each(['figures/whitearmy', 'figures/whitescout'])(
    'answers 403 when a player of the wrong civ places %s (issue #204)',
    async (assetId) => {
      const { gameId, starter } = await startedGame('White')
      const refused = await place(gameId, starter, assetId, 0, 0)
      expect(refused.status).toBe(403)
      expect((await refused.json() as { error: string }).error).toBe('BOARD_ASSET_CIV_ONLY')
    },
  )
})

describe('hand-made changes in the public log (#406)', () => {
  it('logs placing, turning and removing a piece, and says so when the placing is undone', async () => {
    const { gameId, starter, starterName } = await startedGame('ManualLog')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('The game should be stored')
    const civ = state.players.find((player) => player.username === starterName)?.civilization?.name
    const who = civ === undefined ? starterName : `${starterName} - ${civ}`
    const placed = await place(gameId, starter, 'resources/hut', 200, mapTop(state.board) + 300)
    expect(placed.status).toBe(200)
    const view = await placed.json() as { board: { pieces: { id: string; label: string }[] }; log: { publicLog: string }[] }
    const piece = view.board.pieces[0]
    if (piece === undefined) throw new Error('The placed piece should be on the board')
    expect(view.log.at(-1)?.publicLog).toBe(`${who} placed ${piece.label} at C4`)

    const turned = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/pieces/${piece.id}/rotate`, headers: bearer(starter), payload: {} })
    expect(((await turned.json()) as { log: { publicLog: string }[] }).log.at(-1)?.publicLog).toBe(`${who} turned ${piece.label} to 90 degrees`)

    // Undo inside the phase leaves no trace: the line is deleted, with no confirmation needed (#406)
    const logBefore = (await repo.findGame(gameId))?.log.length ?? 0
    const taken = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter) })
    expect(taken.status).toBe(200)
    expect((await repo.findGame(gameId))?.log).toHaveLength(logBefore - 1)
    const again = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/redo`, headers: bearer(starter) })
    expect(again.status).toBe(200)

    const removed = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/pieces/${piece.id}/remove`, headers: bearer(starter), payload: {} })
    expect(((await removed.json()) as { log: { publicLog: string }[] }).log.at(-1)?.publicLog).toBe(`${who} removed ${piece.label} from C4`)
  })
})

describe('history over HTTP', () => {
  it('assigns and disables a wonder through the public board route without deleting its piece', async () => {
    const { gameId, starter } = await startedGame('WonderOwner')
    const placed = await place(gameId, starter, 'wonders/internet', 1300, 1800)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    expect(piece).toBeDefined()
    if (piece === undefined) throw new Error('The placed wonder should be on the board')
    const state = await repo.findGame(gameId)
    expect(state).toBeDefined()
    if (state === undefined) throw new Error('The game should be stored')
    const firstPlayer = state.players[0]
    expect(firstPlayer).toBeDefined()
    if (firstPlayer === undefined) throw new Error('The game should have a player')
    const ownerId = firstPlayer.playerId
    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/owner`,
      headers: bearer(starter),
      payload: { ownerId },
    })
    expect(response.status).toBe(200)
    const view = await response.json() as {
      board: { pieces: { id: string; ownerId?: string }[]; history: { change: { kind: string } }[] }
      log: { publicLog: string }[]
    }
    expect(view.board.pieces.find((candidate) => candidate.id === piece.id)?.ownerId).toBe(ownerId)
    expect(view.board.history.at(-1)?.change.kind).toBe('owner')
    expect(view.log.at(-1)?.publicLog).toBe(`Wonder The Internet is assigned to ${firstPlayer.username}`)

    const secondPlayer = state.players.find((player) => player.playerId !== ownerId)
    expect(secondPlayer).toBeDefined()
    if (secondPlayer === undefined) throw new Error('The game should have another player')
    const reassigned = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/owner`,
      headers: bearer(starter),
      payload: { ownerId: secondPlayer.playerId },
    })
    expect(reassigned.status).toBe(200)
    const reassignedView = await reassigned.json() as {
      board: { pieces: { id: string; ownerId?: string }[] }
      log: { publicLog: string }[]
    }
    expect(reassignedView.board.pieces.find((candidate) => candidate.id === piece.id)?.ownerId).toBe(secondPlayer.playerId)
    expect(reassignedView.log.at(-1)?.publicLog).toBe(`Wonder The Internet is assigned to ${secondPlayer.username}`)

    const disabled = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/owner`,
      headers: bearer(starter),
      payload: { ownerId: null, disable: true },
    })
    expect(disabled.status).toBe(200)
    const disabledView = await disabled.json() as {
      board: {
        pieces: { id: string; ownerId?: string | null; disabled?: boolean }[]
        history: { change: { kind: string; to?: string | null } }[]
      }
      log: { publicLog: string }[]
    }
    expect(disabledView.board.pieces).toHaveLength(1)
    expect(disabledView.board.pieces[0]?.id).toBe(piece.id)
    expect(disabledView.board.pieces[0]?.ownerId).toBeNull()
    expect(disabledView.board.pieces[0]?.disabled).toBe(true)
    expect(disabledView.board.history.at(-1)?.change.kind).toBe('owner')
    expect(disabledView.board.history.at(-1)?.change.to).toBeNull()
    expect(disabledView.log.at(-1)?.publicLog).toBe('The Internet wonder is disabled')

    const persisted = await repo.findGame(gameId)
    expect(persisted?.board.pieces).toHaveLength(1)
    expect(persisted?.board.pieces[0]?.id).toBe(piece.id)
    expect(persisted?.board.pieces[0]?.ownerId).toBeNull()
    expect(persisted?.board.pieces[0]?.disabled).toBe(true)
  })

  it('puts the Pyramids\' owner in Anarchy when the wonder is disabled by hand, and the board Undo stops before it (ruling 236)', async () => {
    const { gameId, starter } = await startedGame('PyramidsDisabled')
    const placed = await place(gameId, starter, 'wonders/pyramids', 1300, 1800)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    const stored = await repo.findGame(gameId)
    const owner = stored?.players[0]
    if (piece === undefined || stored === undefined || owner === undefined) throw new Error('The game should hold the wonder and a player')
    await repo.saveGame({ ...stored, players: stored.players.map((p) => (p.playerId === owner.playerId ? { ...p, government: 'Monarchy' as const } : p)) })
    const assign = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/pieces/${piece.id}/owner`, headers: bearer(starter), payload: { ownerId: owner.playerId } })
    expect(assign.status).toBe(200)

    const disabled = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/pieces/${piece.id}/owner`, headers: bearer(starter), payload: { ownerId: null, disable: true } })
    expect(disabled.status).toBe(200)
    expect((await disabled.json() as { log: { publicLog: string }[] }).log.at(-1)?.publicLog)
      .toBe(`The Pyramids wonder is disabled; ${owner.username} does not know Monarchy without the Pyramids and goes into Anarchy`)
    const after = await repo.findGame(gameId)
    expect(after?.players.find((p) => p.playerId === owner.playerId)?.government).toBe('Anarchy')
    const undo = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter) })
    expect(undo.status).not.toBe(200)
    expect((await repo.findGame(gameId))?.board.pieces.find((p) => p.id === piece.id)?.disabled).toBe(true)
  })

  it('puts the Pyramids\' owner in Anarchy after an enemy figure is put on them (ruling 236)', async () => {
    const { gameId, starter } = await startedGame('PyramidsBlockade')
    const board = (await repo.findGame(gameId))?.board
    if (board === undefined) throw new Error('The game should be stored')
    // The middle of a square on the map, where a figure can blockade a wonder
    const x = 3 * SQUARE_SIZE + 4
    const y = mapTop(board) + 3 * SQUARE_SIZE + 4
    const placed = await place(gameId, starter, 'wonders/pyramids', x, y)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    const stored = await repo.findGame(gameId)
    const [first, second] = stored?.players ?? []
    if (piece === undefined || stored === undefined || first === undefined || second === undefined) throw new Error('The game should hold the wonder and two players')
    await repo.saveGame({
      ...stored,
      players: stored.players.map((p) => (p.playerId === first.playerId ? { ...p, color: 'Blue', government: 'Monarchy' as const } : p.playerId === second.playerId ? { ...p, color: 'Red' } : p)),
    })
    await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/pieces/${piece.id}/owner`, headers: bearer(starter), payload: { ownerId: first.playerId } })
    expect((await repo.findGame(gameId))?.players.find((p) => p.playerId === first.playerId)?.government).toBe('Monarchy')

    const army = await place(gameId, starter, 'figures/redarmy', x, y)
    expect(army.status).toBe(200)
    expect((await repo.findGame(gameId))?.players.find((p) => p.playerId === first.playerId)?.government).toBe('Anarchy')
  })

  it('records every change with a description and a timestamp', async () => {
    const { gameId, starter } = await startedGame('History')
    await place(gameId, starter, 'figures/redarmy', 200, 300)

    const history = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/board/history`,
      headers: bearer(starter),
    })

    const entries = await history.json() as { description: string; at: string }[]
    expect(entries).toHaveLength(1)
    expect(entries[0]?.description).toContain('placed Red army')
    // The server supplies the timestamp; the engine stays pure
    expect(Date.parse(entries[0]?.at ?? '')).not.toBeNaN()
  })

  it('both players see the same history', async () => {
    const { gameId, starter, waiting } = await startedGame('Shared')
    await place(gameId, starter, 'markers/coin1', 100, 100)

    const theirs = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/board/history`,
      headers: bearer(waiting),
    })
    expect(await theirs.json()).toHaveLength(1)
  })

  it('a move records where it came from and went to', async () => {
    const { gameId, starter } = await startedGame('Moves')
    const placed = await place(gameId, starter, 'figures/redarmy', 100, 100)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    if (piece === undefined) throw new Error('no piece')

    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/move`,
      headers: bearer(starter),
      payload: { x: 700, y: 800 },
    })

    const history = (await moved.json() as { board: { history: { description: string }[] } }).board
      .history
    expect(history).toHaveLength(2)
    expect(history[1]?.description).toMatch(/moved Red army from .+ to .+/)
  })

  it('moves a figure by the Movement rules and locks it (issue #302)', async () => {
    const { gameId, starter, starterName } = await startedGame('Travel')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    // Fog is not walked onto: the first slot needs a tile (a tile back has no terrain)
    await place(gameId, starter, 'tiles/tileback', 0, top)
    const placed = await place(gameId, starter, assetId, square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')

    const travelled = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
      headers: bearer(starter),
      payload: { column: 3, row: 1 },
    })
    expect(travelled.status).toBe(200)
    const view = await travelled.json() as {
      board: { pieces: { id: string; movement?: { turn: number; used: number; locked: boolean } }[]; history: { description: string }[] }
    }
    expect(view.board.pieces.find((candidate) => candidate.id === piece.id)?.movement).toMatchObject({
      used: 2,
      locked: true,
    })
    expect(view.board.history.at(-1)?.description).toContain('(2 squares)')

    const again = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
      headers: bearer(starter),
      payload: { column: 3, row: 2 },
    })
    expect(again.status).toBe(400)
    expect((await again.json() as { error: string }).error).toBe('FIGURE_MOVE_ILLEGAL')
  })

  it('travels a stack together along one route and refuses a single figure (issue #362)', async () => {
    const { gameId, starter, starterName } = await startedGame('Group')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const colour = player.color.toLowerCase()
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    const ids: string[] = []
    for (const kind of ['army', 'scout']) {
      const placed = await place(gameId, starter, `figures/${colour}${kind}`, square + 20, top + square + 20)
      const found = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
        (candidate) => candidate.assetId === `figures/${colour}${kind}`,
      )
      if (found === undefined) throw new Error('no piece')
      ids.push(found.id)
    }
    const group = (payload: unknown) =>
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/board/travel-group`,
        headers: bearer(starter),
        payload: payload as Record<string, unknown>,
      })
    expect((await group({ pieceIds: [ids[0]], column: 2, row: 1, route: [{ column: 2, row: 1 }] })).status).toBe(400)
    expect((await group({ pieceIds: ids, column: 2, row: 1, route: 'east' })).status).toBe(400)
    const moved = await group({ pieceIds: ids, column: 2, row: 1, route: [{ column: 2, row: 1 }] })
    expect(moved.status).toBe(200)
    const view = await moved.json() as { board: { history: { description: string }[] } }
    const grouped = view.board.history.length
    expect(grouped).toBeGreaterThanOrEqual(2)

    // One Undo takes the whole group back. It writes to the log, so it is first refused until it is confirmed (#406)
    const asked = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter) })
    expect(asked.status).toBe(409)
    expect((await asked.json() as { error: string }).error).toBe('BOARD_UNDO_LOGGED')
    const undone = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter), payload: { confirm: true } })
    expect(undone.status).toBe(200)
    const after = await undone.json() as { board: { history: unknown[]; pieces: { id: string; x: number }[] } }
    expect(after.board.history.length).toBe(grouped - 2)
    for (const id of ids) expect((after.board.pieces.find((piece) => piece.id === id)?.x ?? 0) < 2 * square).toBe(true)
  })

  it('explores the fog next to a stack together and refuses unknown or foreign figures (issue #362)', async () => {
    const { gameId, starter, starterName } = await startedGame('GroupExplore')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const colour = player.color.toLowerCase()
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    const ids: string[] = []
    for (const kind of ['army', 'scout']) {
      const placed = await place(gameId, starter, `figures/${colour}${kind}`, 3 * square + 20, top + square + 20)
      const found = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
        (candidate) => candidate.assetId === `figures/${colour}${kind}`,
      )
      if (found === undefined) throw new Error('no piece')
      ids.push(found.id)
    }
    const explore = (payload: unknown) =>
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/board/explore-group`,
        headers: bearer(starter),
        payload: payload as Record<string, unknown>,
      })
    expect((await explore({ pieceIds: [ids[0]], column: 4, row: 1 })).status).toBe(400)
    expect((await explore({ pieceIds: ['nope', 'nada'], column: 4, row: 1 })).status).toBeGreaterThanOrEqual(400)
    // A square that is not next to the stack
    expect((await explore({ pieceIds: ids, column: 6, row: 6 })).status).toBe(400)
    const before = state.board.pieces.filter((piece) => piece.category === 'tile').length
    const explored = await explore({ pieceIds: ids, column: 4, row: 1 })
    expect(explored.status).toBe(200)
    const view = await explored.json() as { board: { pieces: { category: string }[] } }
    expect(view.board.pieces.filter((piece) => piece.category === 'tile').length).toBeGreaterThan(before + 1)
  })

  it('travels along an explicit route, records it and refuses a broken one (issue #362)', async () => {
    const { gameId, starter, starterName } = await startedGame('Route')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    const placed = await place(gameId, starter, assetId, square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')
    const travel = (payload: unknown) =>
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
        headers: bearer(starter),
        payload: payload as Record<string, unknown>,
      })

    expect((await travel({ column: 2, row: 2, route: 'north' })).status).toBe(400)
    const jump = await travel({ column: 2, row: 2, route: [{ column: 2, row: 2 }] })
    expect(jump.status).toBe(400)
    expect((await jump.json() as { error: string }).error).toBe('FIGURE_MOVE_ILLEGAL')

    // Outside the Movement phase the free move endpoint places the figure by hand, and the public log says no movement was used
    const freeMove = (x: number, y: number) =>
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/board/pieces/${piece.id}/move`,
        headers: bearer(starter),
        payload: { x, y, snap: false },
      })
    const away = await freeMove(square * 2 + 20, top + square + 20)
    expect(away.status).toBe(200)
    expect((await repo.findGame(gameId))?.log.at(-1)?.publicLog).toMatch(/placed .* army on C2 by hand \(from B2\), without using movement$/)
    expect((await freeMove(square + 30, top + square + 20)).status).toBe(200)

    const route = [{ column: 1, row: 2 }, { column: 2, row: 2 }]
    const moved = await travel({ column: 2, row: 2, route })
    expect(moved.status).toBe(200)
    const view = await moved.json() as {
      board: { history: { description: string; change: { route?: unknown } }[] }
    }
    expect(view.board.history.at(-1)?.change.route).toEqual(route)
    expect(view.board.history.at(-1)?.description).toContain('→ B3 →')
  })

  it('draws the hut a figure ends its move on only when asked, and board Undo takes it back (issue #364)', async () => {
    const { gameId, starter, starterName } = await startedGame('Collect')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    await place(gameId, starter, 'resources/hut', 2 * square + 20, top + square + 20)
    const placed = await place(gameId, starter, assetId, square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')
    // The draw is random: make it a plain resource hut, as a City-state or Friendly Barbarian hut resolves itself (#411)
    const fresh = await repo.findGame(gameId)
    if (fresh === undefined) throw new Error('missing game')
    const wheat = fresh.items.findIndex((item) => item.kind === 'hut' && item.name === 'Wheat')
    const first = fresh.items.findIndex((item) => item.sheetName === 'HUTS')
    const items = [...fresh.items]
    items.splice(first, 0, ...items.splice(wheat, 1))
    await repo.saveGame({ ...fresh, items })

    const travelled = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
      headers: bearer(starter),
      payload: { column: 2, row: 1, collectToken: true },
    })
    expect(travelled.status).toBe(200)
    const view = await travelled.json() as {
      you: { huts: number } | null
      board: { history: { description: string }[] }
    }
    expect(view.board.history).toHaveLength(5)
    expect(view.board.history.at(-1)?.description).toMatch(/moved Hut/)
    const saved = await repo.findGame(gameId)
    expect(saved?.tokenCollections).toHaveLength(1)

    // The draw is taken back in the log, so Undo asks first (#406)
    const asked = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter) })
    expect(asked.status).toBe(409)
    expect((await repo.findGame(gameId))?.tokenCollections).toHaveLength(1)
    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(starter),
      payload: { confirm: true },
    })
    expect(undone.status).toBe(200)
    expect((await repo.findGame(gameId))?.tokenCollections ?? []).toHaveLength(0)
  })

  it.each([
    ['resources/village', true, 200, true],
    // An army does not go onto a village without fighting for it
    ['resources/village', false, 400, false],
    ['resources/hut', true, 200, false],
  ])('an army ending on a %s with fightVillage %s answers %s, with a battle against the barbarians: %s', async (marker, fight, status, battles) => {
    const { gameId, starter, starterName } = await startedGame(`Fight-${marker.slice(10)}-${fight}`)
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    await place(gameId, starter, marker, 2 * square + 20, top + square + 20)
    const placed = await place(gameId, starter, assetId, square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')

    const travelled = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
      headers: bearer(starter),
      payload: { column: 2, row: 1, fightVillage: fight, collectToken: true },
    })
    expect(travelled.status).toBe(status)
    const saved = await repo.findGame(gameId)
    expect(saved?.battle !== null).toBe(battles)
    if (battles) {
      expect(saved?.battle?.defender.kind).toBe('barbarians')
      // The move never drew the token, though it asked to
      expect(saved?.tokenCollections).toBeUndefined()
    } else if (status === 200) {
      // A hut is not fought for: it is drawn as asked
      expect(saved?.tokenCollections).toHaveLength(1)
    } else {
      expect(saved?.tokenCollections).toBeUndefined()
    }
  })

  it('refuses the board Undo of a Chinese hut once its 3 culture is spent, with a 409, and keeps the card and the token', async () => {
    const { gameId, starter, starterName } = await startedGame('Collect-chinese')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    await place(gameId, starter, 'resources/hut', 2 * square + 20, top + square + 20)
    const placed = await place(gameId, starter, assetId, square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')
    const placedState = await repo.findGame(gameId)
    if (placedState === undefined) throw new Error('missing game')
    // The draw is random: make it a plain Wheat hut, as a City-state or Friendly Barbarian hut resolves itself (#411)
    const deck = [...placedState.items]
    deck.splice(deck.findIndex((item) => item.sheetName === 'HUTS'), 0, ...deck.splice(deck.findIndex((item) => item.kind === 'hut' && item.name === 'Wheat'), 1))
    await repo.saveGame({
      ...placedState,
      items: deck,
      players: placedState.players.map((candidate) =>
        candidate.username === starterName
          ? { ...candidate, civilization: { kind: 'civ', name: 'Chinese' } as unknown as typeof candidate.civilization }
          : candidate,
      ),
    })

    const travelled = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
      headers: bearer(starter),
      payload: { column: 2, row: 1, collectToken: true },
    })
    expect(travelled.status).toBe(200)
    const collected = await repo.findGame(gameId)
    if (collected === undefined) throw new Error('missing game')
    expect(collected.players.find((candidate) => candidate.username === starterName)?.stats.culture).toBe(3)

    // The culture is spent: one board Undo alone must not take the card back and let the hut be collected again for 3 more
    await repo.saveGame({
      ...collected,
      players: collected.players.map((candidate) =>
        candidate.username === starterName ? { ...candidate, stats: { ...candidate.stats, culture: 1 } } : candidate,
      ),
    })
    const refused = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter) })
    expect(refused.status).toBe(409)
    const body = await refused.json() as { error: string; message: string }
    expect(body.error).toBe('BOARD_UNDO_TOKEN_CULTURE_SPENT')
    expect(body.message).toContain('culture the hut gave has been spent')
    expect((await repo.findGame(gameId))?.tokenCollections).toHaveLength(1)
  })

  it('disbands a figure that travels onto its own city centre when asked (F&F p. 7)', async () => {
    const { gameId, starter, starterName } = await startedGame('Disband')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const colour = player.color.toLowerCase()
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    await place(gameId, starter, `cities/${colour}city2`, 3 * square + 10, top + square + 10)
    const placed = await place(gameId, starter, `figures/${colour}scout`, square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === `figures/${colour}scout`,
    )
    if (piece === undefined) throw new Error('no piece')

    const disbanded = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/travel`,
      headers: bearer(starter),
      payload: { column: 3, row: 1, disband: true },
    })
    expect(disbanded.status).toBe(200)
    const view = await disbanded.json() as { board: { pieces: { id: string; assetId: string }[]; history: { description: string }[] } }
    expect(view.board.pieces.some((candidate) => candidate.id === piece.id)).toBe(false)
    expect(view.board.pieces.filter((candidate) => candidate.assetId === 'markers/caravan')).toHaveLength(1)
    expect(view.board.history.at(-1)?.description).toMatch(/disbanded .+ sending a caravan to the city/)
  })

  it('explores the fog next to a figure for 1 movement and lays the next tile there (issue #302)', async () => {
    const { gameId, starter, starterName } = await startedGame('Explore')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    const placed = await place(gameId, starter, assetId, 3 * square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')

    const explored = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/explore`,
      headers: bearer(starter),
      payload: { column: 4, row: 1 },
    })
    expect(explored.status).toBe(200)
    const view = await explored.json() as {
      board: { pieces: { id: string; category: string; movement?: { used: number; locked: boolean } }[] }
    }
    expect(view.board.pieces.filter((candidate) => candidate.category === 'tile')).toHaveLength(2)
    expect(view.board.pieces.find((candidate) => candidate.id === piece.id)?.movement).toMatchObject({
      used: 1,
      locked: false,
    })

    const noFog = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/explore`,
      headers: bearer(starter),
      payload: { column: 4, row: 1 },
    })
    expect(noFog.status).toBe(400)
    expect((await noFog.json() as { error: string }).error).toBe('FIGURE_MOVE_ILLEGAL')

    const bad = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/explore`,
      headers: bearer(starter),
      payload: { column: 'x' },
    })
    expect(bad.status).toBe(400)
  })

  it('gives a Spanish explorer a free building, keeps the credit out of every view, and refuses the explore undo once it is spent', async () => {
    const { gameId, starter, starterName } = await startedGame('SpanishExplore')
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const player = state.players.find((candidate) => candidate.username === starterName)
    if (player?.color == null) throw new Error('starter has no colour')
    const assetId = `figures/${player.color.toLowerCase()}army`
    const top = mapTop(state.board)
    const square = state.board.squareSize
    await place(gameId, starter, 'tiles/tileback', 0, top)
    const placed = await place(gameId, starter, assetId, 3 * square + 20, top + square + 20)
    const piece = (await placed.json() as { board: { pieces: { id: string; assetId: string }[] } }).board.pieces.find(
      (candidate) => candidate.assetId === assetId,
    )
    if (piece === undefined) throw new Error('no piece')
    const placedState = await repo.findGame(gameId)
    if (placedState === undefined) throw new Error('missing game')
    await repo.saveGame({
      ...placedState,
      players: placedState.players.map((candidate) =>
        candidate.username === starterName
          ? { ...candidate, civilization: { kind: 'civ', name: 'Spanish' } as unknown as typeof candidate.civilization }
          : candidate,
      ),
    })

    const explored = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/explore`,
      headers: bearer(starter),
      payload: { column: 4, row: 1 },
    })
    expect(explored.status).toBe(200)
    expect(JSON.stringify(await explored.json())).not.toContain('spanishFreeBuildings')
    const stored = await repo.findGame(gameId)
    expect(stored?.spanishFreeBuildings).toHaveLength(1)

    // The credit is spent: the board Undo of the tile must not take it back and let the tile be explored again
    if (stored === undefined) throw new Error('missing game')
    await repo.saveGame({
      ...stored,
      assistedActions: [
        ...stored.assistedActions,
        { kind: 'spanishBuild', status: 'applied', playerId: player.playerId, effect: { kind: 'harvest', historyId: 'none' } } as unknown as (typeof stored.assistedActions)[number],
      ],
    })
    let refused: { status: number; error?: string } | undefined
    for (let step = 0; step < 8 && refused === undefined; step += 1) {
      const undone = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/undo`, headers: bearer(starter) })
      if (undone.status !== 200) refused = { status: undone.status, error: (await undone.json() as { error: string }).error }
    }
    expect(refused).toEqual({ status: 409, error: 'BOARD_UNDO_SPANISH_BUILDING_USED' })
    expect((await repo.findGame(gameId))?.spanishFreeBuildings).toHaveLength(1)
  })

  it('keeps a piece moved in a player area at the requested spot (issue #100)', async () => {
    const { gameId, starter } = await startedGame('AreaMove')
    const view = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(starter),
    })
    const area = (await view.json() as { boardAreas: { x: number; y: number }[] }).boardAreas[0]
    if (area === undefined) throw new Error('no area')

    const placed = await place(gameId, starter, 'resources/hut', area.x + 40, area.y + 61)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    if (piece === undefined) throw new Error('no piece')

    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/move`,
      headers: bearer(starter),
      payload: { x: area.x + 46, y: area.y + 55 },
    })

    const pieces = (await moved.json() as { board: { pieces: { x: number; y: number }[] } }).board.pieces
    // A move keeps the exact spot; only a new placement from the palette tidies into the area grid.
    expect(pieces[0]).toEqual(expect.objectContaining({ x: area.x + 46, y: area.y + 55 }))
  })

  it('passes snap: false through to the engine, so a map tile keeps the requested spot (issue #193)', async () => {
    const { gameId, starter } = await startedGame('SnapFalse')
    const placed = await place(gameId, starter, 'tiles/England', 300, 300)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    if (piece === undefined) throw new Error('no piece')

    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/move`,
      headers: bearer(starter),
      payload: { x: 10, y: 10, snap: false },
    })

    const pieces = (await moved.json() as { board: { pieces: { id: string; x: number; y: number }[] } }).board.pieces
    // Without `snap: false` a map tile would snap to the nearest slot origin; the
    // route must forward the field rather than always snapping.
    expect(pieces.find((candidate) => candidate.id === piece.id)).toEqual(
      expect.objectContaining({ x: 10, y: 10 }),
    )
  })
})

describe('undo over HTTP', () => {
  it('takes back the last change', async () => {
    const { gameId, starter } = await startedGame('Undo')
    await place(gameId, starter, 'figures/redarmy', 200, 300)

    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(starter),
      payload: {},
    })

    const board = (await undone.json() as { board: { pieces: unknown[]; history: unknown[] } }).board
    expect(undone.status).toBe(200)
    expect(board.pieces).toHaveLength(0)
    expect(board.history).toHaveLength(0)
  })

  it('the other player cannot undo your change', async () => {
    const { gameId, starter, waiting } = await startedGame('UndoOther')
    await place(gameId, starter, 'figures/redarmy', 200, 300)

    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(waiting),
      payload: {},
    })
    expect(undone.status).toBe(403)
    expect((await undone.json() as { error: string }).error).toBe('BOARD_UNDO_NOT_YOURS')

    // The refused undo must not have touched the board at all
    const board = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/board`,
      headers: bearer(starter),
    })
    const current = await board.json() as { pieces: unknown[]; history: unknown[] }
    expect(current.pieces).toHaveLength(1)
    expect(current.history).toHaveLength(1)
  })

  it('an empty history gives 412', async () => {
    const { gameId, starter } = await startedGame('NothingToUndo')
    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(starter),
      payload: {},
    })

    expect(undone.status).toBe(412)
    expect((await undone.json() as { error: string }).error).toBe('NOTHING_TO_UNDO_ON_BOARD')
  })
})

describe('redo over HTTP', () => {
  it('brings back the change undo just took away', async () => {
    const { gameId, starter } = await startedGame('Redo')
    await place(gameId, starter, 'figures/redarmy', 200, 300)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(starter),
      payload: {},
    })

    const redone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/redo`,
      headers: bearer(starter),
      payload: {},
    })

    const board = (await redone.json() as { board: { pieces: unknown[]; history: unknown[] } }).board
    expect(redone.status).toBe(200)
    expect(board.pieces).toHaveLength(1)
    expect(board.history).toHaveLength(1)
  })

  it('is available to the other player too', async () => {
    const { gameId, starter, waiting } = await startedGame('RedoOther')
    await place(gameId, starter, 'figures/redarmy', 200, 300)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(starter),
      payload: {},
    })

    const redone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/redo`,
      headers: bearer(waiting),
      payload: {},
    })
    expect(redone.status).toBe(200)
  })

  it('is cleared by a further change and gives 412', async () => {
    const { gameId, starter } = await startedGame('RedoCleared')
    await place(gameId, starter, 'figures/redarmy', 200, 300)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/undo`,
      headers: bearer(starter),
      payload: {},
    })
    await place(gameId, starter, 'figures/bluearmy', 400, 400)

    const redone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/redo`,
      headers: bearer(starter),
      payload: {},
    })

    expect(redone.status).toBe(412)
    expect((await redone.json() as { error: string }).error).toBe('NOTHING_TO_REDO_ON_BOARD')
  })
})

describe('rotation over HTTP', () => {
  it('turns a quarter step when no angle is given', async () => {
    const { gameId, starter } = await startedGame('Rotate')
    const placed = await place(gameId, starter, 'tiles/tile01', 0, 0)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    if (piece === undefined) throw new Error('no piece')

    const turned = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/rotate`,
      headers: bearer(starter),
      payload: {},
    })
    const pieces = (await turned.json() as { board: { pieces: { rotation: number }[] } }).board.pieces
    expect(pieces[0]?.rotation).toBe(90)
  })

  it('rejects an angle that is not a quarter turn', async () => {
    const { gameId, starter } = await startedGame('BadAngle')
    const placed = await place(gameId, starter, 'tiles/tile01', 0, 0)
    const piece = (await placed.json() as { board: { pieces: { id: string }[] } }).board.pieces[0]
    if (piece === undefined) throw new Error('no piece')

    const turned = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${piece.id}/rotate`,
      headers: bearer(starter),
      payload: { rotation: 45 },
    })
    expect(turned.status).toBe(400)
  })
})

describe('Great Person blockade over HTTP (issue #418)', () => {
  it('marks one of two faceup Builder cards when an enemy figure stands on a token, and gives it back when the figure goes', async () => {
    const { gameId, starter, waiting, starterName } = await startedGame('GpBlock')
    let state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game missing')
    const mine = state.players.find((player) => player.username === starterName)
    const theirs = state.players.find((player) => player.username !== starterName)
    if (mine === undefined || theirs === undefined) throw new Error('no players')
    const card = (name: string): GreatPersonItem => ({
      id: `gp-${name}`, itemNumber: name.length, kind: 'greatperson', sheetName: 'GREAT_PERSON', name, type: 'Builder or Inventor',
      description: null, used: false, hidden: false, ownerId: mine.playerId,
    })
    state = {
      ...state,
      players: state.players.map((player) => (player.playerId === mine.playerId
        ? { ...player, color: 'Red', items: [...player.items, card('Henry Ford'), card('Frank Lloyd Wright')] }
        : player.playerId === theirs.playerId ? { ...player, color: 'Blue' } : player)),
    }
    const square = (column: number, row: number, assetId: string): { x: number; y: number } => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`no asset ${assetId}`)
      return { x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2, y: mapTop(state?.board as GameState['board']) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2 }
    }
    for (const [column, row] of [[3, 3], [6, 6]] as const) {
      state = unwrap(placePiece(state, { playerId: mine.playerId, assetId: 'great people/builder', ...square(column, row, 'great people/builder') }))
    }
    await repo.saveGame(state)

    const at = square(3, 3, 'figures/bluearmy')
    const placed = await place(gameId, waiting, 'figures/bluearmy', at.x, at.y)
    expect(placed.status).toBe(200)
    const marks = async (): Promise<string[]> =>
      ((await repo.findGame(gameId))?.players.find((player) => player.playerId === mine.playerId)?.items ?? [])
        .flatMap((item) => (item.kind === 'greatperson' && item.blockaded === true ? [item.name] : []))
    expect(await marks()).toHaveLength(1)

    // Any later action leaves the same card out
    const before = await marks()
    expect((await inject(app, { method: 'POST', url: `/api/games/${gameId}/note`, headers: bearer(starter), payload: { note: 'x' } })).status).toBe(200)
    expect(await marks()).toEqual(before)

    const piece = (await repo.findGame(gameId))?.board.pieces.find((candidate) => candidate.assetId === 'figures/bluearmy')
    const removed = await inject(app, { method: 'POST', url: `/api/games/${gameId}/board/pieces/${piece?.id}/remove`, headers: bearer(waiting), payload: {} })
    expect(removed.status).toBe(200)
    expect(await marks()).toEqual([])
  })

  it('draws the marks for a save that has none before the view is built', async () => {
    const { gameId, starter, starterName } = await startedGame('GpStale')
    let state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game missing')
    const mine = state.players.find((player) => player.username === starterName)
    const theirs = state.players.find((player) => player.username !== starterName)
    if (mine === undefined || theirs === undefined) throw new Error('no players')
    const card = (name: string): GreatPersonItem => ({
      id: `gp-${name}`, itemNumber: name.length, kind: 'greatperson', sheetName: 'GREAT_PERSON', name, type: 'Builder or Inventor',
      description: null, used: false, hidden: false, ownerId: mine.playerId,
    })
    state = {
      ...state,
      players: state.players.map((player) => (player.playerId === mine.playerId
        ? { ...player, color: 'Red', items: [...player.items, card('Henry Ford'), card('Frank Lloyd Wright')] }
        : player.playerId === theirs.playerId ? { ...player, color: 'Blue' } : player)),
    }
    const at = (column: number, row: number, assetId: string): { x: number; y: number } => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`no asset ${assetId}`)
      return { x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2, y: mapTop(state?.board as GameState['board']) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2 }
    }
    for (const [owner, asset, column, row] of [[mine.playerId, 'great people/builder', 3, 3], [mine.playerId, 'great people/builder', 6, 6], [theirs.playerId, 'figures/bluearmy', 3, 3]] as const) {
      state = unwrap(placePiece(state, { playerId: owner, assetId: asset, ...at(column, row, asset) }))
    }
    await repo.saveGame(state)

    const view = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(starter) })
    const items = (await view.json() as { you: { items: { kind: string; blockaded?: boolean }[] } }).you.items
    expect(items.filter((item) => item.kind === 'greatperson' && item.blockaded === true)).toHaveLength(1)
    // Nothing was written by the read
    const stored = (await repo.findGame(gameId))?.players.find((player) => player.playerId === mine.playerId)?.items ?? []
    expect(stored.some((item) => item.kind === 'greatperson' && item.blockaded === true)).toBe(false)
  })

  it('refuses a card the blockade picked on a save that has no marks yet', async () => {
    const { gameId, starter, starterName } = await startedGame('GpPlay')
    let state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game missing')
    const mine = state.players.find((player) => player.username === starterName)
    const theirs = state.players.find((player) => player.username !== starterName)
    if (mine === undefined || theirs === undefined) throw new Error('no players')
    const cards = ['Valmiki', 'Jerry Garcia'].map((name) => {
      const card = state?.items.find((item) => item.kind === 'greatperson' && item.name === name)
      if (card === undefined) throw new Error(`no ${name} in the deck`)
      return card
    })
    const ids = new Set(cards.map((card) => card.id))
    state = {
      ...state,
      items: state.items.filter((item) => !ids.has(item.id)),
      players: state.players.map((player) => {
        if (player.playerId === theirs.playerId) return { ...player, color: 'Blue' }
        if (player.playerId !== mine.playerId) return player
        return { ...player, color: 'Red', items: [...player.items, ...cards.map((card) => ({ ...card, hidden: true, ownerId: mine.playerId }))] }
      }),
    }
    const at = (column: number, row: number, assetId: string): { x: number; y: number } => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`no asset ${assetId}`)
      return { x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2, y: mapTop(state?.board as GameState['board']) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2 }
    }
    // Two Artist tokens, an enemy army on one, two Artist cards: one card is out, and this save has no marks yet
    for (const [owner, asset, column, row] of [[mine.playerId, 'great people/artist', 3, 3], [mine.playerId, 'great people/artist', 6, 6], [theirs.playerId, 'figures/bluearmy', 3, 3]] as const) {
      state = unwrap(placePiece(state, { playerId: owner, assetId: asset, ...at(column, row, asset) }))
    }
    await repo.saveGame(state)

    interface PlayView { rev: number; you: { playableCards: { itemId: string; name: string; status: string }[] } }
    const read = async (): Promise<PlayView> => (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(starter) })).json<PlayView>()
    const listed = (await read()).you.playableCards.filter((card) => card.name === 'Valmiki' || card.name === 'Jerry Garcia')
    const out = listed.find((card) => card.status === 'unavailable')
    const free = listed.find((card) => card.status !== 'unavailable')
    expect(listed).toHaveLength(2)
    if (out === undefined || free === undefined) throw new Error('one card should be out of play')

    const play = async (itemId: string, requestId: string) =>
      inject(app, { method: 'POST', url: `/api/games/${gameId}/actions`, headers: bearer(starter), payload: { action: 'playCard', requestId, rev: (await read()).rev, args: { itemId, targets: [] } } })
    // The out card is refused for the blockade (not for the phase), whichever of the two the seeded pick took
    const refused = await play(out.itemId, 'gp-out')
    expect(refused.status).not.toBe(200)
    expect(await refused.text()).toContain('blockades one of your Artist or Thinker Great Person tokens')
    const stored = (await repo.findGame(gameId))?.players.find((player) => player.playerId === mine.playerId)?.items ?? []
    expect(stored.find((item) => item.id === out.itemId)?.hidden).toBe(true)
    expect(free.status).not.toBe('unavailable')
  })
})
