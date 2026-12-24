/**
 * Communism and Defection over HTTP on a square a figure has walked on from: the server loads the game it saved before the walk and
 * rewinds to it. The rules are in `packages/engine/test/communism-pull-back.test.ts`.
 */
import { describe, expect, it } from 'vitest'

import { SQUARE_SIZE, chooseTech, findBoardAsset, mapTop, placePiece, revealTech, slotOrigin, unwrap } from '@civ/engine'

import { createTestApp } from '../src/app.js'
import { inject } from './helpers.js'

/** A two-player game: the second player's army walks two squares south, then draws a card; the first holds `cardName`. */
async function walkedGame(cardName: string) {
  const { app, repo } = await createTestApp()
  const post = (token: string, url: string, payload: unknown) =>
    inject(app, { method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload })
  const register = async (username: string): Promise<string> =>
    (await (await inject(app, { method: 'POST', url: '/api/auth/register', payload: { username, password: 'secret', email: `${username}@example.com`, securityAnswer: 'writing' } })).json<{ token: string }>()).token

  const one = await register('pull-a')
  const gameId = (await (await inject(app, { method: 'POST', url: '/api/games', headers: { authorization: `Bearer ${one}` }, payload: { name: 'pull', numOfPlayers: 2 } })).json<{ id: string }>()).id
  const two = await register('pull-b')
  await post(two, `/api/games/${gameId}/join`, {})

  let state = await repo.findGame(gameId)
  const first = state?.players.find((player) => player.yourTurn)
  if (state === undefined || first === undefined) throw new Error('nobody has the first turn')
  const other = state.players.find((player) => player.playerId !== first.playerId)
  const slot = state.board.slots[0]
  const gift = state.items.find((item) => 'name' in item && item.name === cardName)
  if (other?.color === null || other?.color === undefined || slot === undefined || gift === undefined) throw new Error('setup')
  const starter = first.username === 'pull-a' ? one : two
  const walker = starter === one ? two : one

  const [x, y] = slotOrigin(state.board, slot)
  state = unwrap(placePiece(state, { playerId: first.playerId, assetId: 'tiles/america', x, y }))
  const assetId = `figures/${other.color.toLowerCase()}army`
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error('no army')
  const centre = (column: number, size: number) => Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - size) / 2)
  state = unwrap(placePiece(state, { playerId: other.playerId, assetId, x: centre(1, asset.width), y: mapTop(state.board) + centre(1, asset.height) }))
  const pieceId = state.board.pieces.at(-1)?.id ?? ''
  state = unwrap(placePiece(state, { playerId: first.playerId, assetId: `figures/${first.color?.toLowerCase()}army`, x: centre(0, asset.width), y: mapTop(state.board) + centre(1, asset.height) }))
  state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: first.playerId, techName: 'Communism' })), { playerId: first.playerId, techName: 'Communism' }))
  state = {
    ...state,
    items: state.items.filter((item) => item.id !== gift.id),
    players: state.players.map((player) => player.playerId === first.playerId ? { ...player, items: [...player.items, { ...gift, hidden: true, ownerId: player.playerId }] } : player),
  }
  await repo.saveGame(state)
  expect((await post(starter, `/api/games/${gameId}/turns/done`, { phase: 'CM' })).status).toBe(200)

  const walked = await post(walker, `/api/games/${gameId}/board/pieces/${pieceId}/travel`, { column: 1, row: 3, route: [{ column: 1, row: 2 }, { column: 1, row: 3 }] })
  expect(await walked.text()).not.toContain('"error"')
  const drawn = await post(walker, `/api/games/${gameId}/draw/CULTURE_1`, { confirmedOutOfTurn: true })
  expect(drawn.status).toBe(200)
  const held = (await repo.findGame(gameId))?.players.find((player) => player.playerId === other.playerId)?.items.length
  return { repo, post, gameId, pieceId, starter, held, other: other.playerId, cardId: gift.id }
}

const rowOf = async (repo: Awaited<ReturnType<typeof createTestApp>>['repo'], gameId: string, pieceId: string): Promise<number | undefined> => {
  const game = await repo.findGame(gameId)
  const figure = game?.board.pieces.find((piece) => piece.id === pieceId)
  return game === undefined || figure === undefined ? undefined : Math.floor((figure.y + figure.height / 2 - mapTop(game.board)) / SQUARE_SIZE)
}

describe('Communism after a figure has walked on', () => {
  it('rewinds to the saved game before the walk and leaves the figure on the square', async () => {
    const { repo, post, gameId, pieceId, starter, held, other } = await walkedGame('A Generous Gift')

    const rev = (await repo.findGame(gameId))?.rev
    const locked = await post(starter, `/api/games/${gameId}/actions`, { action: 'communism', requestId: 'lock', rev, args: { square: { column: 1, row: 2 } } })
    expect(await locked.text()).toContain('went back to')

    const after = await repo.findGame(gameId)
    expect(await rowOf(repo, gameId, pieceId)).toBe(2)
    expect(after?.players.find((player) => player.playerId === other)?.items.length).toBe((held ?? 0) - 1)

    // A retry of the same request changes nothing
    const again = await post(starter, `/api/games/${gameId}/actions`, { action: 'communism', requestId: 'lock', rev: after?.rev, args: { square: { column: 1, row: 2 } } })
    expect(again.status).toBe(200)
    expect((await repo.findGame(gameId))?.rev).toBe(after?.rev)
  })
})

describe('a Defection after a figure has walked on', () => {
  it('rewinds to the saved game before the walk and strikes the figure on the square it walked through', async () => {
    const { repo, post, gameId, pieceId, starter, held, other, cardId } = await walkedGame('Defection')

    const rev = (await repo.findGame(gameId))?.rev
    const played = await post(starter, `/api/games/${gameId}/actions`, {
      action: 'playCard', requestId: 'strike', rev, args: { itemId: cardId, targets: [other], defection: { column: 1, row: 2, pieceIds: [pieceId] } },
    })
    expect(await played.text()).toContain('everything done since that walk is undone')

    const after = await repo.findGame(gameId)
    expect(await rowOf(repo, gameId, pieceId)).toBeUndefined()
    expect(after?.players.find((player) => player.playerId === other)?.items.length).toBe((held ?? 0) - 1)
  })
})
