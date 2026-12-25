/**
 * Cancellation over HTTP (issues #301, #336): `POST /api/games/:id/cancellations` cancels another player's city action
 * with Mark Twain at once and rewinds the game to the stored revision before it; Dr. Martin Luther King can undo that.
 * The rules are in `packages/engine/test/cancellation.test.ts`; these check the wiring: the revision lookup, the refusal
 * when somebody else has saved a revision since, and that the game is saved as a new revision.
 */

import type { App } from '../src/app.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SQUARE_SIZE, areaAt, boardAreas, chooseTech, mapTop, placePiece, playerAreas, revealTech, setWonderOwner, slotOrigin, unwrap } from '@civ/engine'

import { createTestApp } from '../src/app.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { revisionSnapshot } from '../src/context.js'
import { inject } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

interface View {
  readonly rev: number
  readonly assistedActions: readonly { id: string; kind: string; status: string; logId: string; text: string }[]
}

async function register(username: string): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'secret', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { token: string }).token
}

const view = async (gameId: string, token: string): Promise<View> =>
  (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(token) })).json<View>()

const post = (token: string, url: string, payload: unknown) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

interface Table {
  readonly gameId: string
  readonly starter: string
  readonly other: string
  readonly starterId: string
  readonly otherId: string
  readonly cityId: string
  readonly twainId: string
  readonly kingId: string
}

/** A started two-player game: the starter has a city on B2 of America, City Management is open and the other player holds Mark Twain. */
async function table(name: string): Promise<Table> {
  const creator = await register(`${name}-a`)
  const created = await inject(app, { method: 'POST', url: '/api/games', headers: bearer(creator), payload: { name, numOfPlayers: 2 } })
  const gameId = (await created.json() as { id: string }).id
  const joiner = await register(`${name}-b`)
  await post(joiner, `/api/games/${gameId}/join`, {})

  const found = await repo.findGame(gameId)
  const starterPlayer = found?.players.find((player) => player.yourTurn)
  if (found === undefined || starterPlayer === undefined) throw new Error('nobody has the first turn')
  const starter = starterPlayer.username === `${name}-a` ? creator : joiner
  const other = starter === creator ? joiner : creator
  let state = await repo.findGame(gameId)
  if (state === undefined) throw new Error('game missing')
  const colour = state.players.find((player) => player.playerId === starterPlayer.playerId)?.color
  const slot = state.board.slots[0]
  if (colour === null || colour === undefined || slot === undefined) throw new Error('no colour or slot')
  const [x, y] = slotOrigin(state.board, slot)
  state = unwrap(placePiece(state, { playerId: starterPlayer.playerId, assetId: 'tiles/america', x, y }))
  state = unwrap(
    placePiece(state, {
      playerId: starterPlayer.playerId,
      assetId: `cities/${colour.toLowerCase()}city2`,
      x: 1 * SQUARE_SIZE + 4,
      y: mapTop(state.board) + 1 * SQUARE_SIZE + 4,
    }),
  )
  const cityId = state.board.pieces.at(-1)?.id ?? ''
  const otherPlayer = state.players.find((player) => player.playerId !== starterPlayer.playerId)
  const twain = state.items.find((item) => item.kind === 'greatperson' && item.name === 'Mark Twain')
  const king = state.items.find((item) => item.kind === 'greatperson' && item.name === 'Dr. Martin Luther King')
  if (otherPlayer === undefined || twain === undefined || king === undefined) throw new Error('no Mark Twain or King card in the fixture')
  state = {
    ...state,
    items: state.items.filter((item) => item.id !== twain.id && item.id !== king.id),
    players: state.players.map((player) =>
      player.playerId === otherPlayer.playerId ? { ...player, items: [...player.items, { ...twain, hidden: true, ownerId: otherPlayer.playerId }] }
        : { ...player, items: [...player.items, { ...king, hidden: true, ownerId: player.playerId }] },
    ),
  }
  await repo.saveGame(state)
  // Through the route, so the history starts from the game with the city and the card in place
  expect((await post(starter, `/api/games/${gameId}/turns/done`, { phase: 'TRADE' })).status).toBe(200)
  return { gameId, starter, other, starterId: starterPlayer.playerId, otherId: otherPlayer.playerId, cityId, twainId: twain.id, kingId: king.id }
}

const startProgram = async (t: Table, requestId: string) =>
  post(t.starter, `/api/games/${t.gameId}/actions`, {
    action: 'startBuildingProgram',
    requestId,
    rev: (await view(t.gameId, t.starter)).rev,
    cityPieceId: t.cityId,
  })

const logIdOf = async (t: Table, requestId: string): Promise<string> => {
  const record = (await view(t.gameId, t.starter)).assistedActions.find((action) => action.id === requestId)
  if (record === undefined) throw new Error('no such action')
  return record.logId
}

const cancelWith = (token: string, t: Table, payload: Record<string, unknown>) =>
  post(token, `/api/games/${t.gameId}/cancellations`, payload)

/** The owner of the cancelled action answers whether what was played after it is undone too. */
const answerLater = async (t: Table, undo: boolean, requestId = 'answer') =>
  post(t.starter, `/api/games/${t.gameId}/cancellations/answer`, { undo, requestId, rev: (await repo.findGame(t.gameId))?.rev })

describe('cancellation over HTTP', () => {
  it('refuses an admin participant a cancellation after the game ends without removing correction privileges', async () => {
    const t = await table('Ended')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    await repo.updatePlayer(t.otherId, { role: 'admin' })
    expect((await post(t.other, `/api/games/${t.gameId}/end`, { winner: 'Ended-a' })).status).toBe(200)
    const before = await repo.findGame(t.gameId)
    expect(before?.active).toBe(false)
    const revisions = await repo.listGameRevisionSummaries(t.gameId)
    const response = await cancelWith(t.other, t, { itemId: t.twainId, logId: await logIdOf(t, 'sp-1'), rev: before?.rev, requestId: 'ended' })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ message: 'A cancellation cannot be made in an inactive game.' })
    expect(await repo.findGame(t.gameId)).toEqual(before)
    expect(await repo.listGameRevisionSummaries(t.gameId)).toEqual(revisions)
    expect((await post(t.other, `/api/games/${t.gameId}/note`, { note: 'Admin correction' })).status).toBe(200)
    expect((await post(t.starter, `/api/games/${t.gameId}/note`, { note: 'Not allowed' })).status).toBe(409)
  })

  it('does not bring an old username back by rewinding to a state saved before a rename', async () => {
    const t = await table('Renamed')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    const renamed = await inject(app, {
      method: 'PUT', url: '/api/auth/me/username', headers: bearer(t.starter),
      payload: { username: 'Newname', currentPassword: 'secret' },
    })
    expect(renamed.status).toBe(200)
    const before = await repo.findGame(t.gameId)
    const oldName = before?.players.find((player) => player.playerId === t.starterId)?.username
    expect(oldName).not.toBe('Newname')

    const response = await cancelWith(t.other, t, { itemId: t.twainId, logId, requestId: 'cancel', rev: before?.rev })
    expect(response.status).toBe(200)

    const after = await repo.findGame(t.gameId)
    expect(after?.players.find((player) => player.playerId === t.starterId)?.username).toBe('Newname')
    expect(Object.values(after?.publicTurns ?? {}).map((turn) => turn.username)).not.toContain(oldName)
    expect(Object.keys(after?.publicTurns ?? {}).some((key) => key.endsWith(oldName!))).toBe(false)
  })

  it('cancels at once, saves one new revision and answers a stale retry unchanged', async () => {
    const t = await table('Rewind')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    const before = await repo.findGame(t.gameId)
    expect(before?.board.pieces.some((piece) => piece.assetId === 'markers/Building Program')).toBe(true)

    const request = { itemId: t.twainId, logId, requestId: 'cancel', rev: before?.rev }
    const response = await cancelWith(t.other, t, request)
    const answer = response.status === 200 ? '' : JSON.stringify(await response.json())
    expect([response.status, answer]).toEqual([200, ''])

    const after = await repo.findGame(t.gameId)
    // The Building Program marker the action placed is gone, the action stays as cancelled and Twain is discarded
    expect(after?.board.pieces.some((piece) => piece.assetId === 'markers/Building Program')).toBe(false)
    expect(after?.assistedActions.map((record) => record.status)).toEqual(['cancelled'])
    expect(after?.players.find((player) => player.playerId === t.otherId)?.items.some((item) => item.id === t.twainId)).toBe(false)
    expect(after?.discardedItems.some((item) => item.id === t.twainId)).toBe(true)
    expect(after?.log.at(-1)?.publicLog).toContain('cancelled')
    // It is a new revision of the game, never the old counter reused
    expect(after?.rev).toBe((before?.rev ?? 0) + 1)
    expect((await view(t.gameId, t.starter)).assistedActions.map((action) => action.status)).toEqual(['cancelled'])
    // The same request again, on the old revision: answered, nothing saved
    expect((await cancelWith(t.other, t, request)).status).toBe(200)
    expect((await repo.findGame(t.gameId))?.rev).toBe(after?.rev)
  })

  it("writes Henry Ford's point into Movement when he is revealed and leaves it alone when a cancellation rewinds the game", async () => {
    const t = await table('Ford')
    let state = await repo.findGame(t.gameId)
    if (state === undefined) throw new Error('game missing')
    const ford = state.items.find((item) => item.kind === 'greatperson' && item.name === 'Henry Ford')
    if (ford === undefined) throw new Error('no Henry Ford in the fixture')
    state = {
      ...state,
      items: state.items.filter((item) => item.id !== ford.id),
      players: state.players.map((player) => player.playerId === t.starterId
        ? { ...player, items: [...player.items, { ...ford, hidden: true, ownerId: t.starterId }] } : player),
    }
    await repo.saveGame(state)
    expect((await post(t.starter, `/api/games/${t.gameId}/note`, { note: 'ready' })).status).toBe(200)
    const mvmtBefore = (await repo.findGame(t.gameId))?.players.find((p) => p.playerId === t.starterId)?.stats.mvmt ?? ''
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')

    // The reveal writes his point, once, through the route
    expect((await post(t.starter, `/api/games/${t.gameId}/items/reveal`, { sheetName: 'GREAT_PERSON', name: 'Henry Ford' })).status).toBe(200)
    const revealed = (await repo.findGame(t.gameId))?.players.find((p) => p.playerId === t.starterId)
    expect(revealed?.stats.mvmt).toBe(String(Number(mvmtBefore) + 1))
    expect(revealed?.stats.henryFordInMovement).toBe('written')

    // The cancellation rewinds to the game before the reveal: card and Movement come back together and are not adjusted again
    const rev = (await view(t.gameId, t.other)).rev
    expect((await cancelWith(t.other, t, { itemId: t.twainId, logId, rev, requestId: 'cancel-ford' })).status).toBe(200)
    expect((await answerLater(t, true)).status).toBe(200)
    const after = (await repo.findGame(t.gameId))?.players.find((p) => p.playerId === t.starterId)
    expect(after?.items.find((item) => item.id === ford.id)?.hidden).toBe(true)
    expect(after?.stats.mvmt).toBe(mvmtBefore)
    expect(after?.stats.henryFordInMovement).toBeUndefined()
  })

  it('cancels with Writing and a Spy: the same rewind, the Spy is spent, and a bad payment is refused', async () => {
    const t = await table('Writing')
    let state = await repo.findGame(t.gameId)
    if (state === undefined) throw new Error('game missing')
    const hut = state.items.find((item) => item.kind === 'hut' && item.name === 'Spy')
    if (hut === undefined) throw new Error('no Spy hut in the fixture')
    state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: t.otherId, techName: 'Writing' })), { playerId: t.otherId, techName: 'Writing' }))
    state = {
      ...state,
      items: state.items.filter((item) => item.id !== hut.id),
      players: state.players.map((player) => player.playerId === t.otherId
        ? { ...player, items: [...player.items, { ...hut, hidden: true, ownerId: t.otherId }] } : player),
    }
    await repo.saveGame(state)
    // A saved revision with the tech and the Spy in it, so the history before the action holds them
    expect((await post(t.other, `/api/games/${t.gameId}/note`, { note: 'ready' })).status).toBe(200)
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    const rev = (await view(t.gameId, t.other)).rev
    const spy = { resource: 'Spy', kind: 'hut', id: hut.id }

    // The route refuses a card and a tech together, a payment that is not a Spy and a missing Spy
    expect((await cancelWith(t.other, t, { logId, itemId: t.twainId, tech: 'Writing', payment: spy, rev, requestId: 'bad-1' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...spy, resource: 'Iron' }, rev, requestId: 'bad-2' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', rev, requestId: 'bad-3' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...spy, id: 'nope' }, rev, requestId: 'bad-4' })).status).toBe(400)

    const response = await cancelWith(t.other, t, { logId, tech: 'Writing', payment: spy, rev, requestId: 'writing' })
    const answer = response.status === 200 ? '' : JSON.stringify(await response.json())
    expect([response.status, answer]).toEqual([200, ''])
    const after = await repo.findGame(t.gameId)
    expect(after?.board.pieces.some((piece) => piece.assetId === 'markers/Building Program')).toBe(false)
    expect(after?.assistedActions.map((record) => record.status)).toEqual(['cancelled'])
    expect(after?.discardedItems.some((item) => item.id === hut.id)).toBe(true)
    // Twain was not spent: the cancel used the tech
    expect(after?.players.find((player) => player.playerId === t.otherId)?.items.some((item) => item.id === t.twainId)).toBe(true)
    expect(after?.cancellations?.events).toMatchObject([{ kind: 'cancel', tech: 'Writing', payment: spy }])
    // The same request again answers the same and saves nothing
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: spy, rev, requestId: 'writing' })).status).toBe(200)
    expect((await repo.findGame(t.gameId))?.rev).toBe(after?.rev)
  })

  it('cancels with Writing and two resources through The Kremlin: both are spent, and a half-named pair is refused', async () => {
    const t = await table('WritingKremlin')
    let state = await repo.findGame(t.gameId)
    if (state === undefined) throw new Error('game missing')
    const huts = ['Iron', 'Wheat'].map((name) => state?.items.find((item) => item.kind === 'hut' && item.name === name))
    const given = huts.flatMap((hut) => hut === undefined ? [] : [hut])
    if (given.length !== 2) throw new Error('no Iron or Wheat hut in the fixture')
    state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: t.otherId, techName: 'Writing' })), { playerId: t.otherId, techName: 'Writing' }))
    const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === t.otherId)
    if (area === undefined) throw new Error('no player area')
    state = unwrap(placePiece(state, { playerId: t.otherId, assetId: 'wonders/kremlin', x: area.x + 20, y: area.y + 80 }))
    const wonder = state.board.pieces.at(-1)
    if (wonder === undefined) throw new Error('wonder was not placed')
    state = unwrap(setWonderOwner(state, { playerId: t.otherId, pieceId: wonder.id, ownerId: t.otherId }))
    state = {
      ...state,
      items: state.items.filter((item) => !given.some((hut) => hut.id === item.id)),
      players: state.players.map((player) => player.playerId === t.otherId
        ? { ...player, items: [...player.items, ...given.map((hut) => ({ ...hut, hidden: true, ownerId: t.otherId }))] } : player),
    }
    await repo.saveGame(state)
    expect((await post(t.other, `/api/games/${t.gameId}/note`, { note: 'ready' })).status).toBe(200)
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    const rev = (await view(t.gameId, t.other)).rev
    const [first, second] = given
    if (first === undefined || second === undefined) throw new Error('no huts')
    const pair = { resource: 'Spy', kind: 'kremlin', id: first.id, second: second.id }

    // `second` belongs to the kremlin kind only, and the kind needs it, as another id than the first
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { resource: 'Spy', kind: 'kremlin', id: first.id }, rev, requestId: 'bad-1' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...pair, second: first.id }, rev, requestId: 'bad-2' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...pair, kind: 'hut' }, rev, requestId: 'bad-3' })).status).toBe(400)

    const response = await cancelWith(t.other, t, { logId, tech: 'Writing', payment: pair, rev, requestId: 'writing' })
    const answer = response.status === 200 ? '' : JSON.stringify(await response.json())
    expect([response.status, answer]).toEqual([200, ''])
    const after = await repo.findGame(t.gameId)
    expect(after?.assistedActions.map((record) => record.status)).toEqual(['cancelled'])
    expect(given.every((hut) => after?.discardedItems.some((item) => item.id === hut.id))).toBe(true)
    expect(after?.cancellations?.events).toMatchObject([{ kind: 'cancel', tech: 'Writing', payment: pair }])
  })

  it('cancels with Writing and A Gift from Afar as the Spy: giftTo is forwarded, the coin is given, and a bad giftTo is refused', async () => {
    const t = await table('WritingGift')
    let state = await repo.findGame(t.gameId)
    if (state === undefined) throw new Error('game missing')
    const gift = state.items.find((item) => item.kind.startsWith('culture') && 'name' in item && item.name === 'A Gift from Afar')
    if (gift === undefined) throw new Error('no A Gift from Afar in the fixture')
    state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: t.otherId, techName: 'Writing' })), { playerId: t.otherId, techName: 'Writing' }))
    state = {
      ...state,
      items: state.items.filter((item) => item.id !== gift.id),
      players: state.players.map((player) => player.playerId === t.otherId
        ? { ...player, items: [...player.items, { ...gift, hidden: true, ownerId: t.otherId }] } : player),
    }
    await repo.saveGame(state)
    expect((await post(t.other, `/api/games/${t.gameId}/note`, { note: 'ready' })).status).toBe(200)
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    const rev = (await view(t.gameId, t.other)).rev
    const card = { resource: 'Spy', kind: 'card', id: gift.id }

    // giftTo is for a card only, a plain id, and the Gift needs it
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...card, giftTo: 'bad id!' }, rev, requestId: 'bad-1' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...card, kind: 'hut', giftTo: t.starterId }, rev, requestId: 'bad-2' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...card, skipGift: true }, rev, requestId: 'bad-3' })).status).toBe(400)
    const missing = await cancelWith(t.other, t, { logId, tech: 'Writing', payment: card, rev, requestId: 'bad-4' })
    expect(missing.status).toBe(400)
    expect(JSON.stringify(await missing.json())).toContain('who receives the coin token of A Gift from Afar')
    expect((await cancelWith(t.other, t, { logId, tech: 'Writing', payment: { ...card, giftTo: t.otherId }, rev, requestId: 'bad-5' })).status).toBe(400)

    const payment = { ...card, giftTo: t.starterId }
    const sheetBefore = (await repo.findGame(t.gameId))?.players.find((p) => p.playerId === t.starterId)?.stats.coinSources.sheet ?? 0
    const response = await cancelWith(t.other, t, { logId, tech: 'Writing', payment, rev, requestId: 'writing' })
    const answer = response.status === 200 ? '' : JSON.stringify(await response.json())
    expect([response.status, answer]).toEqual([200, ''])
    const after = await repo.findGame(t.gameId)
    expect(after?.assistedActions.map((record) => record.status)).toEqual(['cancelled'])
    expect(after?.discardedItems.some((item) => item.id === gift.id)).toBe(true)
    expect(after?.cancellations?.events).toMatchObject([{ kind: 'cancel', tech: 'Writing', payment }])
    // The coin of the Gift is in the area of the player it was given to
    // The rewind took the Building Program away; the coin of the Spy was given after it, to the starter
    const coins = after?.board.pieces.filter((piece) => piece.assetId === 'markers/coin1') ?? []
    expect(coins).toHaveLength(1)
    const coin = coins[0]
    const owner = coin === undefined || after === undefined ? undefined
      : areaAt(boardAreas(after.board, after.players), coin.x + coin.width / 2, coin.y + coin.height / 2)?.playerId
    expect(owner).toBe(t.starterId)
    expect(after?.players.find((p) => p.playerId === t.starterId)?.stats.coinSources.sheet).toBe(sheetBefore + 1)
    expect(after?.log.at(-1)?.publicLog).toContain('giving')
  })

  it("cancels a resource ability with Twain: Pottery's coin is gone, its resources stay spent and the tech is used up", async () => {
    const t = await table('Pottery')
    let state = await repo.findGame(t.gameId)
    if (state === undefined) throw new Error('game missing')
    const huts = ['Iron', 'Wheat'].map((name) => state?.items.find((item) => item.kind === 'hut' && item.name === name))
    if (huts.some((hut) => hut === undefined)) throw new Error('no Iron or Wheat hut in the fixture')
    const given = huts.flatMap((hut) => hut === undefined ? [] : [hut])
    state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: t.starterId, techName: 'Pottery' })), { playerId: t.starterId, techName: 'Pottery' }))
    state = {
      ...state,
      items: state.items.filter((item) => !given.some((hut) => hut.id === item.id)),
      players: state.players.map((player) => player.playerId === t.starterId
        ? { ...player, items: [...player.items, ...given.map((hut) => ({ ...hut, hidden: true, ownerId: t.starterId }))] } : player),
    }
    await repo.saveGame(state)
    expect((await post(t.starter, `/api/games/${t.gameId}/note`, { note: 'ready' })).status).toBe(200)
    const used = await post(t.starter, `/api/games/${t.gameId}/actions`, {
      action: 'pottery', requestId: 'pot-1', rev: (await view(t.gameId, t.starter)).rev, args: { resources: ['Iron', 'Wheat'] },
    })
    expect([used.status, used.status === 200 ? '' : JSON.stringify(await used.json())]).toEqual([200, ''])
    const starterOf = (game: Awaited<ReturnType<typeof repo.findGame>>) => game?.players.find((player) => player.playerId === t.starterId)
    expect(starterOf(await repo.findGame(t.gameId))?.stats.coinSources.pottery).toBe(1)

    const logId = await logIdOf(t, 'pot-1')
    const rev = (await view(t.gameId, t.other)).rev
    const response = await cancelWith(t.other, t, { logId, itemId: t.twainId, rev, requestId: 'cancel-pottery' })
    const answer = response.status === 200 ? '' : JSON.stringify(await response.json())
    expect([response.status, answer]).toEqual([200, ''])
    const after = await repo.findGame(t.gameId)
    expect(starterOf(after)?.stats.coinSources.pottery).toBe(0)
    expect(given.every((hut) => after?.discardedItems.some((item) => item.id === hut.id) === true)).toBe(true)
    expect(starterOf(after)?.items.some((item) => given.some((hut) => hut.id === item.id))).toBe(false)
    expect(starterOf(after)?.playerTurns.some((turn) => turn.usedActions.includes('card:Pottery'))).toBe(true)
    expect(after?.assistedActions.map((record) => record.status)).toEqual(['cancelled'])
    expect(after?.log.at(-1)?.publicLog).toContain('stays spent')
  })

  it('keeps the game running: nothing pauses, and what was written before the rewind is kept', async () => {
    const t = await table('Erase')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    // The other player acts after it and writes: a rewind erases the action, never the writing
    expect((await post(t.other, `/api/games/${t.gameId}/techs/choose`, { name: 'Pottery' })).status).toBe(200)
    expect((await post(t.other, `/api/games/${t.gameId}/note`, { note: 'private writing' })).status).toBe(200)
    expect((await post(t.other, `/api/games/${t.gameId}/turns/order`, { phase: 'SOT', markdown: 'Preserved order text' })).status).toBe(200)
    await post(t.starter, `/api/games/${t.gameId}/turns/done`, { phase: 'RESEARCH' })
    const rev = (await repo.findGame(t.gameId))?.rev

    expect((await cancelWith(t.other, t, { itemId: t.twainId, logId, rev, requestId: 'cancel' })).status).toBe(200)
    // The starter is asked about what was played after the action, and answers that it is undone too
    expect((await answerLater(t, true)).status).toBe(200)
    const restored = await repo.findGame(t.gameId)
    const other = restored?.players.find((p) => p.playerId === t.otherId)
    expect(other?.gamenote).toBe('private writing')
    expect(other?.playerTurns[0]?.orders.SOT).toBe('Preserved order text')
    expect(other?.playerTurns[0]?.needsRevision).toBe(true)
    expect(other?.techsChosen.some((tech) => tech.name === 'Pottery')).toBe(false)
    expect(restored?.players.find((p) => p.playerId === t.starterId)?.playerTurns[0]?.done.CM).toBe(false)
    // No pause: gameplay goes on right away
    expect((await post(t.other, `/api/games/${t.gameId}/techs/choose`, { name: 'Writing' })).status).toBe(200)
    expect((await post(t.other, `/api/games/${t.gameId}/chat`, { message: 'Carry on' })).status).toBe(201)
  })

  it('takes back only the cancelled action when play went on, asks its owner, and keeps the rest on keep', async () => {
    const t = await table('Keep')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    expect((await post(t.other, `/api/games/${t.gameId}/techs/choose`, { name: 'Pottery' })).status).toBe(200)
    const rev = (await repo.findGame(t.gameId))?.rev
    expect((await cancelWith(t.other, t, { itemId: t.twainId, logId, rev, requestId: 'cancel' })).status).toBe(200)

    const kept = await repo.findGame(t.gameId)
    // The action is taken back, what the other player did afterwards stays
    expect(kept?.board.pieces.some((piece) => piece.assetId === 'markers/Building Program')).toBe(false)
    expect(kept?.assistedActions.map((record) => record.status)).toEqual(['cancelled'])
    expect(kept?.players.find((p) => p.playerId === t.otherId)?.techsChosen.some((tech) => tech.name === 'Pottery')).toBe(true)
    // Only the starter is asked
    const starterView = await view(t.gameId, t.starter) as unknown as { cancellations: { laterUndo: { by: string } | null } }
    const otherView = await view(t.gameId, t.other) as unknown as { cancellations: { laterUndo: unknown } }
    expect(starterView.cancellations.laterUndo).toMatchObject({ by: expect.stringMatching(/^Keep-[ab]$/), card: 'Mark Twain' })
    expect(otherView.cancellations.laterUndo).toBeNull()
    expect((await post(t.other, `/api/games/${t.gameId}/cancellations/answer`, { undo: true, requestId: 'x', rev: kept?.rev })).status).toBe(400)

    expect((await answerLater(t, false)).status).toBe(200)
    const after = await repo.findGame(t.gameId)
    expect(after?.players.find((p) => p.playerId === t.otherId)?.techsChosen.some((tech) => tech.name === 'Pottery')).toBe(true)
    expect(after?.cancellations?.pending).toBeUndefined()
    expect(((await view(t.gameId, t.starter)) as unknown as { cancellations: { laterUndo: unknown } }).cancellations.laterUndo).toBeNull()
  })

  it('lets King undo the cancellation through the saved revision before it', async () => {
    const t = await table('King')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    const before = await repo.findGame(t.gameId)
    expect((await cancelWith(t.other, t, { itemId: t.twainId, logId, rev: before?.rev, requestId: 'cancel' })).status).toBe(200)
    const cancelled = await repo.findGame(t.gameId)
    expect(cancelled?.board.pieces.some((piece) => piece.assetId === 'markers/Building Program')).toBe(false)

    const protect = await cancelWith(t.starter, t, { itemId: t.kingId, logId: 'cancellation:cancel', rev: cancelled?.rev, requestId: 'king' })
    const answer = protect.status === 200 ? '' : JSON.stringify(await protect.json())
    expect([protect.status, answer]).toEqual([200, ''])
    const after = await repo.findGame(t.gameId)
    expect(after?.board.pieces.some((piece) => piece.assetId === 'markers/Building Program')).toBe(true)
    expect(after?.assistedActions.map((record) => record.status)).toEqual(['applied'])
    // Twain stays in hand, King is revealed
    expect(after?.players.find((p) => p.playerId === t.otherId)?.items.some((item) => item.id === t.twainId)).toBe(true)
    expect(after?.discardedItems.some((item) => item.id === t.twainId)).toBe(false)
    expect(after?.players.find((p) => p.playerId === t.starterId)?.items.find((item) => item.id === t.kingId)?.hidden).toBe(false)
    expect(after?.rev).toBe((cancelled?.rev ?? 0) + 1)
  })

  it('is refused for a player without the card, for one\'s own action and for an unknown line', async () => {
    const t = await table('Refuse')
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const logId = await logIdOf(t, 'sp-1')
    // The starter has no Mark Twain card, and it is their own action in any case
    const rev = (await view(t.gameId, t.other)).rev
    expect((await cancelWith(t.starter, t, { itemId: t.twainId, logId, rev, requestId: 'own' })).status).toBe(400)
    expect((await cancelWith(t.other, t, { itemId: t.twainId, logId: 'nope', rev, requestId: 'unknown' })).status).toBe(400)
    expect((await cancelWith(t.other, t, {})).status).toBe(400)
    const stale = await cancelWith(t.other, t, { itemId: t.twainId, logId, rev: 0, requestId: 'stale' })
    expect(stale.status).toBe(409)
    expect((await repo.findGame(t.gameId))?.assistedActions.map((record) => record.status)).toEqual(['applied'])
  })

  it('captures an exact before-action revision after a note-only gap and fails missing history atomically', async () => {
    const t = await table('Gap')
    expect((await post(t.starter, `/api/games/${t.gameId}/draw/CULTURE_1`, { confirmedOutOfTurn: true })).status).toBe(200)
    await post(t.starter, `/api/games/${t.gameId}/note`, { note: 'Private baseline note' })
    const baselineRev = (await view(t.gameId, t.starter)).rev
    const baseline = await repo.findGame(t.gameId)
    if (baseline === undefined) throw new Error('game missing')
    expect(baseline.log.some((entry) => entry.playerId !== null && entry.privateLog !== '' && entry.privateLog !== entry.publicLog)).toBe(true)
    expect(await repo.findGameRevision(t.gameId, baselineRev)).toBeUndefined()
    expect((await startProgram(t, 'sp-1')).status).toBe(200)
    const current = await repo.findGame(t.gameId)
    expect(current?.assistedActions[0]?.beforeRevision).toBe(baselineRev)
    const checkpoint = await repo.findGameRevision(t.gameId, baselineRev)
    expect(checkpoint?.state).toEqual(revisionSnapshot(baseline))
    expect(checkpoint).toMatchObject({
      logIds: [], privateDescriptions: {}, publicDescription: 'Before assisted action',
    })
    expect(checkpoint?.privateDescriptions).toEqual({})
    const spy = vi.spyOn(repo, 'findGameRevision').mockResolvedValue(undefined)
    const response = await cancelWith(t.other, t, {
      itemId: t.twainId, logId: await logIdOf(t, 'sp-1'), rev: current?.rev, requestId: 'missing',
    })
    expect(response.status).toBe(400)
    expect(await repo.findGame(t.gameId)).toEqual(current)
    spy.mockRestore()
    expect((await post(t.starter, `/api/games/${t.gameId}/note`, { note: 'Private later note' })).status).toBe(200)
    const later = await repo.findGame(t.gameId)
    if (later === undefined) throw new Error('game missing')
    expect((await post(t.starter, `/api/games/${t.gameId}/actions`, {
      action: 'devoteToTheArts', requestId: 'later', rev: later.rev, cityPieceId: t.cityId, confirmedRepeat: true,
    })).status).toBe(200)
    const laterCheckpoint = await repo.findGameRevision(t.gameId, later.rev)
    expect(laterCheckpoint?.state).toEqual(revisionSnapshot(later))
    expect(laterCheckpoint).toMatchObject({
      logIds: [], privateDescriptions: {}, publicDescription: 'Before assisted action',
    })
    expect(laterCheckpoint?.privateDescriptions).toEqual({})
    expect((await cancelWith(t.other, t, {
      itemId: t.twainId, logId: await logIdOf(t, 'sp-1'), rev: (await view(t.gameId, t.other)).rev, requestId: 'cancel',
    })).status).toBe(200)
    const done = await repo.findGame(t.gameId)
    expect(done?.players.find((p) => p.playerId === t.starterId)?.gamenote).toBe('Private later note')
  })

  it('hides saved revisions and request data from public and opponent projections, and refuses a spectator', async () => {
    const t = await table('Privacy')
    await startProgram(t, 'sp-1')
    await cancelWith(t.other, t, {
      itemId: t.twainId, logId: await logIdOf(t, 'sp-1'), rev: (await view(t.gameId, t.other)).rev, requestId: 'cancel',
    })
    for (const response of [
      await inject(app, { url: `/api/games/${t.gameId}` }),
      await inject(app, { url: `/api/games/${t.gameId}`, headers: bearer(t.starter) }),
    ]) {
      expect(response.status).toBe(200)
      const text = JSON.stringify(await response.json())
      for (const secret of ['beforeRevision', 'priorRevision', 'fingerprint']) expect(text).not.toContain(secret)
    }
    const outsider = await register('outsider')
    const spectator = await cancelWith(outsider, t, {
      itemId: t.twainId, logId: await logIdOf(t, 'sp-1'), requestId: 'spectator', rev: (await view(t.gameId, t.other)).rev,
    })
    expect(spectator.status).toBe(403)
    expect((await post(outsider, `/api/games/${t.gameId}/chat`, { message: 'Not a participant' })).status).toBe(403)
  })
})
