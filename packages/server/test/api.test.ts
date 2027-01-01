/**
 * API tests that run against the app in memory through `app.request`, with
 * no network involved.
 *
 * The last test plays a whole round: four players register, create and join a
 * game, draw cards, choose a technology, write turn orders, vote on an undo and
 * end the game.
 */

import type { App } from '../src/app.js'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  SQUARE_SIZE,
  activeTurnStatus,
  createLootClaim,
  draw,
  drawUnitsForBattle,
  findBoardAsset,
  findPlayer,
  initiateBattle,
  itemName,
  killArenaUnit,
  mapTop,
  placePiece,
  placeUnitInArena,
  unwrap,
} from '@civ/engine'
import type { CoinSources, GameState } from '@civ/engine'
import { createTestApp } from '../src/app.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { dropStartMarker, inject, returnDealtCivs } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

async function register(username: string): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      username,
      password: 'hemmelig',
      email: `${username}@example.com`,
      securityAnswer: 'writing',
    },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { token: string }).token
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

async function createGame(token: string, name: string, numOfPlayers = 4): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/games',
    headers: bearer(token),
    payload: { name, numOfPlayers },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { id: string }).id
}

/**
 * A started two-player game, and the token of whoever got the turn.
 *
 * Java allows 2 to 5 players (`@Min(2) @Max(5)`), and who begins is settled by
 * a shuffle when the last player joins — so the starter has to be looked up
 * rather than assumed.
 */
async function startedGame(
  name: string,
): Promise<{ gameId: string; starter: string; waiting: string }> {
  const creator = await register(`${name}-a`)
  const gameId = await createGame(creator, name, 2)
  const other = await register(`${name}-b`)

  const join = await inject(app, {
    method: 'POST',
    url: `/api/games/${gameId}/join`,
    headers: bearer(other),
    payload: {},
  })
  expect(join.status).toBe(200)

  // The tests that use this start from an empty board; the marker has its own test in chat-orders-turns.test.ts
  await dropStartMarker(repo, gameId)
  await returnDealtCivs(repo, gameId)
  const state = await repo.findGame(gameId)
  const starterName = state?.players.find((player) => player.yourTurn)?.username
  const starter = starterName === `${name}-a` ? creator : other

  return { gameId, starter, waiting: starter === creator ? other : creator }
}

describe('health', () => {
  it('answers ok', async () => {
    const response = await inject(app, { method: 'GET', url: '/api/health' })
    expect(await response.json()).toEqual({ status: 'ok' })
  })
})

describe('public landing endpoints', () => {
  it('serve anonymous public data without hidden game information', async () => {
    const { gameId, starter } = await startedGame('Public landing')
    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CULTURE_1`,
      headers: bearer(starter),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    const state = await repo.findGame(gameId)
    const card = state?.players.find((player) => player.yourTurn)?.items[0]
    expect(card).toBeDefined()
    const cardName = card === undefined ? undefined : itemName(card)
    const drawLog = state?.log.find(
      (entry) => entry.item !== null && itemName(entry.item) === cardName,
    )
    expect(drawLog?.privateLog).toBeTruthy()

    const [games, scores, chat] = await Promise.all([
      inject(app, { method: 'GET', url: '/api/public/games' }),
      inject(app, { method: 'GET', url: '/api/highscore' }),
      inject(app, { method: 'GET', url: '/api/chat' }),
    ])

    for (const response of [games, scores, chat]) {
      expect(response.status).toBe(200)
      expect(response.body).not.toContain('"items"')
      expect(response.body).not.toContain('"privateLog"')
      expect(response.body).not.toContain(cardName as string)
      expect(response.body).not.toContain(drawLog?.privateLog as string)
    }

    const authenticatedGames = await inject(app, {
      method: 'GET',
      url: '/api/public/games',
      headers: bearer(starter),
    })
    const matchingGame = (await authenticatedGames.json() as { id: string; youAreIn: boolean }[])
      .find((game) => game.id === gameId)
    expect(matchingGame?.youAreIn).toBe(true)
  })

  it('serves the last three months of lobby chat newest first, with no message cap', async () => {
    const now = Date.now()
    await repo.appendChat({
      id: 'old-chat',
      gameId: null,
      username: 'old-user',
      message: 'too old',
      createdAt: new Date(now - 91 * 24 * 60 * 60 * 1000).toISOString(),
    })
    // 60 recent messages, the newest last: more than the 50 the old route
    // capped at, so a cap that came back would fail this test.
    for (let index = 0; index < 60; index += 1) {
      await repo.appendChat({
        id: `recent-chat-${index}`,
        gameId: null,
        username: 'recent-user',
        message: `recent ${index}`,
        createdAt: new Date(now - (59 - index) * 1000).toISOString(),
      })
    }

    const response = await inject(app, { method: 'GET', url: '/api/chat' })
    expect(response.status).toBe(200)
    const messages = await response.json() as { message: string }[]
    expect(messages).toHaveLength(60)
    expect(messages[0]?.message).toBe('recent 59')
    expect(messages.at(-1)?.message).toBe('recent 0')
    expect(response.body).not.toContain('too old')
  })
})

describe('auth', () => {
  it('registers and logs in', async () => {
    await register('cash1981')

    const login = await inject(app, {
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'cash1981', password: 'hemmelig' },
    })
    expect(login.status).toBe(200)
    expect((await login.json() as { player: { username: string } }).player.username).toBe('cash1981')
  })

  it('refuses a wrong password', async () => {
    await register('cash1981')
    const login = await inject(app, {
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'cash1981', password: 'feil' },
    })
    expect(login.status).toBe(401)
  })

  it('refuses an unknown user with the same answer as a wrong password', async () => {
    const login = await inject(app, {
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'finnesikke', password: 'hemmelig' },
    })
    expect(login.status).toBe(401)
  })

  it('the same username cannot be taken twice', async () => {
    await register('cash1981')
    const again = await inject(app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'CASH1981', password: 'hemmelig', securityAnswer: 'writing' },
    })
    expect(again.status).toBe(409)
  })

  it('never stores the password in the clear, and never sends the hash out', async () => {
    const token = await register('cash1981')
    const me = await inject(app, { method: 'GET', url: '/api/auth/me', headers: bearer(token) })

    expect(JSON.stringify(await me.json())).not.toContain('hemmelig')
    expect(await me.json()).not.toHaveProperty('passwordHash')

    const stored = await repo.findPlayerByUsername('cash1981')
    expect(stored?.passwordHash).not.toContain('hemmelig')
  })

  it('routes without a token give 401', async () => {
    const response = await inject(app, { method: 'GET', url: '/api/games' })
    expect(response.status).toBe(401)
  })

  it('an invalid token gives 401', async () => {
    const response = await inject(app, {
      method: 'GET',
      url: '/api/games',
      headers: bearer('tull.tull'),
    })
    expect(response.status).toBe(401)
  })
})

describe('games', () => {
  it('the creator becomes the first player', async () => {
    const token = await register('cash1981')
    const gameId = await createGame(token, 'First game')

    const game = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(token),
    })
    const view = await game.json() as {
      you: { username: string; gameCreator: boolean; color: string | null } | null
    }
    expect(view.you?.username).toBe('cash1981')
    expect(view.you?.gameCreator).toBe(true)
    // Java created the game and then joined the creator, which is what hands
    // out a colour. Seating them directly left the creator without one, and a
    // player with no colour has no leader marker for the culture track.
    expect(view.you?.color).toBe('Green')
  })

  it('creates a game with the requested color and rejects invalid colors without saving', async () => {
    const token = await register('color-creator')
    const created = await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token),
      payload: { name: 'Chosen color', numOfPlayers: 3, color: 'Purple' },
    })
    expect(created.status).toBe(201)
    const id = (await created.json() as { id: string }).id
    expect((await repo.findGame(id))?.players[0]?.color).toBe('Purple')

    const rejected = await inject(app, {
      method: 'POST', url: '/api/games', headers: bearer(token),
      payload: { name: 'Invalid color', numOfPlayers: 3, color: 'Orange' },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('INVALID_PLAYER_COLOR')
    expect((await repo.allGames()).some((game) => game.name === 'Invalid color')).toBe(false)
  })

  it('publishes available colors without exposing hands and honors join color', async () => {
    const creator = await register('color-lobby-owner')
    const gameId = await createGame(creator, 'Color lobby', 3)
    const publicList = await inject(app, { method: 'GET', url: '/api/public/games' })
    const summary = (await publicList.json() as {
      id: string; availableColors: string[]; players: unknown[]
    }[]).find((game) => game.id === gameId)
    expect(summary?.availableColors).toEqual(['Yellow', 'Purple', 'Red', 'Blue'])
    expect(publicList.body).not.toContain('items')
    expect(publicList.body).not.toContain('privateLog')

    const joiner = await register('color-lobby-joiner')
    const joined = await inject(app, {
      method: 'POST', url: `/api/games/${gameId}/join`, headers: bearer(joiner),
      payload: { color: 'Blue' },
    })
    expect(joined.status).toBe(200)
    expect((await repo.findGame(gameId))?.players.find((player) => player.username === 'color-lobby-joiner')?.color)
      .toBe('Blue')

    const duplicate = await register('color-lobby-duplicate')
    const rejected = await inject(app, {
      method: 'POST', url: `/api/games/${gameId}/join`, headers: bearer(duplicate),
      payload: { color: 'Blue' },
    })
    expect(rejected.status).toBe(409)
    expect((await rejected.json() as { error: string }).error).toBe('PLAYER_COLOR_TAKEN')
  })

  it('a new game summary carries its createdAt, signed in and public', async () => {
    const token = await register('created-at')
    const gameId = await createGame(token, 'Stamped game')

    const mine = await inject(app, {
      method: 'GET',
      url: '/api/games',
      headers: bearer(token),
    })
    const summary = (await mine.json() as { id: string; createdAt: string | null }[]).find(
      (game) => game.id === gameId,
    )
    expect(typeof summary?.createdAt).toBe('string')
    expect(Number.isNaN(Date.parse(String(summary?.createdAt)))).toBe(false)

    const publicGames = await inject(app, { method: 'GET', url: '/api/public/games' })
    const publicSummary = (
      await publicGames.json() as { id: string; createdAt: string | null }[]
    ).find((game) => game.id === gameId)
    expect(typeof publicSummary?.createdAt).toBe('string')
  })

  it('two games cannot share a name', async () => {
    const token = await register('cash1981')
    await createGame(token, 'Duplikat')
    const again = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(token),
      payload: { name: 'Duplikat', numOfPlayers: 4 },
    })
    expect(again.status).toBe(409)
  })

  it('the game starts when the last player joins', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Startspill', 2)

    const other = await register('Karandras1')
    const join = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })
    expect(join.status).toBe(200)

    const state = await repo.findGame(gameId)
    expect(state?.players.filter((player) => player.yourTurn)).toHaveLength(1)
  })

  it('the creator can delete an active game', async () => {
    const creator = await register('delete-creator-active')
    const gameId = await createGame(creator, 'Delete active')

    const deleted = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(creator),
      payload: {},
    })

    expect(deleted.status).toBe(204)
    expect(await repo.findGame(gameId)).toBeUndefined()
  })

  it('the creator can delete an ended game', async () => {
    const creator = await register('delete-creator-ended')
    const gameId = await createGame(creator, 'Delete ended')
    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/end`,
      headers: bearer(creator),
      payload: {},
    })
    expect(ended.status).toBe(200)

    const deleted = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(creator),
      payload: {},
    })

    expect(deleted.status).toBe(204)
    expect(await repo.findGame(gameId)).toBeUndefined()
  })

  it('admin can open and delete a game without joining it', async () => {
    const creator = await register('delete-admin-creator')
    const admin = await register('admin')
    const adminPlayer = await repo.findPlayerByUsername('admin')
    expect(adminPlayer).toBeDefined()
    await repo.updatePlayer(adminPlayer?.id as string, { role: 'admin' })
    const gameId = await createGame(creator, 'Delete by admin')

    const opened = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(admin),
    })
    expect(opened.status).toBe(200)
    expect((await opened.json() as { you: unknown }).you).toBeNull()

    const deleted = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(admin),
      payload: {},
    })

    expect(deleted.status).toBe(204)
    expect(await repo.findGame(gameId)).toBeUndefined()
  })

  it('a non-owner cannot delete a game and the game remains', async () => {
    const creator = await register('delete-owner')
    const other = await register('delete-other')
    const gameId = await createGame(creator, 'Delete forbidden')

    const forbidden = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(other),
      payload: {},
    })

    expect(forbidden.status).toBe(403)
    expect(await repo.findGame(gameId)).toBeDefined()
  })

  it('deleting a missing game returns 404', async () => {
    const token = await register('delete-missing')
    const response = await inject(app, {
      method: 'POST',
      url: '/api/games/missing/delete',
      headers: bearer(token),
      payload: {},
    })

    expect(response.status).toBe(404)
  })

  it('a full game turns further players away', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Fullt', 2)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(await register('Karandras1')),
      payload: {},
    })

    const third = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(await register('Itchi')),
      payload: {},
    })
    expect(third.status).toBe(400)
    expect((await third.json() as { error: string }).error).toBe('GAME_IS_FULL')
  })

  /**
   * A withdrawn player is no longer `hasUserAccess` (issue #79's bug report):
   * they should still be able to look at the game and its history afterwards,
   * the same read-only way any other non-member can (issue #81), rather than
   * getting a 403 from routes that used to require membership.
   */
  it('lets a withdrawn player keep viewing the game, read-only', async () => {
    const creator = await register('withdraw-owner')
    const gameId = await createGame(creator, 'Withdraw and watch', 2)
    const leaver = await register('withdraw-leaver')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(leaver),
      payload: {},
    })

    const withdrawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/withdraw`,
      headers: bearer(leaver),
      payload: {},
    })
    expect(withdrawn.status).toBe(200)

    for (const url of [
      `/api/games/${gameId}`,
      `/api/games/${gameId}/revisions`,
    ]) {
      const response = await inject(app, { url, headers: bearer(leaver) })
      expect(response.status).toBe(200)
    }
    const view = await (await inject(app, {
      url: `/api/games/${gameId}`,
      headers: bearer(leaver),
    })).json() as { you: unknown }
    expect(view.you).toBeNull()
  })

  /** issue #81: watching a game needs no account at all. */
  it('lets an anonymous visitor read a game and its history, but not act on it', async () => {
    const creator = await register('spectate-owner')
    const gameId = await createGame(creator, 'Spectate me', 2)

    const game = await inject(app, { url: `/api/games/${gameId}` })
    expect(game.status).toBe(200)
    expect((await game.json() as { you: unknown }).you).toBeNull()

    const revisions = await inject(app, { url: `/api/games/${gameId}/revisions` })
    expect(revisions.status).toBe(200)

    const withdraw = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/withdraw`,
      payload: {},
    })
    expect(withdraw.status).toBe(401)
  })

  /**
   * A present-but-bad token must not be silently downgraded to "no account":
   * that would hide a real player's expired session behind what looks like
   * their own game turning read-only (issue #81 review finding).
   */
  it('still gives 401 for a garbled token on a read-only route, rather than treating it as a spectator', async () => {
    const creator = await register('badtoken-owner')
    const gameId = await createGame(creator, 'Bad token', 2)

    const response = await inject(app, {
      url: `/api/games/${gameId}`,
      headers: bearer('tull.tull'),
    })
    expect(response.status).toBe(401)
  })
})

/** Tests that expect a hidden hut need a normal resource, since Native Art resolves on draw. */
async function queueToken(gameId: string, kind: 'hut' | 'village', name: string): Promise<void> {
  const state = await repo.findGame(gameId)
  const token = state?.items.find((item) => item.kind === kind && item.name === name)
  if (state === undefined || token === undefined) throw new Error(`missing ${name} in ${gameId}`)
  const items = [...state.items]
  items.splice(items.indexOf(token), 1)
  items.splice(items.findIndex((item) => item.kind === kind), 0, token)
  await repo.saveGame({ ...state, items })
}

describe('draws', () => {
  it('credits both Native Art tokens once and shows the running total in the public log', async () => {
    const { gameId, starter, waiting } = await startedGame('NativeArt')
    await queueToken(gameId, 'hut', 'Native Art (3)')
    await queueToken(gameId, 'village', 'Native Art (6)')
    const url = `/api/games/${gameId}`
    for (const [sheet, total] of [['HUTS', 3], ['VILLAGES', 9]] as const) {
      const drawn = await inject(app, { method: 'POST', url: `${url}/draw/${sheet}`, headers: bearer(starter), payload: {} })
      expect(drawn.status).toBe(200)
      const view = await drawn.json<{ you: { stats: { culture: number }; items: unknown[] } }>()
      expect(view.you.stats.culture).toBe(total)
      expect(view.you.items).toEqual([])
    }
    const log = await inject(app, { url: `${url}/log/public`, headers: bearer(waiting) })
    expect(log.body).toContain('gained 3 (3) culture from Native Art (3)')
    expect(log.body).toContain('gained 6 (9) culture from Native Art (6)')
    const retry = await inject(app, {
      method: 'POST', url: `${url}/items/discard`, headers: bearer(starter),
      payload: { sheetName: 'VILLAGES', name: 'Native Art (6)' },
    })
    expect(retry.status).toBe(404)
    const saved = await repo.findGame(gameId)
    expect(saved?.players.find((player) => player.yourTurn)?.stats.culture).toBe(9)
    expect(saved?.discardedItems).toHaveLength(2)
  })

  it('whoever has the turn may draw, and the card lands hidden in the hand', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Trekkspill', 2)
    const other = await register('Karandras1')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })

    await returnDealtCivs(repo, gameId)
    await queueToken(gameId, 'hut', 'Wheat')
    const state = await repo.findGame(gameId)
    const starter = state?.players.find((player) => player.yourTurn)
    const starterToken = starter?.username === 'cash1981' ? creator : other

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/HUTS`,
      headers: bearer(starterToken),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    const view = await drawn.json() as { you: { items: { sheetName: string; hidden: boolean }[] } }
    expect(view.you.items).toHaveLength(1)
    expect(view.you.items[0]?.sheetName).toBe('HUTS')
    expect(view.you.items[0]?.hidden).toBe(true)
  })

  it('a hut can be drawn from a token on the map, which stays there, and a piece that is no hut token is refused', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Brikkespill', 2)
    const other = await register('Karandras1')
    await inject(app, { method: 'POST', url: `/api/games/${gameId}/join`, headers: bearer(other), payload: {} })
    await queueToken(gameId, 'hut', 'Wheat')
    const state = await repo.findGame(gameId)
    const starter = state?.players.find((player) => player.yourTurn)
    const starterToken = starter?.username === 'cash1981' ? creator : other
    if (state === undefined || starter === undefined) throw new Error('game missing')

    const asset = findBoardAsset('resources/hut')
    if (asset === undefined) throw new Error('missing hut asset')
    const placed = unwrap(
      placePiece(state, {
        playerId: starter.playerId,
        assetId: 'resources/hut',
        x: Math.round(2 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
        y: Math.round(mapTop(state.board) + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
      }),
    )
    await repo.saveGame(placed)
    const pieceId = (placed.board.pieces.at(-1) as { id: string }).id

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/HUTS`,
      headers: bearer(starterToken),
      payload: { fromPieceId: pieceId },
    })
    expect(drawn.status).toBe(200)
    const stored = await repo.findGame(gameId)
    expect(stored?.board.pieces.some((piece) => piece.id === pieceId)).toBe(true)
    expect(stored?.log.some((entry) => entry.publicLog.endsWith('drew the hut from the token on C2'))).toBe(true)

    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/VILLAGES`,
      headers: bearer(starterToken),
      payload: { fromPieceId: pieceId },
    })
    expect(refused.status).toBe(404)
  })

  it('whoever does not have the turn gets 403', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Turspill', 2)
    const other = await register('Karandras1')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })

    const state = await repo.findGame(gameId)
    const waiting = state?.players.find((player) => !player.yourTurn)
    const waitingToken = waiting?.username === 'cash1981' ? creator : other

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/HUTS`,
      headers: bearer(waitingToken),
      payload: {},
    })
    expect(drawn.status).toBe(403)
    expect((await drawn.json() as { error: string }).error).toBe('NOT_YOUR_TURN')
  })

  it('an unknown sheet name gives 400', async () => {
    const { gameId, starter: token } = await startedGame('Arkspill')
    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/SJAKKBRIKKER`,
      headers: bearer(token),
      payload: {},
    })
    expect(drawn.status).toBe(400)
  })

  it('technologies cannot be drawn', async () => {
    const { gameId, starter: token } = await startedGame('Techspill')
    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/LEVEL_1_TECH`,
      headers: bearer(token),
      payload: {},
    })
    expect(drawn.status).toBe(400)
    expect((await drawn.json() as { error: string }).error).toBe('TECHS_ARE_CHOSEN_NOT_DRAWN')
  })

  it('a drawn wonder lands on the shared board, not in the hand', async () => {
    const { gameId, starter: token } = await startedGame('Underspill')
    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/ANCIENT_WONDERS`,
      headers: bearer(token),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    const view = await drawn.json() as {
      you: { items: unknown[] }
      board: { pieces: { category: string }[] }
      boardAreas: { username: string }[]
    }
    // Not in the hand
    expect(view.you.items).toHaveLength(0)
    // On the board, in the shared Wonders area
    expect(view.board.pieces.filter((piece) => piece.category === 'wonder')).toHaveLength(1)
    expect(view.boardAreas.some((area) => area.username === 'Wonders')).toBe(true)
  })

  it('a wonder draw is turn-gated like any other draw', async () => {
    // A wonder goes to the board rather than the hand, but drawing one is still
    // a draw: the player who does not have the turn is refused.
    const { gameId, waiting: token } = await startedGame('Underspill2')
    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/ANCIENT_WONDERS`,
      headers: bearer(token),
      payload: {},
    })
    expect(drawn.status).toBe(403)
    expect((await drawn.json() as { error: string }).error).toBe('NOT_YOUR_TURN')
  })
})

describe('loot claims', () => {
  /** The starter has won 1 loot from the other player, who holds 5 trade. The claim is made as a battle's end makes it. */
  async function withClaim(name: string) {
    const { gameId, starter, waiting } = await startedGame(name)
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const winner = state.players.find((player) => player.yourTurn)
    const loser = state.players.find((player) => !player.yourTurn)
    if (winner === undefined || loser === undefined) throw new Error('missing players')
    const rich: GameState = {
      ...state,
      players: state.players.map((player) => (player.playerId === loser.playerId ? { ...player, stats: { ...player.stats, trade: 5 } } : player)),
    }
    const made = createLootClaim(rich, { winnerId: winner.playerId, loserId: loser.playerId, source: 'scouts', square: '' })
    if (made.claimId === null) throw new Error('no claim was made')
    await repo.saveGame(made.state)
    return { gameId, starter, waiting, claimId: made.claimId, winnerId: winner.playerId, loserId: loser.playerId }
  }
  const post = (gameId: string, claimId: string, action: string, token: string | undefined, payload: unknown = {}) =>
    inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/loot/${claimId}/${action}`,
      ...(token === undefined ? {} : { headers: bearer(token) }),
      payload,
    })
  const tradeOf = async (gameId: string, playerId: string): Promise<number | undefined> =>
    findPlayer((await repo.findGame(gameId)) as GameState, playerId)?.stats.trade

  it('answers 401 without a login on each route', async () => {
    const { gameId, claimId } = await withClaim('Loot auth')
    for (const action of ['take', 'undo', 'dismiss']) {
      expect((await post(gameId, claimId, action, undefined, { effect: { kind: 'trade', amount: 1 } })).status).toBe(401)
    }
  })

  it('lets the winner take trade from the loser, and the view shows what is left', async () => {
    const { gameId, starter, claimId, winnerId, loserId } = await withClaim('Loot take')
    const before = (await tradeOf(gameId, winnerId)) ?? 0
    const taken = await post(gameId, claimId, 'take', starter, { effect: { kind: 'trade', amount: 2 } })
    expect(taken.status).toBe(200)
    const view = await taken.json() as { you: { lootClaims: { id: string; remaining: number; open: boolean; taken: unknown[] }[] } }
    expect(view.you.lootClaims[0]).toMatchObject({ id: claimId, remaining: 0, open: false })
    expect(view.you.lootClaims[0]?.taken).toHaveLength(1)
    expect(await tradeOf(gameId, loserId)).toBe(3)
    expect((await tradeOf(gameId, winnerId)) ?? 0).toBeGreaterThan(before)
  })

  it('refuses the loser with 403 and changes nothing', async () => {
    const { gameId, waiting, claimId, loserId } = await withClaim('Loot loser')
    const before = await repo.findGame(gameId)
    for (const action of ['take', 'undo', 'dismiss']) {
      const refused = await post(gameId, claimId, action, waiting, { effect: { kind: 'trade', amount: 1 } })
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ error: 'LOOT_NOT_THE_WINNER' })
    }
    expect((await repo.findGame(gameId))?.rev).toBe(before?.rev)
    expect(await tradeOf(gameId, loserId)).toBe(5)
  })

  it('answers 404 for a claim that does not exist', async () => {
    const { gameId, starter } = await withClaim('Loot unknown')
    for (const action of ['take', 'undo', 'dismiss']) {
      const missing = await post(gameId, 'no-such-claim', action, starter, { effect: { kind: 'trade', amount: 1 } })
      expect(missing.status).toBe(404)
      expect(await missing.json()).toMatchObject({ error: 'LOOT_CLAIM_NOT_FOUND' })
    }
  })

  it('answers 400 BAD_REQUEST for an effect that is not exactly a loot effect', async () => {
    const { gameId, starter, claimId } = await withClaim('Loot bad body')
    const bad: unknown[] = [
      undefined,
      {},
      { effect: 'trade' },
      { effect: { kind: 'nothing' } },
      { effect: { kind: 'trade' } },
      { effect: { kind: 'trade', amount: 1.5 } },
      { effect: { kind: 'culture', amount: '1' } },
      { effect: { kind: 'resource', item: 'wonder' } },
      { effect: { kind: 'coinDiscard', source: 7 } },
      { effect: { kind: 'coinSteal' } },
      { effect: { kind: 'resourcePiece' } },
      { effect: { kind: 'resourcePiece', pieceId: 3 } },
      { effect: { kind: 'cultureCard', level: 'cultureIV' } },
    ]
    for (const payload of bad) {
      const response = await post(gameId, claimId, 'take', starter, payload)
      expect(response.status, JSON.stringify(payload)).toBe(400)
      expect(await response.json()).toMatchObject({ error: 'BAD_REQUEST' })
    }
  })

  it('refuses an effect that does not fit what is left, with a sentence', async () => {
    const { gameId, starter, claimId } = await withClaim('Loot too much')
    const refused = await post(gameId, claimId, 'take', starter, { effect: { kind: 'coinSteal', source: 'sheet' } })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ error: 'LOOT_REFUSED' })
  })

  it('takes the last taking back, and refuses an undo with nothing taken', async () => {
    const { gameId, starter, claimId, winnerId, loserId } = await withClaim('Loot undo')
    const nothing = await post(gameId, claimId, 'undo', starter)
    expect(nothing.status).toBe(409)
    expect(await nothing.json()).toMatchObject({ error: 'LOOT_UNDO_BLOCKED' })

    const winnerBefore = await tradeOf(gameId, winnerId)
    expect((await post(gameId, claimId, 'take', starter, { effect: { kind: 'trade', amount: 3 } })).status).toBe(200)
    const undone = await post(gameId, claimId, 'undo', starter)
    expect(undone.status).toBe(200)
    expect(await tradeOf(gameId, loserId)).toBe(5)
    expect(await tradeOf(gameId, winnerId)).toBe(winnerBefore)
    const view = await undone.json() as { you: { lootClaims: { remaining: number; open: boolean }[] } }
    expect(view.you.lootClaims[0]).toMatchObject({ remaining: 1, open: true })
  })

  it('lets the winner give up the rest, which ends the claim when nothing was taken', async () => {
    const { gameId, starter, claimId } = await withClaim('Loot dismiss')
    const dismissed = await post(gameId, claimId, 'dismiss', starter)
    expect(dismissed.status).toBe(200)
    const view = await dismissed.json() as { you: { lootClaims: unknown[] }; lootClaims: unknown[] }
    expect(view.you.lootClaims).toEqual([])
    expect(view.lootClaims).toEqual([])
    expect((await post(gameId, claimId, 'take', starter, { effect: { kind: 'trade', amount: 1 } })).status).toBe(404)
  })

  it('shows the loser and a spectator only who won how much, never the options or the takings', async () => {
    const { gameId, starter, waiting, claimId, winnerId, loserId } = await withClaim('Loot leak')
    expect((await post(gameId, claimId, 'take', starter, { effect: { kind: 'trade', amount: 1 } })).status).toBe(200)
    const winnerView = JSON.parse(await (await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(starter) })).text()) as {
      you: { lootClaims: { options: unknown[] }[] }
    }
    expect(winnerView.you.lootClaims[0]).toHaveProperty('options')

    const loserText = await (await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(waiting) })).text()
    const loserView = JSON.parse(loserText) as { you: { lootClaims: unknown[] }; lootClaims: Record<string, unknown>[] }
    expect(loserView.you.lootClaims).toEqual([])
    expect(loserView.lootClaims).toHaveLength(1)
    expect(loserView.lootClaims[0]).toMatchObject({ id: claimId, winnerId, loserId, total: 1, remaining: 0 })
    expect(loserView.lootClaims[0]).not.toHaveProperty('options')
    expect(loserView.lootClaims[0]).not.toHaveProperty('taken')
    // What the loser's view says of loot in general: the public claim and nothing of the winner's takings
    expect(JSON.stringify([loserView.you.lootClaims, loserView.lootClaims])).not.toMatch(/options|taken|rng/)
    expect(loserText).not.toContain('rngBefore')
  })
})

describe('great person discard', () => {
  it('requires a type', async () => {
    const { gameId, starter } = await startedGame('Great person no type')

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/greatperson/discard`,
      headers: bearer(starter),
      payload: {},
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'BAD_REQUEST' })
  })

  it('returns 404 NOTHING_TO_DISCARD when the hand holds none of that type', async () => {
    const { gameId, starter } = await startedGame('Great person none')

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/greatperson/discard`,
      headers: bearer(starter),
      payload: { type: 'General' },
    })
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'NOTHING_TO_DISCARD' })
  })

  it('discards a drawn great person of its type and logs it publicly', async () => {
    const { gameId, starter } = await startedGame('Great person discard')

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/GREAT_PERSON`,
      headers: bearer(starter),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    const before = await repo.findGame(gameId)
    const from = before?.players.find((player) => player.yourTurn)
    const card = from?.items.find((item) => item.kind === 'greatperson')
    expect(card?.type).toBeTruthy()

    const discarded = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/greatperson/discard`,
      headers: bearer(starter),
      payload: { type: card?.type ?? '' },
    })
    expect(discarded.status).toBe(200)

    const after = await repo.findGame(gameId)
    const fromAfter = after?.players.find((player) => player.playerId === from?.playerId)
    expect(fromAfter?.items.some((item) => item.id === card?.id)).toBe(false)
    expect(after?.discardedItems.some((item) => item.id === card?.id)).toBe(true)
    expect(after?.log.at(-1)?.logType).toBe('DISCARD')
    expect(after?.log.at(-1)?.publicLog).toContain('has randomly discarded')
    expect(after?.log.at(-1)?.publicLog).toContain(card?.type ?? '')
  })
})

/**
 * New in this port, no old-system equivalent — see
 * `docs/agents/decisions.md` ("Board and manual bookkeeping"). Both routes
 * are deliberately unvalidated beyond ownership and shape, and write no log
 * entry.
 */
describe('tech pyramid repositioning (#168 follow-up)', () => {
  it('moves a chosen tech to a different pyramid slot', async () => {
    const { gameId, starter } = await startedGame('Pyramid reposition')

    const available = await inject(app, {
      url: `/api/games/${gameId}/techs/available`,
      headers: bearer(starter),
    })
    const techName = (await available.json<{ name: string; level: number }[]>())[0]?.name
    expect(techName).toBeDefined()

    const chosen = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/choose`,
      headers: bearer(starter),
      payload: { name: techName },
    })
    expect(chosen.status).toBe(200)
    const logLengthBeforeMove = (await repo.findGame(gameId))?.log.length

    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/slot`,
      headers: bearer(starter),
      payload: { name: techName, slot: 4 },
    })
    expect(moved.status).toBe(200)

    const state = await repo.findGame(gameId)
    const owner = state?.players.find((player) => player.yourTurn)
    const tech = owner?.techsChosen.find((candidate) => candidate.name === techName)
    expect(tech?.slot).toBe(4)
    // No new log entry was appended by the slot move itself.
    expect(state?.log.length).toBe(logLengthBeforeMove)
  })

  it('rejects a bad slot with 400', async () => {
    const { gameId, starter } = await startedGame('Pyramid bad slot')

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/slot`,
      headers: bearer(starter),
      payload: { name: 'Navy', slot: 9 },
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: 'BAD_REQUEST' })
  })

  it('places a Great Person face down as a blank pyramid occupant, slot visible to an opponent but not the name', async () => {
    const { gameId, starter, waiting } = await startedGame('Pyramid placement')

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/GREAT_PERSON`,
      headers: bearer(starter),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    const before = await repo.findGame(gameId)
    const owner = before?.players.find((player) => player.yourTurn)
    const card = owner?.items.find((item) => item.kind === 'greatperson')
    expect(card).toBeDefined()

    const placed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/greatperson/place`,
      headers: bearer(starter),
      payload: { itemId: card?.id, slot: 2 },
    })
    expect(placed.status).toBe(200)

    const after = await repo.findGame(gameId)
    const ownerAfter = after?.players.find((player) => player.playerId === owner?.playerId)
    expect(ownerAfter?.items.some((item) => item.id === card?.id)).toBe(false)
    expect(ownerAfter?.pyramidPlacements).toEqual([{ name: card?.name, slot: 2 }])

    // Public by slot: the opponent's own PlayerView carries the placement's
    // row, but not the card's name — Newton's printed effect places it
    // "facedown" as a "blank" tech card.
    const opponentView = await inject(app, {
      url: `/api/games/${gameId}`,
      headers: bearer(waiting),
    })
    const opponentPayload = await opponentView.json<{
      opponents: { playerId: string; pyramidPlacements: { slot: number }[] }[]
    }>()
    const opponentSeesOwner = opponentPayload.opponents.find(
      (candidate) => candidate.playerId === owner?.playerId,
    )
    expect(opponentSeesOwner?.pyramidPlacements).toEqual([{ slot: 2 }])
    expect(JSON.stringify(opponentSeesOwner?.pyramidPlacements)).not.toContain(card?.name)
  })

  it('moves an already-placed Great Person to a different row', async () => {
    const { gameId, starter } = await startedGame('Pyramid placement move')

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/GREAT_PERSON`,
      headers: bearer(starter),
      payload: {},
    })
    const before = await repo.findGame(gameId)
    const owner = before?.players.find((player) => player.yourTurn)
    const card = owner?.items.find((item) => item.kind === 'greatperson')
    expect(drawn.status).toBe(200)
    expect(card).toBeDefined()

    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/greatperson/place`,
      headers: bearer(starter),
      payload: { itemId: card?.id, slot: 2 },
    })

    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/greatperson/slot`,
      headers: bearer(starter),
      payload: { name: card?.name, slot: 5 },
    })
    expect(moved.status).toBe(200)

    const after = await repo.findGame(gameId)
    const ownerAfter = after?.players.find((player) => player.playerId === owner?.playerId)
    expect(ownerAfter?.pyramidPlacements).toEqual([{ name: card?.name, slot: 5 }])
  })

  it("rejects another player's attempt to move a tech they do not own", async () => {
    const { gameId, starter, waiting } = await startedGame('Pyramid ownership')

    const available = await inject(app, {
      url: `/api/games/${gameId}/techs/available`,
      headers: bearer(starter),
    })
    const techName = (await available.json<{ name: string }[]>())[0]?.name
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/choose`,
      headers: bearer(starter),
      payload: { name: techName },
    })

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/slot`,
      headers: bearer(waiting),
      payload: { name: techName, slot: 4 },
    })
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'ITEM_NOT_FOUND' })
  })
})

describe('hidden information over HTTP', () => {
  it('deals two civ cards to each player when the table fills, seen by their owner alone', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Utdeling', 2)
    const other = await register('Karandras1')
    await inject(app, { method: 'POST', url: `/api/games/${gameId}/join`, headers: bearer(other), payload: {} })

    // Not a search of the whole text: every response lists all card actions, and some are named after a civ.
    const carries = (value: unknown, name: string): boolean =>
      typeof value === 'string'
        ? value === name || value.includes(`Civ : ${name}`)
        : typeof value === 'object' && value !== null && Object.values(value).some((child) => carries(child, name))
    const state = await repo.findGame(gameId)
    for (const [token, mine, theirs] of [[creator, 'cash1981', 'Karandras1'], [other, 'Karandras1', 'cash1981']] as const) {
      const response = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(token) })
      const body: unknown = await response.json()
      const names = (username: string): string[] =>
        (state?.players.find((player) => player.username === username)?.items ?? [])
          .flatMap((item) => (item.kind === 'civ' ? [item.name] : []))
      expect(names(mine)).toHaveLength(2)
      for (const name of names(mine)) expect(carries(body, name)).toBe(true)
      for (const name of names(theirs)) expect(carries(body, name)).toBe(false)
    }
  })

  it('an opponent sees the number of cards, not their contents', async () => {
    const creator = await register('cash1981')
    const gameId = await createGame(creator, 'Skjultspill', 2)
    const other = await register('Karandras1')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })

    await returnDealtCivs(repo, gameId)
    const state = await repo.findGame(gameId)
    const starter = state?.players.find((player) => player.yourTurn)
    const starterToken = starter?.username === 'cash1981' ? creator : other
    const otherToken = starterToken === creator ? other : creator

    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CULTURE_1`,
      headers: bearer(starterToken),
      payload: {},
    })

    // What the player who drew sees
    const own = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(starterToken),
    })
    const ownView = await own.json() as { you: { items: { name: string }[] } }
    const cardName = ownView.you.items[0]?.name
    expect(cardName).toBeDefined()

    // What the opponent sees
    const theirs = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(otherToken),
    })
    const body = theirs.body
    expect(body).not.toContain(cardName as string)

    const theirView = await theirs.json() as {
      opponents: { numberOfItemsInHand: number }[]
    }
    expect(theirView.opponents[0]?.numberOfItemsInHand).toBe(1)
  })

  it('the public log does not give the card away', async () => {
    const { gameId, starter: token } = await startedGame('Loggspill')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CULTURE_1`,
      headers: bearer(token),
      payload: {},
    })

    const state = await repo.findGame(gameId)
    const card = state?.players[0]?.items[0]
    expect(card).toBeDefined()

    const log = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/log/public`,
      headers: bearer(token),
    })
    expect(log.body).not.toContain((card as { name: string }).name)
    expect(log.body).toContain('CultureI')
  })
})

describe('the confirmation of an action', () => {
  const confirmation = (gameId: string, token: string | undefined, after: number) =>
    inject(app, {
      url: `/api/games/${gameId}/confirmation?after=${after}`,
      ...(token === undefined ? {} : { headers: bearer(token) }),
    })

  it('gives the player their own private words and never lets another player read them', async () => {
    const { gameId, starter, waiting } = await startedGame('Bekreft')
    const before = (await repo.findGame(gameId))?.rev ?? 0
    const draw = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CULTURE_1`,
      headers: bearer(starter),
      payload: {},
    })
    expect(draw.status).toBe(200)
    const card = (await repo.findGame(gameId))?.players.find((player) => player.yourTurn)?.items[0]
    expect(card).toBeDefined()
    const cardName = (card as { name: string }).name

    const own = await confirmation(gameId, starter, before)
    expect(own.status).toBe(200)
    expect(own.body).toContain(cardName)

    // The opponent's confirmation names nothing of it, and neither does an outsider's
    const outsider = await register('bekreft-outsider')
    for (const token of [waiting, outsider]) {
      const other = await confirmation(gameId, token, before)
      expect(other.status).toBe(200)
      expect(other.body).not.toContain(cardName)
      expect(await other.json<{ lines: string[] }>()).toEqual({ lines: [] })
    }
    expect((await confirmation(gameId, undefined, before)).status).toBe(401)
    // Only what came after the revision the page already had
    const later = (await repo.findGame(gameId))?.rev ?? 0
    expect(await (await confirmation(gameId, starter, later)).json()).toEqual({ lines: [] })
    expect((await confirmation(gameId, starter, -1)).status).toBe(400)
    expect((await confirmation('missing', starter, 0)).status).toBe(404)
  })

  it('does not turn what another player did to you into your confirmation', async () => {
    const { gameId, starter, waiting } = await startedGame('Bekreft-gave')
    const draw = await inject(app, {
      method: 'POST', url: `/api/games/${gameId}/draw/CULTURE_1`, headers: bearer(starter), payload: {},
    })
    expect(draw.status).toBe(200)
    const state = await repo.findGame(gameId)
    const giver = state?.players.find((player) => player.yourTurn)
    const receiver = state?.players.find((player) => !player.yourTurn)
    const item = giver?.items[0]
    if (giver === undefined || receiver === undefined || item === undefined) throw new Error('no setup')
    const before = state?.rev ?? 0

    const trade = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/items/trade`,
      headers: bearer(starter),
      payload: {
        sheetName: item.sheetName,
        itemNumber: item.itemNumber,
        name: (item as { name: string }).name,
        targetPlayerId: receiver.playerId,
      },
    })
    expect(trade.status).toBe(200)

    // The receiver did nothing since `before`: their confirmation is empty
    expect(await (await confirmation(gameId, waiting, before)).json()).toEqual({ lines: [] })
    // The giver's own is not
    expect((await (await confirmation(gameId, starter, before)).json<{ lines: string[] }>()).lines).not.toEqual([])
  })

  it('keeps private words out of the history list', async () => {
    const { gameId, starter } = await startedGame('Bekreftliste')
    await inject(app, { method: 'POST', url: `/api/games/${gameId}/draw/CULTURE_1`, headers: bearer(starter), payload: {} })
    const card = (await repo.findGame(gameId))?.players.find((player) => player.yourTurn)?.items[0] as { name: string }
    const list = await inject(app, { url: `/api/games/${gameId}/revisions`, headers: bearer(starter) })
    expect(list.body).not.toContain(card.name)
  })
})

describe('the revision of an ended game', () => {
  const endedWith = async (name: string, payload: Record<string, unknown>) => {
    const creator = await register(`${name}-a`)
    const gameId = await createGame(creator, name, 2)
    const other = await register(`${name}-b`)
    await inject(app, { method: 'POST', url: `/api/games/${gameId}/join`, headers: bearer(other), payload: {} })
    const response = await inject(app, { method: 'POST', url: `/api/games/${gameId}/end`, headers: bearer(creator), payload })
    expect(response.status).toBe(200)
    const state = await repo.findGame(gameId)
    const latest = (await repo.listGameRevisions(gameId)).find((revision) => revision.revision === state?.rev)
    return { latest, state }
  }

  it('names only the winner when one was named, and keeps both lines in the log', async () => {
    const { latest, state } = await endedWith('endwin', { winner: 'endwin-b' })

    expect(latest?.publicDescription).toBe('endwin-b won the game! Congratulations!')
    const lines = state?.log.map((entry) => entry.publicLog) ?? []
    expect(lines).toContain('System: endwin-b won the game! Congratulations!')
    expect(lines.some((line) => line.endsWith('Ended this game'))).toBe(true)
  })

  it('says what it always did when there is no winner', async () => {
    const { latest } = await endedWith('endnone', {})

    expect(latest?.publicDescription).toBe('System: endnone-a Ended this game')
  })
})

describe('global game revisions', () => {
  it('returns only a public revision counter and 404 for a missing game', async () => {
    const { gameId, starter, waiting } = await startedGame('Revision marker')
    const current = await repo.findGame(gameId)
    const expected = JSON.stringify({ rev: current?.rev })
    for (const headers of [bearer(starter), bearer(waiting), undefined]) {
      const response = await inject(app, {
        url: `/api/games/${gameId}/rev`,
        ...(headers === undefined ? {} : { headers }),
      })
      expect(response.status).toBe(200)
      expect(response.body).toBe(expected)
      expect(Object.keys(await response.json())).toEqual(['rev'])
    }
    expect((await inject(app, { url: '/api/games/missing/rev' })).status).toBe(404)
  })

  it('lists existing history without loading or serializing a baseline', async () => {
    const token = await register('history-owner')
    const gameId = await createGame(token, 'Existing history')
    const originalFind = repo.findGame.bind(repo)
    const originalEnsure = repo.ensureGameRevision.bind(repo)
    repo.findGame = async () => { throw new Error('full game read') }
    repo.ensureGameRevision = async () => { throw new Error('baseline serialization') }
    try {
      const response = await inject(app, { url: `/api/games/${gameId}/revisions`, headers: bearer(token) })
      expect(response.status).toBe(200)
      expect((await response.json<{ revision: number }[]>())).toHaveLength(1)
    } finally {
      repo.findGame = originalFind
      repo.ensureGameRevision = originalEnsure
    }
    expect((await inject(app, { url: '/api/games/missing/revisions' })).status).toBe(404)
  })

  it('lets only one of two mutations from the same revision commit', async () => {
    const { gameId, starter } = await startedGame('Revision race')
    const before = await repo.findGame(gameId)
    expect(before).toBeDefined()
    if (before === undefined) throw new Error('started game was not stored')

    const originalSave = repo.saveGameWithRevision.bind(repo)
    let arrivals = 0
    let release: (() => void) | undefined
    const bothArrived = new Promise<void>((resolve) => { release = resolve })
    repo.saveGameWithRevision = async (...args) => {
      arrivals += 1
      if (arrivals === 2) release?.()
      await bothArrived
      return originalSave(...args)
    }

    const responses = await Promise.all([
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/turns/done`,
        headers: bearer(starter),
        payload: { phase: 'SOT' },
      }),
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/turns/done`,
        headers: bearer(starter),
        payload: { phase: 'SOT' },
      }),
    ])

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409])
    const after = await repo.findGame(gameId)
    expect(after?.rev).toBe(before.rev + 1)
    const revisions = await repo.listGameRevisions(gameId)
    expect(revisions.filter((revision) => revision.revision === before.rev + 1)).toHaveLength(1)
  })

  it('does not let a private note overwrite a concurrent shared mutation', async () => {
    const { gameId, starter } = await startedGame('Note revision race')
    const before = await repo.findGame(gameId)
    expect(before).toBeDefined()
    if (before === undefined) throw new Error('started game was not stored')

    const originalPrivateSave = repo.saveGameIfRevision.bind(repo)
    const originalSharedSave = repo.saveGameWithRevision.bind(repo)
    let arrivals = 0
    let release: (() => void) | undefined
    const bothArrived = new Promise<void>((resolve) => { release = resolve })
    const waitForBoth = async (): Promise<void> => {
      arrivals += 1
      if (arrivals === 2) release?.()
      await bothArrived
    }
    repo.saveGameIfRevision = async (...args) => {
      await waitForBoth()
      return originalPrivateSave(...args)
    }
    repo.saveGameWithRevision = async (...args) => {
      await waitForBoth()
      return originalSharedSave(...args)
    }

    const [note, shared] = await Promise.all([
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/note`,
        headers: bearer(starter),
        payload: { note: 'must not replace the turn change' },
      }),
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/turns/done`,
        headers: bearer(starter),
        payload: { phase: 'SOT' },
      }),
    ])

    expect([note.status, shared.status].sort()).toEqual([200, 409])
    expect((await repo.findGame(gameId))?.rev).toBe(before.rev + 1)
    if (shared.status === 200) {
      const latest = (await repo.listGameRevisions(gameId)).at(-1)
      expect(latest?.revision).toBe(before.rev + 1)
      expect(latest?.state.players.some((player) => player.playerTurns.some((turn) => turn.done.SOT))).toBe(true)
    }
  })

  it('stores creation and exactly one revision for each shared mutation, but not notes or chat', async () => {
    const creator = await register('revision-owner')
    const gameId = await createGame(creator, 'Revision ledger', 2)

    const initial = await repo.listGameRevisions(gameId)
    expect(initial.map((entry) => entry.revision)).toEqual([0])

    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/note`,
      headers: bearer(creator),
      payload: { note: 'private planning only' },
    })
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(creator),
      payload: { message: 'outside history' },
    })
    const afterPrivateWrites = await repo.listGameRevisions(gameId)
    expect(afterPrivateWrites).toHaveLength(1)
    expect(JSON.stringify(afterPrivateWrites)).not.toContain('private planning only')

    const other = await register('revision-other')
    const joined = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })
    expect(joined.status).toBe(200)

    const revisions = await repo.listGameRevisions(gameId)
    expect(revisions).toHaveLength(2)
    expect(JSON.stringify(revisions)).not.toContain('private planning only')
    expect(revisions[1]?.revision).toBe((await repo.findGame(gameId))?.rev)
    expect(revisions[1]?.state.players).toHaveLength(2)
  })

  it('gives a game saved without a log key a random one before anything is logged', async () => {
    const creator = await register('legacy-key-alice')
    const gameId = await createGame(creator, 'Legacy key', 2)
    const other = await register('legacy-key-bob')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })
    const before = await repo.findGame(gameId)
    if (before === undefined) throw new Error('no game')
    // What `migrateGameState` gives a game saved before the key existed
    expect(await repo.saveGameIfRevision({ ...before, logSecret: '', rev: before.rev + 1 }, before.rev)).toBe(true)
    const owner = before.players.find((entry) => entry.yourTurn)
    const token = owner?.username === 'legacy-key-alice' ? creator : other

    const techs = await inject(app, { url: `/api/games/${gameId}/techs/available`, headers: bearer(token) })
    const tech = (await techs.json<{ name: string }[]>())[0]?.name
    expect((await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/choose`,
      headers: bearer(token),
      payload: { name: tech },
    })).status).toBe(200)

    const after = await repo.findGame(gameId)
    expect(after?.logSecret).toBeTruthy()
    const ids = [
      ...(after?.log.map((entry) => entry.id) ?? []),
      ...(after?.items.map((item) => item.id) ?? []),
      after?.id,
    ]
    expect(ids).not.toContain(after?.logSecret)
  })

  it('authorizes against current membership and projects each historical viewer separately', async () => {
    const creator = await register('history-alice')
    const gameId = await createGame(creator, 'Private history', 2)
    const other = await register('history-bob')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/join`,
      headers: bearer(other),
      payload: {},
    })
    const outsider = await register('history-mallory')
    const state = await repo.findGame(gameId)
    const owner = state?.players.find((entry) => entry.yourTurn)
    expect(owner).toBeDefined()
    const ownerToken = owner?.username === 'history-alice' ? creator : other
    const viewerToken = ownerToken === creator ? other : creator

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CULTURE_1`,
      headers: bearer(ownerToken),
      payload: {},
    })
    expect(drawn.status).toBe(200)
    const afterDraw = await repo.findGame(gameId)
    const secretCard = afterDraw?.players.find((entry) => entry.yourTurn)?.items[0]
    const secretLog = afterDraw?.log.find((entry) => entry.item?.id === secretCard?.id)?.privateLog
    expect(secretCard).toBeDefined()
    expect(secretLog).toBeTruthy()

    const availableTechs = await inject(app, {
      url: `/api/games/${gameId}/techs/available`,
      headers: bearer(ownerToken),
    })
    const secretTech = (await availableTechs.json<{ name: string }[]>())[0]?.name
    expect(secretTech).toBeDefined()
    expect((await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/choose`,
      headers: bearer(ownerToken),
      payload: { name: secretTech },
    })).status).toBe(200)
    const policies = await inject(app, {
      url: `/api/games/${gameId}/socialpolicies`,
      headers: bearer(ownerToken),
    })
    const secretPolicy = (await policies.json<{ name: string }[]>())[0]?.name
    expect(secretPolicy).toBeDefined()
    expect((await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/socialpolicy/choose`,
      headers: bearer(ownerToken),
      payload: { name: secretPolicy },
    })).status).toBe(200)
    const withSecrets = await repo.findGame(gameId)
    const secretOwner = withSecrets?.players.find((entry) => entry.playerId === owner?.playerId)
    const secretTechId = secretOwner?.techsChosen[0]?.id
    const secretPolicyId = secretOwner?.socialPolicies[0]?.id
    expect(secretTechId).toBeDefined()
    expect(secretPolicyId).toBeDefined()

    const list = await inject(app, {
      url: `/api/games/${gameId}/revisions`,
      headers: bearer(ownerToken),
    })
    expect(list.status).toBe(200)
    expect(list.body).not.toContain('"state"')
    expect(list.body).not.toContain('privateDescription')
    // The history names what was done as the public log does, even to its owner
    const secretTechName = secretOwner?.techsChosen[0]?.name
    expect(secretTechName).toBeDefined()
    expect(list.body).not.toContain(secretTechName as string)
    const summaries = await list.json<{ revision: number }[]>()
    const latest = summaries.at(-1)?.revision
    expect(latest).toBeDefined()

    const own = await inject(app, {
      url: `/api/games/${gameId}/revisions/${latest}`,
      headers: bearer(ownerToken),
    })
    const otherView = await inject(app, {
      url: `/api/games/${gameId}/revisions/${latest}`,
      headers: bearer(viewerToken),
    })
    expect(own.status).toBe(200)
    expect(otherView.status).toBe(200)
    expect(own.body).toContain(secretCard?.id as string)
    expect(own.body).toContain(secretLog as string)
    expect(otherView.body).not.toContain(secretCard?.id as string)
    expect(otherView.body).not.toContain(secretLog as string)
    expect(otherView.body).not.toContain('private planning only')
    // The key to the public item numbers stays on the server
    const logSecret = withSecrets?.logSecret
    expect(logSecret).toBeTruthy()
    for (const body of [list.body, own.body, otherView.body]) {
      expect(body).not.toContain(logSecret as string)
    }
    const ownPayload = await own.json<{
      view: { you: { techsChosen: { id: string }[]; socialPolicies: { id: string }[] } }
    }>()
    expect(ownPayload.view.you.techsChosen[0]?.id).toBe(secretTechId)
    expect(ownPayload.view.you.socialPolicies[0]?.id).toBe(secretPolicyId)
    const otherPayload = await otherView.json<{
      view: { opponents: Record<string, unknown>[] }
    }>()
    const opaqueOwner = otherPayload.view.opponents.find(
      (entry) => entry['playerId'] === owner?.playerId,
    )
    expect(opaqueOwner).toBeDefined()
    expect(opaqueOwner).not.toHaveProperty('techsChosen')
    expect(opaqueOwner).not.toHaveProperty('socialPolicies')

    // A non-member is a spectator, not an intruder (issue #81): the routes
    // answer 200, projected the same way an opponent's view already is above.
    for (const url of [
      `/api/games/${gameId}/revisions`,
      `/api/games/${gameId}/revisions/${latest}`,
    ]) {
      const spectator = await inject(app, { url, headers: bearer(outsider) })
      expect(spectator.status).toBe(200)
      expect(spectator.body).not.toContain(secretCard?.id as string)
      expect(spectator.body).not.toContain(secretLog as string)
    }
    const anonymous = await inject(app, { url: `/api/games/${gameId}/revisions/${latest}` })
    expect(anonymous.status).toBe(200)
    expect(anonymous.body).not.toContain(secretCard?.id as string)
    expect(anonymous.body).not.toContain(secretLog as string)
    const anonymousPayload = await anonymous.json<{ view: { you: unknown } }>()
    expect(anonymousPayload.view.you).toBeNull()
  })

  it('creates a reliable baseline for an older game and deletes revisions with the game', async () => {
    const creator = await register('baseline-owner')
    const gameId = await createGame(creator, 'Baseline game', 2)
    const stored = await repo.findGame(gameId)
    expect(stored).toBeDefined()
    if (stored === undefined) throw new Error('created game was not stored')
    await repo.deleteGame(gameId)
    await repo.saveGame({ ...stored, rev: 7 })

    const listed = await inject(app, {
      url: `/api/games/${gameId}/revisions`,
      headers: bearer(creator),
    })
    expect(listed.status).toBe(200)
    expect((await listed.json<{ revision: number }[]>()).map((entry) => entry.revision)).toEqual([7])

    const deleted = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(creator),
      payload: {},
    })
    expect(deleted.status).toBe(204)
    expect(await repo.listGameRevisions(gameId)).toEqual([])
  })

  it('does not recreate a baseline after the game is concurrently deleted', async () => {
    const creator = await register('baseline-delete-owner')
    const gameId = await createGame(creator, 'Baseline delete race', 2)
    const stored = await repo.findGame(gameId)
    expect(stored).toBeDefined()
    if (stored === undefined) throw new Error('created game was not stored')
    await repo.deleteGame(gameId)
    await repo.saveGame({ ...stored, rev: 9 })

    const originalEnsure = repo.ensureGameRevision.bind(repo)
    let resume: (() => void) | undefined
    let entered: (() => void) | undefined
    const ensureEntered = new Promise<void>((resolve) => { entered = resolve })
    const mayResume = new Promise<void>((resolve) => { resume = resolve })
    repo.ensureGameRevision = async (...args) => {
      entered?.()
      await mayResume
      return originalEnsure(...args)
    }

    const listing = inject(app, {
      url: `/api/games/${gameId}/revisions`,
      headers: bearer(creator),
    })
    await ensureEntered
    expect(await repo.deleteGame(gameId)).toBe(true)
    resume?.()

    expect((await listing).status).toBe(404)
    expect(await repo.listGameRevisions(gameId)).toEqual([])
  })
})

describe('revealed and discarded items feed', () => {
  interface RevealedEntryDto {
    readonly item: { readonly id: string; readonly sheetName: string }
    readonly username: string | null
    readonly revealed: boolean
    readonly discarded: boolean
  }
  interface RevealedPageDto {
    readonly items: RevealedEntryDto[]
    readonly total: number
    readonly page: number
    readonly size: number
  }

  async function drawAndReveal(gameId: string, token: string, sheetName: string): Promise<void> {
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/${sheetName}`,
      headers: bearer(token),
      payload: {},
    })
    const state = await repo.findGame(gameId)
    const item = state?.players
      .flatMap((player) => player.items)
      .find((candidate) => candidate.sheetName === sheetName && candidate.hidden)
    if (item === undefined) throw new Error(`no hidden ${sheetName} to reveal`)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/items/reveal`,
      headers: bearer(token),
      payload: { sheetName, itemNumber: item.itemNumber },
    })
  }

  it('pages the feed server-side and names the revealing player', async () => {
    const { gameId, starter } = await startedGame('Avslørt')
    const me = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(starter) })
    const myName = (await me.json() as { you: { username: string } }).you.username

    await drawAndReveal(gameId, starter, 'CULTURE_1')
    await queueToken(gameId, 'hut', 'Wheat')
    await drawAndReveal(gameId, starter, 'HUTS')

    const first = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/revealed?page=1&size=1`,
      headers: bearer(starter),
    })
    expect(first.status).toBe(200)
    const firstPage = await first.json() as RevealedPageDto
    expect(firstPage.total).toBe(2)
    expect(firstPage.size).toBe(1)
    expect(firstPage.page).toBe(1)
    expect(firstPage.items).toHaveLength(1)
    expect(firstPage.items[0]?.revealed).toBe(true)
    expect(firstPage.items[0]?.username).toBe(myName)

    const second = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/revealed?page=2&size=1`,
      headers: bearer(starter),
    })
    const secondPage = await second.json() as RevealedPageDto
    expect(secondPage.items).toHaveLength(1)
    expect(secondPage.items[0]?.item.id).not.toBe(firstPage.items[0]?.item.id)
  })

  it('does not leak a hidden hand card', async () => {
    const { gameId, starter } = await startedGame('Skjult')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CULTURE_1`,
      headers: bearer(starter),
      payload: {},
    })
    const state = await repo.findGame(gameId)
    const card = state?.players.flatMap((player) => player.items).find((item) => item.hidden)
    expect(card).toBeDefined()

    const response = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/revealed`,
      headers: bearer(starter),
    })
    const page = await response.json() as RevealedPageDto
    expect(page.total).toBe(0)
    expect(response.body).not.toContain((card as { name: string }).name)
  })

  it('clamps an oversized page size', async () => {
    const { gameId, starter } = await startedGame('Tak')
    const response = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/revealed?size=9999`,
      headers: bearer(starter),
    })
    expect((await response.json() as RevealedPageDto).size).toBe(100)
  })
})

describe('storage', () => {
  it('games survive a new app against the same repository', async () => {
    const { gameId, starter: token } = await startedGame('Lagringsspill')

    // A fresh Hono app against the same repository, like a restart on the same data file
    const { createApp } = await import('../src/app.js')
    const restarted = createApp({ repo, tokenSecret: 'test-secret' })

    const game = await inject(restarted, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(token),
    })
    expect(game.status).toBe(200)
    expect((await game.json() as { name: string }).name).toBe('Lagringsspill')
  })
})

describe('turn membership', () => {
  it('a non-member gets 403 from marking a phase done, a member still succeeds', async () => {
    const { gameId, starter } = await startedGame('Utenforspill')
    const outsider = await register('Utenforspill-outsider')

    const blocked = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/done`,
      headers: bearer(outsider),
      payload: { phase: 'SOT' },
    })
    expect(blocked.status).toBe(403)
    expect((await blocked.json() as { error: string }).error).toBe('NO_ACCESS')

    const allowed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/done`,
      headers: bearer(starter),
      payload: { phase: 'SOT' },
    })
    expect(allowed.status).toBe(200)
  })
})

describe('the live game response and the log (#410)', () => {
  it('carries only the newest log lines, while the paged log endpoint still has the whole history', async () => {
    const { gameId, starter } = await startedGame('Begrenset logg')
    const state = await repo.findGame(gameId)
    const filler = Array.from({ length: 60 }, (_, n) => ({ ...state!.log[0]!, id: `filler-${n}`, publicLog: `Line ${n}` }))
    await repo.saveGame({ ...state!, log: [...state!.log, ...filler] })

    const view = await (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(starter) })).json() as { log: { id: string }[] }
    expect(view.log).toHaveLength(30)
    expect(view.log.at(-1)?.id).toBe('filler-59')

    const page = await (await inject(app, { url: `/api/games/${gameId}/log/public?page=1&size=100`, headers: bearer(starter) })).json() as { total: number }
    expect(page.total).toBeGreaterThan(60)
  })
})

describe('No research (#414)', () => {
  it('ends Research with a public line that says the trade is kept, and refuses it before the earlier phases are done', async () => {
    const { gameId, starter } = await startedGame('Ingen forskning')
    const post = (payload: object) =>
      inject(app, { method: 'POST', url: `/api/games/${gameId}/turns/done`, headers: bearer(starter), payload })

    expect((await post({ phase: 'RESEARCH', noResearch: true })).status).toBe(409)
    expect((await post({ phase: 'CM', noResearch: true })).status).toBe(400)

    expect((await post({ phase: 'MOVEMENT' })).status).toBe(200)
    expect((await post({ phase: 'RESEARCH', noResearch: true })).status).toBe(200)
    const log = await (await inject(app, { url: `/api/games/${gameId}/log/public`, headers: bearer(starter) })).json() as { message: string }[]
    expect(log.some((entry) => /chose no research and retains \d+ trade/.test(entry.message))).toBe(true)
  })
})

describe('log timestamps and order', () => {
  it('every log entry has a timestamp right after the game is created', async () => {
    const { gameId, starter } = await startedGame('Tidsstempel')

    const log = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/log/public`,
      headers: bearer(starter),
    })
    expect(log.status).toBe(200)
    const entries = await log.json() as { createdAt: string | null }[]
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.every((entry) => entry.createdAt !== null)).toBe(true)
  })

  it('pages the log on the server: a page holds `size` lines, newest first, with the total (#410)', async () => {
    const { gameId, starter } = await startedGame('Sidene')
    const all = await (await inject(app, { url: `/api/games/${gameId}/log/public`, headers: bearer(starter) })).json() as { id: string }[]
    expect(all.length).toBeGreaterThan(1)

    const first = await inject(app, { url: `/api/games/${gameId}/log/public?page=1&size=1`, headers: bearer(starter) })
    const second = await inject(app, { url: `/api/games/${gameId}/log/public?page=2&size=1`, headers: bearer(starter) })
    const one = await first.json() as { entries: { id: string }[]; total: number; page: number; size: number }
    const two = await second.json() as { entries: { id: string }[]; total: number; page: number }
    expect(one).toMatchObject({ total: all.length, page: 1, size: 1 })
    expect(one.entries.map((e) => e.id)).toEqual([all[0]?.id])
    expect(two.entries.map((e) => e.id)).toEqual([all[1]?.id])

    const priv = await inject(app, { url: `/api/games/${gameId}/log/private?page=1`, headers: bearer(starter) })
    expect(await priv.json()).toMatchObject({ page: 1, size: 30 })
  })

  it('reads newest-first even when two entries share a timestamp', async () => {
    const { gameId, starter } = await startedGame('Sammetid')

    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game not found')
    expect(state.log.length).toBeGreaterThanOrEqual(2)

    // Force every entry to the same timestamp, as if they had all landed in
    // the same second. A stable sort on the timestamp alone would then read
    // them back in insertion (oldest-first) order.
    const sameInstant = '2026-01-01T00:00:00.000Z'
    const stamped = {
      ...state,
      log: state.log.map((entry) => ({ ...entry, createdAt: sameInstant })),
    }
    await repo.saveGame(stamped)

    const log = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/log/public`,
      headers: bearer(starter),
    })
    const entries = await log.json() as { id: string }[]
    const expectedNewestFirst = state.log
      .filter((entry) => entry.publicLog !== '')
      .map((entry) => entry.id)
      .reverse()
    expect(entries.map((entry) => entry.id)).toEqual(expectedNewestFirst)
  })
})

describe('arena rev guard', () => {
  it('initiateBattle with a stale rev returns 409', async () => {
    const { gameId, starter } = await startedGame('Rev-guard')

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: 'barbarians', rev: 9999 },
    })
    expect(response.status).toBe(409)
    expect((await response.json() as { error: string }).error).toBe('CONFLICT')
  })
})

describe('arena Sun Tzu', () => {
  it('refuses the pass without the card, and with no battle', async () => {
    const { gameId, starter, waiting } = await startedGame('Arena-sun-tzu')
    const noBattle = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/sun-tzu`,
      headers: bearer(starter),
      payload: {},
    })
    expect(noBattle.status).not.toBe(200)

    const waitingView = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(waiting) })
    const waitingId = (await waitingView.json() as { you: { playerId: string } }).you.playerId
    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: waitingId },
    })
    expect(initiated.status).toBe(200)

    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/sun-tzu`,
      headers: bearer(starter),
      payload: {},
    })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(await refused.json())).toContain('Sun Tzu')
  })
})

describe('arena Zhukov', () => {
  it('refuses a wound before Zhukov has been played', async () => {
    const { gameId, starter, waiting } = await startedGame('Arena-zhukov')
    const waitingView = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(waiting) })
    const waitingId = (await waitingView.json() as { you: { playerId: string } }).you.playerId
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: waitingId },
    })

    const missing = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/zhukov`,
      headers: bearer(starter),
      payload: {},
    })
    expect(missing.status).toBe(400)
    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/zhukov`,
      headers: bearer(starter),
      payload: { arenaUnitId: 'nobody' },
    })
    expect(refused.status).toBe(409)
    expect(JSON.stringify(await refused.json())).toContain('Zhukov')
  })
})

describe('arena place and rotate', () => {
  it('places a unit and rotates it 90 degrees through the API', async () => {
    const { gameId, starter, waiting } = await startedGame('Arena-rotate')

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/INFANTRY`,
      headers: bearer(starter),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    const battlehand = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/draw`,
      headers: bearer(starter),
      payload: { numberOfUnits: 1 },
    })
    expect(battlehand.status).toBe(200)
    const battlehandView = await battlehand.json() as {
      rev: number
      you: { battlehand: { id: string; attack: number; health: number }[] }
    }
    const unit = battlehandView.you.battlehand[0]!

    // initiateBattle takes the opponent's playerId, not their token.
    const waitingView = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(waiting),
    })
    const waitingId = (await waitingView.json() as { you: { playerId: string } }).you.playerId

    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: waitingId, rev: battlehandView.rev },
    })
    expect(initiated.status).toBe(200)
    const initiatedView = await initiated.json() as { rev: number }

    const placed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/place`,
      headers: bearer(starter),
      payload: {
        unitId: unit.id,
        side: 'attacker',
        position: 0,
        attack: unit.attack,
        health: unit.health,
        rev: initiatedView.rev,
      },
    })
    expect(placed.status).toBe(200)
    const placedView = await placed.json() as {
      rev: number
      battle: { arena: { id: string; rotation: number }[] }
    }
    const arenaUnitId = placedView.battle.arena[0]!.id
    expect(placedView.battle.arena[0]!.rotation).toBe(0)

    const rotated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${arenaUnitId}/rotate`,
      headers: bearer(starter),
      payload: { rev: placedView.rev },
    })
    expect(rotated.status).toBe(200)
    const rotatedView = await rotated.json() as {
      battle: { arena: { rotation: number; attack: number; health: number }[] }
    }
    // Counter-clockwise: the first press goes to 270°, not 90° (issue #68).
    expect(rotatedView.battle.arena[0]!.rotation).toBe(270)
    expect(rotatedView.battle.arena[0]!.attack).toBe(unit.attack + 1)
    expect(rotatedView.battle.arena[0]!.health).toBe(unit.health + 1)
  })

  it('moves a placed unit, undoes a kill, and returns a unit to hand through the API', async () => {
    const { gameId, starter, waiting } = await startedGame('Arena-move')

    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/INFANTRY`,
      headers: bearer(starter),
      payload: {},
    })
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/ARTILLERY`,
      headers: bearer(starter),
      payload: {},
    })
    const battlehand = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/draw`,
      headers: bearer(starter),
      payload: { numberOfUnits: 2 },
    })
    const battlehandView = await battlehand.json() as {
      rev: number
      you: { battlehand: { id: string; attack: number; health: number }[] }
    }
    const [unitA, unitB] = battlehandView.you.battlehand

    const waitingView = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(waiting),
    })
    const waitingId = (await waitingView.json() as { you: { playerId: string } }).you.playerId

    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: waitingId, rev: battlehandView.rev },
    })
    const initiatedView = await initiated.json() as { rev: number }

    const placedA = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/place`,
      headers: bearer(starter),
      payload: { unitId: unitA!.id, side: 'attacker', position: 0, attack: unitA!.attack, health: unitA!.health, rev: initiatedView.rev },
    })
    const placedAView = await placedA.json() as { rev: number; battle: { arena: { id: string }[] } }
    const arenaUnitAId = placedAView.battle.arena[0]!.id

    const placedB = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/place`,
      headers: bearer(starter),
      payload: { unitId: unitB!.id, side: 'attacker', position: 1, attack: unitB!.attack, health: unitB!.health, rev: placedAView.rev },
    })
    const placedBView = await placedB.json() as { rev: number; battle: { arena: { id: string; position: number }[] } }
    const arenaUnitBId = placedBView.battle.arena.find((u) => u.id !== arenaUnitAId)!.id

    // Move A to front #2.
    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${arenaUnitAId}/move`,
      headers: bearer(starter),
      payload: { position: 2, rev: placedBView.rev },
    })
    expect(moved.status).toBe(200)
    const movedView = await moved.json() as { rev: number; battle: { arena: { id: string; position: number }[] } }
    expect(movedView.battle.arena.find((u) => u.id === arenaUnitAId)!.position).toBe(2)

    // Kill A, then undo the kill — it stays in the arena throughout.
    const killed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${arenaUnitAId}/kill`,
      headers: bearer(starter),
      payload: { rev: movedView.rev },
    })
    const killedView = await killed.json() as {
      rev: number
      battle: { arena: { id: string; killed: boolean }[] }
      battleSummary: { side: string; unitCount: number }[]
    }
    expect(killedView.battle.arena).toHaveLength(2)
    expect(killedView.battle.arena.find((u) => u.id === arenaUnitAId)!.killed).toBe(true)
    // The killed unit no longer counts toward the living total.
    expect(killedView.battleSummary.find((s) => s.side === 'attacker')!.unitCount).toBe(1)

    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${arenaUnitAId}/kill`,
      headers: bearer(starter),
      payload: { rev: killedView.rev },
    })
    const undoneView = await undone.json() as { rev: number; battle: { arena: { id: string; killed: boolean }[] } }
    expect(undoneView.battle.arena.find((u) => u.id === arenaUnitAId)!.killed).toBe(false)

    // Return B to hand — undoes its placement.
    const returned = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${arenaUnitBId}/return`,
      headers: bearer(starter),
      payload: { rev: undoneView.rev },
    })
    expect(returned.status).toBe(200)
    const returnedView = await returned.json() as {
      rev: number
      battle: { arena: { id: string }[] }
      you: { battlehand: { id: string; inBattle: boolean }[] }
    }
    expect(returnedView.battle.arena).toHaveLength(1)
    expect(returnedView.you.battlehand.find((u) => u.id === unitB!.id)?.inBattle).toBe(false)

    // Kill A again and end the battle: End battle discards A's card.
    const killedAgain = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${arenaUnitAId}/kill`,
      headers: bearer(starter),
      payload: { rev: returnedView.rev },
    })
    const killedAgainView = await killedAgain.json() as { rev: number }

    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end`,
      headers: bearer(starter),
      payload: { rev: killedAgainView.rev },
    })
    expect(ended.status).toBe(200)
    const endedView = await ended.json() as {
      battle: unknown
      you: { battlehand: { id: string; inBattle: boolean }[]; items: { id: string; inBattle?: boolean }[] }
    }
    expect(endedView.battle).toBeNull()
    expect(endedView.you.battlehand.some((u) => u.id === unitA!.id)).toBe(false)
    expect(endedView.you.items.some((u) => u.id === unitA!.id)).toBe(false)
    expect((await repo.findGame(gameId))?.discardedItems.some((item) => item.id === unitA!.id)).toBe(true)
  })

  it('lets a new unit reinforce a front a killed unit still holds', async () => {
    const { gameId, starter, waiting } = await startedGame('Arena-reinforce')

    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/INFANTRY`,
      headers: bearer(starter),
      payload: {},
    })
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/ARTILLERY`,
      headers: bearer(starter),
      payload: {},
    })
    const battlehand = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/draw`,
      headers: bearer(starter),
      payload: { numberOfUnits: 2 },
    })
    const battlehandView = await battlehand.json() as {
      rev: number
      you: { battlehand: { id: string; attack: number; health: number }[] }
    }
    const [fallen, reinforcement] = battlehandView.you.battlehand

    const waitingView = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(waiting),
    })
    const waitingId = (await waitingView.json() as { you: { playerId: string } }).you.playerId

    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: waitingId, rev: battlehandView.rev },
    })
    const initiatedView = await initiated.json() as { rev: number }

    const placedFallen = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/place`,
      headers: bearer(starter),
      payload: {
        unitId: fallen!.id, side: 'attacker', position: 0,
        attack: fallen!.attack, health: fallen!.health, rev: initiatedView.rev,
      },
    })
    const placedFallenView = await placedFallen.json() as { rev: number; battle: { arena: { id: string }[] } }
    const fallenArenaId = placedFallenView.battle.arena[0]!.id

    const killed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/${fallenArenaId}/kill`,
      headers: bearer(starter),
      payload: { rev: placedFallenView.rev },
    })
    const killedView = await killed.json() as { rev: number }

    // Reinforce the same front (position 0) with a second unit.
    const reinforced = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/place`,
      headers: bearer(starter),
      payload: {
        unitId: reinforcement!.id, side: 'attacker', position: 0,
        attack: reinforcement!.attack, health: reinforcement!.health, rev: killedView.rev,
      },
    })
    expect(reinforced.status).toBe(200)
    const reinforcedView = await reinforced.json() as {
      rev: number
      battle: { arena: { id: string; unit: { id: string }; killed: boolean; position: number }[] }
      you: { battlehand: { id: string; inBattle: boolean }[]; items: { id: string; inBattle?: boolean }[] }
    }

    // One live unit on that front — the fallen one is gone, not stacked.
    expect(reinforcedView.battle.arena).toHaveLength(1)
    expect(reinforcedView.battle.arena[0]!.unit.id).toBe(reinforcement!.id)
    expect(reinforcedView.battle.arena[0]!.position).toBe(0)
    expect(reinforcedView.battle.arena[0]!.killed).toBe(false)

    // The fallen card stays locked (not discarded, not yet back in hand)
    // for the rest of the battle — reinforcing a front does not free up
    // what it displaces (issue #75's chosen design).
    expect(reinforcedView.you.battlehand.find((u) => u.id === fallen!.id)?.inBattle).toBe(true)
    expect(reinforcedView.you.items.find((u) => u.id === fallen!.id)?.inBattle).toBe(true)

    // Ending the battle discards it, as it does every killed unit's card.
    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end`,
      headers: bearer(starter),
      payload: { rev: reinforcedView.rev },
    })
    expect(ended.status).toBe(200)
    const endedView = await ended.json() as {
      you: { battlehand: { id: string }[]; items: { id: string }[] }
    }
    expect(endedView.you.battlehand.some((u) => u.id === fallen!.id)).toBe(false)
    expect(endedView.you.items.some((u) => u.id === fallen!.id)).toBe(false)
    expect((await repo.findGame(gameId))?.discardedItems.some((item) => item.id === fallen!.id)).toBe(true)
  })
})

describe('the Chinese save a killed unit after the battle', () => {
  /** The starter is Chinese and fights the barbarians (the other player controls them); one of their units is killed. */
  async function chineseLoss(name: string) {
    const { gameId, starter, waiting } = await startedGame(name)
    let state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const starterId = state.players.find((player) => player.yourTurn)?.playerId ?? ''
    state = {
      ...state,
      players: state.players.map((player) =>
        player.playerId === starterId ? { ...player, civilization: { kind: 'civ', name: 'Chinese' } as unknown as typeof player.civilization } : player,
      ),
    }
    state = unwrap(draw(state, { playerId: starterId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId: starterId, numberOfDraws: 1 }))
    state = unwrap(initiateBattle(state, { initiatorId: starterId, opponentId: 'barbarians' }))
    const controllerId = state.battle?.defender.playerId ?? ''
    const own = findPlayer(state, starterId)?.battlehand[0]
    const barbarian = findPlayer(state, controllerId)?.barbarians[0]
    if (own === undefined || barbarian === undefined) throw new Error('no units')
    state = unwrap(placeUnitInArena(state, { playerId: starterId, unitId: own.id, side: 'attacker', position: 0, attack: 1, health: 3 }))
    state = unwrap(placeUnitInArena(state, { playerId: controllerId, unitId: barbarian.id, side: 'defender', position: 0, attack: 1, health: 3 }))
    const mine = state.battle?.arena.find((unit) => unit.side === 'attacker')
    if (mine === undefined) throw new Error('no attacker')
    state = unwrap(killArenaUnit(state, { playerId: starterId, arenaUnitId: mine.id }))
    await repo.saveGame(state)
    return { gameId, starter, waiting, unitId: mine.id, rev: state.rev }
  }

  it('lets anyone end the battle, then offers the save to the Chinese player alone, who gets the card back', async () => {
    const { gameId, starter, waiting, unitId } = await chineseLoss('Chinese-save')
    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end`,
      headers: bearer(waiting),
      payload: {},
    })
    expect(ended.status).toBe(200)
    const opponentView = (await ended.json()) as { you: { chineseSave: unknown } }
    expect(opponentView.you.chineseSave).toBeNull()
    expect(JSON.stringify(opponentView)).not.toContain(unitId)

    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/chinese-save`,
      headers: bearer(waiting),
      payload: { arenaUnitId: unitId },
    })
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { error: string }).error).toBe('CHINESE_SAVE_UNAVAILABLE')

    const missing = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/chinese-save`,
      headers: bearer(starter),
      payload: {},
    })
    expect(missing.status).toBe(400)
    const wrong = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/chinese-save`,
      headers: bearer(starter),
      payload: { arenaUnitId: 'no-such-unit' },
    })
    expect(wrong.status).toBe(400)
    expect(((await wrong.json()) as { error: string }).error).toBe('CHINESE_SAVE_INVALID')

    const saved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/chinese-save`,
      headers: bearer(starter),
      payload: { arenaUnitId: unitId },
    })
    expect(saved.status).toBe(200)
    const savedView = (await saved.json()) as { you: { chineseSave: unknown; items: { id: string }[] } }
    expect(savedView.you.chineseSave).toBeNull()
    const game = await repo.findGame(gameId)
    expect(game?.endedBattle?.chineseSaved).toBe(unitId)
    const cardId = game?.endedBattle?.battle.arena.find((unit) => unit.id === unitId)?.unit.id
    expect(savedView.you.items.some((item) => item.id === cardId)).toBe(true)
    expect(game?.discardedItems.some((item) => item.id === cardId)).toBe(false)
  })
})

describe('undo end battle', () => {
  /** Two players, one placed unit, battle initiated by `starter` and ended by them. */
  async function endedBattle(name: string) {
    const { gameId, starter, waiting } = await startedGame(name)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/INFANTRY`,
      headers: bearer(starter),
      payload: {},
    })
    const battlehand = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/draw`,
      headers: bearer(starter),
      payload: { numberOfUnits: 1 },
    })
    const battlehandView = await battlehand.json() as {
      rev: number
      you: { playerId: string; battlehand: { id: string; attack: number; health: number }[] }
    }
    const unit = battlehandView.you.battlehand[0]!

    const waitingView = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(waiting),
    })
    const waitingId = (await waitingView.json() as { you: { playerId: string } }).you.playerId

    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/initiate`,
      headers: bearer(starter),
      payload: { opponentId: waitingId, rev: battlehandView.rev },
    })
    const initiatedView = await initiated.json() as { rev: number }
    const placed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/place`,
      headers: bearer(starter),
      payload: { unitId: unit.id, side: 'attacker', position: 0, attack: unit.attack, health: unit.health, rev: initiatedView.rev },
    })
    const placedView = await placed.json() as { rev: number; battle: { id: string; arena: { id: string }[] } }
    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end`,
      headers: bearer(starter),
      payload: { rev: placedView.rev },
    })
    expect(ended.status).toBe(200)
    const endedView = await ended.json() as { rev: number }
    return {
      gameId, starter, waiting, waitingId, unit,
      starterId: battlehandView.you.playerId,
      battleId: placedView.battle.id,
      arenaUnitId: placedView.battle.arena[0]!.id,
      endedRev: endedView.rev,
    }
  }

  it('the player who ended the battle gets it back, and everyone sees only who ended it meanwhile', async () => {
    const game = await endedBattle('Undo-end')

    for (const token of [game.starter, game.waiting]) {
      const view = await inject(app, {
        method: 'GET',
        url: `/api/games/${game.gameId}`,
        headers: bearer(token),
      })
      const text = await view.text()
      const json = JSON.parse(text) as { battle: unknown; battleUndo: unknown }
      expect(json.battle).toBeNull()
      expect(json.battleUndo).toEqual({ endedBy: game.starterId })
      // Nothing of the discarded arena is sent
      expect(text).not.toContain(game.battleId)
      expect(text).not.toContain(game.arenaUnitId)
    }

    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${game.gameId}/battle/arena/end/undo`,
      headers: bearer(game.starter),
      payload: { rev: game.endedRev },
    })
    expect(undone.status).toBe(200)
    const undoneView = await undone.json() as {
      rev: number
      battle: { id: string; arena: { id: string }[] }
      battleUndo: unknown
      you: { battlehand: { id: string; inBattle: boolean }[] }
    }
    expect(undoneView.battle.id).toBe(game.battleId)
    expect(undoneView.battle.arena.map((u) => u.id)).toEqual([game.arenaUnitId])
    expect(undoneView.battleUndo).toBeNull()
    expect(undoneView.you.battlehand.find((u) => u.id === game.unit.id)?.inBattle).toBe(true)
    expect(undoneView.rev).toBe(game.endedRev + 1)
  })

  it('another player cannot undo it, and nothing changes', async () => {
    const game = await endedBattle('Undo-end-other')

    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${game.gameId}/battle/arena/end/undo`,
      headers: bearer(game.waiting),
      payload: { rev: game.endedRev },
    })
    expect(refused.status).toBe(403)

    const view = await inject(app, {
      method: 'GET',
      url: `/api/games/${game.gameId}`,
      headers: bearer(game.starter),
    })
    const after = await view.json() as { rev: number; battle: unknown; battleUndo: unknown }
    expect(after.rev).toBe(game.endedRev)
    expect(after.battle).toBeNull()
    expect(after.battleUndo).toEqual({ endedBy: game.starterId })
  })

  it('is refused with a stale rev, and once a new battle has started', async () => {
    const game = await endedBattle('Undo-end-late')

    const stale = await inject(app, {
      method: 'POST',
      url: `/api/games/${game.gameId}/battle/arena/end/undo`,
      headers: bearer(game.starter),
      payload: { rev: game.endedRev - 1 },
    })
    expect(stale.status).toBe(409)
    expect((await stale.json() as { error: string }).error).toBe('CONFLICT')

    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${game.gameId}/battle/arena/initiate`,
      headers: bearer(game.waiting),
      payload: { opponentId: game.starterId, rev: game.endedRev },
    })
    expect(initiated.status).toBe(200)
    const initiatedView = await initiated.json() as { rev: number; battleUndo: unknown }
    expect(initiatedView.battleUndo).toBeNull()

    const late = await inject(app, {
      method: 'POST',
      url: `/api/games/${game.gameId}/battle/arena/end/undo`,
      headers: bearer(game.starter),
      payload: { rev: initiatedView.rev },
    })
    expect(late.status).toBe(409)
    expect((await late.json() as { error: string }).error).toBe('BATTLE_ALREADY_ACTIVE')
  })

  it('answers 404 when no battle has been ended', async () => {
    const { gameId, starter } = await startedGame('Undo-end-none')
    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end/undo`,
      headers: bearer(starter),
      payload: {},
    })
    expect(response.status).toBe(404)
    expect((await response.json() as { error: string }).error).toBe('NO_BATTLE_ACTIVE')
  })
})

describe('undo of End battle after the Aztecs spent what they gained', () => {
  /** The starter is Aztec, beats the barbarians (the other player controls them) and ends the battle: 3 trade and 1 culture. */
  async function aztecWin(name: string) {
    const { gameId, starter } = await startedGame(name)
    let state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('missing game')
    const starterId = state.players.find((player) => player.yourTurn)?.playerId ?? ''
    state = {
      ...state,
      players: state.players.map((player) =>
        player.playerId === starterId
          ? { ...player, civilization: { kind: 'civ', name: 'Aztecs' } as unknown as typeof player.civilization, stats: { ...player.stats, trade: 0, culture: 0 } }
          : player,
      ),
    }
    state = unwrap(draw(state, { playerId: starterId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId: starterId, numberOfDraws: 1 }))
    state = unwrap(initiateBattle(state, { initiatorId: starterId, opponentId: 'barbarians' }))
    const controllerId = state.battle?.defender.playerId ?? ''
    const own = findPlayer(state, starterId)?.battlehand[0]
    const barbarian = findPlayer(state, controllerId)?.barbarians[0]
    if (own === undefined || barbarian === undefined) throw new Error('no units')
    state = unwrap(placeUnitInArena(state, { playerId: starterId, unitId: own.id, side: 'attacker', position: 0, attack: 1, health: 3 }))
    state = unwrap(placeUnitInArena(state, { playerId: controllerId, unitId: barbarian.id, side: 'defender', position: 0, attack: 1, health: 3 }))
    const theirs = state.battle?.arena.find((unit) => unit.side === 'defender')
    if (theirs === undefined) throw new Error('no defender')
    state = unwrap(killArenaUnit(state, { playerId: starterId, arenaUnitId: theirs.id }))
    await repo.saveGame(state)
    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end`,
      headers: bearer(starter),
      payload: {},
    })
    expect(ended.status).toBe(200)
    return { gameId, starter, starterId }
  }

  it('answers 409 END_BATTLE_UNDO_AZTEC_SPENT with the game unchanged, and takes the whole gain back when it is there', async () => {
    const { gameId, starter, starterId } = await aztecWin('Aztec-undo')
    const won = await repo.findGame(gameId)
    expect(findPlayer(won as GameState, starterId)?.stats).toMatchObject({ trade: 3, culture: 1 })
    // Everything spent since: the undo is refused
    await repo.saveGame({
      ...(won as GameState),
      players: (won as GameState).players.map((player) => (player.playerId === starterId ? { ...player, stats: { ...player.stats, trade: 1, culture: 0 } } : player)),
    })
    const before = await repo.findGame(gameId)
    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end/undo`,
      headers: bearer(starter),
      payload: {},
    })
    expect(refused.status).toBe(409)
    const body = (await refused.json()) as { error: string; message: string }
    expect(body.error).toBe('END_BATTLE_UNDO_AZTEC_SPENT')
    expect(body.message).toContain('has been spent')
    const after = await repo.findGame(gameId)
    expect(after?.rev).toBe(before?.rev)
    expect(after?.battle).toBeNull()
    expect(after?.endedBattle).not.toBeNull()
    expect(findPlayer(after as GameState, starterId)?.stats).toMatchObject({ trade: 1, culture: 0 })

    // With the gain back in the hand the same request succeeds and takes exactly it back
    await repo.saveGame({
      ...(after as GameState),
      players: (after as GameState).players.map((player) => (player.playerId === starterId ? { ...player, stats: { ...player.stats, trade: 4, culture: 1 } } : player)),
    })
    const undone = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/battle/arena/end/undo`,
      headers: bearer(starter),
      payload: {},
    })
    expect(undone.status).toBe(200)
    expect(findPlayer((await repo.findGame(gameId)) as GameState, starterId)?.stats).toMatchObject({ trade: 1, culture: 0 })
  })
})

/** Voting away a civilization reveal through the API. */
describe('undo of a civilization reveal', () => {
  it('offers the undo on the reveal, and a unanimous vote puts the setup back', async () => {
    const tokens: Record<string, string> = {}
    for (const username of ['cash1981', 'Karandras1', 'Itchi', 'Chul']) {
      tokens[username] = await register(username)
    }
    const gameId = await createGame(tokens['cash1981'] as string, 'Angre civ', 4)
    for (const username of ['Karandras1', 'Itchi', 'Chul']) {
      const join = await inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/join`,
        headers: bearer(tokens[username] as string),
        payload: {},
      })
      expect(join.status).toBe(200)
    }
    await returnDealtCivs(repo, gameId)
    let state = await repo.findGame(gameId)
    const starterName = (state === undefined ? null : activeTurnStatus(state))?.username as string
    const starter = tokens[starterName] as string

    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CIV`,
      headers: bearer(starter),
      payload: {},
    })
    expect(drawn.status).toBe(200)
    state = await repo.findGame(gameId)
    const civ = state?.players
      .find((player) => player.username === starterName)
      ?.items.find((item) => item.sheetName === 'CIV')
    const revealed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/items/reveal`,
      headers: bearer(starter),
      payload: { sheetName: 'CIV', itemNumber: civ?.itemNumber },
    })
    expect(revealed.status).toBe(200)

    const privateLog = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/log/private`,
      headers: bearer(starter),
    })
    const entries = await privateLog.json() as { id: string; logType: string; canUndo: boolean }[]
    const reveal = entries.find((entry) => entry.logType === 'REVEAL')
    expect(reveal?.canUndo).toBe(true)

    const asked = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/undo/${reveal?.id}`,
      headers: bearer(starter),
      payload: {},
    })
    expect(asked.status).toBe(200)
    for (const username of ['cash1981', 'Karandras1', 'Itchi', 'Chul']) {
      if (username === starterName) continue
      const voted = await inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/undo/${reveal?.id}/vote`,
        headers: bearer(tokens[username] as string),
        payload: { vote: true },
      })
      expect(voted.status).toBe(200)
    }

    state = await repo.findGame(gameId)
    const hand = state?.players.find((player) => player.username === starterName)
    expect(hand?.civilization).toBeNull()
    expect(hand?.techsChosen).toEqual([])
    expect(hand?.items.filter((item) => item.kind === 'infantry')).toEqual([])
    expect(hand?.items.some((item) => item.kind === 'civ' && item.hidden)).toBe(true)
    // The civilization tile is gone; the start marker placed when the game began stays
    expect(state?.board.pieces.map((piece) => piece.assetId)).toEqual(['markers/startplayer'])
  })
})

/** A whole round through the API, as a smoke test for the entire stack. */
describe('a whole round', () => {
  it('four players play through setup, draws, turns and an undo', async () => {
    const tokens: Record<string, string> = {}
    for (const username of ['cash1981', 'Karandras1', 'Itchi', 'Chul']) {
      tokens[username] = await register(username)
    }
    const creatorToken = tokens['cash1981'] as string

    const gameId = await createGame(creatorToken, 'Full runde', 4)
    for (const username of ['Karandras1', 'Itchi', 'Chul']) {
      const join = await inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/join`,
        headers: bearer(tokens[username] as string),
        payload: {},
      })
      expect(join.status).toBe(200)
    }

    // The turn holder is seat 1, whoever that is, so find out
    await returnDealtCivs(repo, gameId)
    let state = await repo.findGame(gameId)
    const starterName = (state === undefined ? null : activeTurnStatus(state))?.username as string
    const starter = tokens[starterName] as string

    // Draw a civ card and reveal it
    const drawn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/CIV`,
      headers: bearer(starter),
      payload: {},
    })
    expect(drawn.status).toBe(200)

    // The civilization is the Germans whatever the shuffle gave: some civilizations have more to do in setup
    // (the Americans a great person, Egypt its wonder, Russia and Spain a white figure), which is not what this round is about
    state = await repo.findGame(gameId)
    const drawnCiv = state?.players.find((player) => player.username === starterName)?.items.find((item) => item.sheetName === 'CIV')
    const germans = state?.items.find((item) => item.kind === 'civ' && item.name === 'Germans')
    if (state === undefined || drawnCiv === undefined) throw new Error('no civilization to swap')
    // The shuffle may already have dealt the Germans: then there is nothing to swap
    if (germans !== undefined) await repo.saveGame({
      ...state,
      items: [...state.items.filter((item) => item.id !== germans.id), { ...drawnCiv, ownerId: null }],
      players: state.players.map((player) =>
        player.username === starterName
          ? { ...player, items: player.items.map((item) => (item.id === drawnCiv.id ? { ...germans, ownerId: player.playerId } : item)) }
          : player,
      ),
    })
    state = await repo.findGame(gameId)
    const civ = state?.players
      .find((player) => player.username === starterName)
      ?.items.find((item) => item.sheetName === 'CIV')
    expect(civ).toBeDefined()

    const revealed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/items/reveal`,
      headers: bearer(starter),
      payload: { sheetName: 'CIV', itemNumber: civ?.itemNumber },
    })
    expect(revealed.status).toBe(200)

    // The civilization gives starting units and a starting technology
    state = await repo.findGame(gameId)
    const hand = state?.players.find((player) => player.username === starterName)
    expect(hand?.civilization).not.toBeNull()
    expect(hand?.techsChosen.length).toBeGreaterThan(0)
    expect(hand?.items.filter((item) => item.kind === 'infantry').length).toBeGreaterThan(0)

    // Choose a technology
    const available = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/techs/available`,
      headers: bearer(starter),
    })
    const firstTech = (await available.json() as { name: string }[])[0]?.name as string
    const chosen = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/techs/choose`,
      headers: bearer(starter),
      payload: { name: firstTech },
    })
    expect(chosen.status).toBe(200)

    // Post a turn order: it is public at once, in the timeline
    const turn = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/order`,
      headers: bearer(starter),
      payload: { turnNumber: 1, phase: 'SOT', markdown: 'Build city at L4' },
    })
    expect(turn.status).toBe(200)

    const timelineAfterOrder = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(tokens['Chul'] as string),
    })
    expect(timelineAfterOrder.status).toBe(200)
    const orderRow = (
      await timelineAfterOrder.json() as {
        messages: { kind: string; message: string; turnNumber: number | null; phase: string | null; createdAt: string }[]
      }
    ).messages.find((row) => row.kind === 'order')
    expect(orderRow).toMatchObject({ message: 'Build city at L4', turnNumber: 1, phase: 'SOT' })
    // The row carries the moment it was posted, an ISO timestamp.
    expect(Number.isNaN(Date.parse(orderRow?.createdAt ?? ''))).toBe(false)

    // Chat
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(starter),
      payload: { message: 'good luck' },
    })
    const chat = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(tokens['Itchi'] as string),
    })
    expect((await chat.json() as { messages: { message: string }[] }).messages.map((row) => row.message)).toContain('good luck')

    // Undo of the tech choice: start it and let everyone vote yes
    state = await repo.findGame(gameId)
    const techLog = state?.log.find((entry) => entry.logType === 'TECH')
    expect(techLog).toBeDefined()

    const initiated = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/undo/${techLog?.id}`,
      headers: bearer(starter),
      payload: {},
    })
    expect(initiated.status).toBe(200)

    for (const username of ['cash1981', 'Karandras1', 'Itchi', 'Chul']) {
      if (username === starterName) continue
      const voted = await inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/undo/${techLog?.id}/vote`,
        headers: bearer(tokens[username] as string),
        payload: { vote: true },
      })
      expect(voted.status).toBe(200)
    }

    state = await repo.findGame(gameId)
    const afterUndo = state?.players.find((player) => player.username === starterName)
    // Only the starting technology from the civilization is left
    expect(afterUndo?.techsChosen.map((tech) => tech.name)).not.toContain(firstTech)

    // The start of turn cannot be finished before the setup of the civilization is done (issue #374)
    const early = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/done`,
      headers: bearer(starter),
      payload: { phase: 'SOT' },
    })
    expect(early.status).toBe(409)
    expect(JSON.parse(early.body)).toMatchObject({ error: 'SETUP_INCOMPLETE' })

    // Setup: the capital, the army and the scout, a social policy and the starting trade
    interface SetupSteps {
      you: { setup: { steps: { id: string; squares: { column: number; row: number; direction?: string }[]; items: { id: string; squares: { column: number; row: number }[] }[] }[] } }
    }
    const setupView = async (): Promise<SetupSteps> =>
      (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(starter) })).json<SetupSteps>()
    const doSetup = async (payload: Record<string, unknown>) => {
      const response = await inject(app, { method: 'POST', url: `/api/games/${gameId}/setup`, headers: bearer(starter), payload })
      expect(response.status, response.body).toBe(200)
    }
    const stepOf = async (id: string) => (await setupView()).you.setup.steps.find((step) => step.id === id)
    const capitalSquare = (await stepOf('capital'))?.squares[0]
    await doSetup({ step: 'capital', column: capitalSquare?.column, row: capitalSquare?.row, ...(capitalSquare?.direction === undefined ? {} : { direction: capitalSquare.direction }) })
    for (const figure of ['army', 'scout']) {
      const square = (await stepOf('figures'))?.items.find((item) => item.id === figure)?.squares[0]
      await doSetup({ step: 'figure', figure, column: square?.column, row: square?.row })
    }
    await doSetup({ step: 'trade' })
    const policy = state?.socialPolicies[0]?.name
    expect(
      (await inject(app, { method: 'POST', url: `/api/games/${gameId}/socialpolicy/choose`, headers: bearer(starter), payload: { name: policy } })).status,
    ).toBe(200)
    expect(
      (await inject(app, { method: 'POST', url: `/api/games/${gameId}/socialpolicies/reveal`, headers: bearer(starter), payload: { name: policy } })).status,
    ).toBe(200)

    // Finish the start of turn: the turn passes to the next seat
    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/done`,
      headers: bearer(starter),
      payload: { phase: 'SOT' },
    })
    expect(ended.status).toBe(200)
    state = await repo.findGame(gameId)
    expect(activeTurnStatus(state as GameState)?.username).not.toBe(starterName)

    // End the game
    const finished = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/end`,
      headers: bearer(creatorToken),
      payload: { winner: 'Itchi' },
    })
    expect(finished.status).toBe(200)

    state = await repo.findGame(gameId)
    expect(state?.active).toBe(false)
    expect(state?.winner).toBe('Itchi')

    // An ended game is read-only, chat included.
    for (const path of ['turns/done', 'chat']) {
      const locked = await inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/${path}`,
        headers: bearer(starter),
        payload: { message: 'hello', phase: 'SOT' },
      })
      expect(locked.status).toBe(409)
      expect(JSON.parse(locked.body)).toMatchObject({ error: 'GAME_ENDED' })
    }
    expect((await repo.findGame(gameId))?.rev).toBe(state?.rev)

    // The admin role can still act.
    const admin = await register('admin-after-end')
    const adminPlayer = await repo.findPlayerByUsername('admin-after-end')
    await repo.updatePlayer(adminPlayer?.id as string, { role: 'admin' })
    const adminChat = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(admin),
      payload: { message: 'still here' },
    })
    expect(adminChat.status).toBe(201)
  })
})

describe('social policy removal', () => {
  it('removes only the owner\'s chosen policy and logs a hidden removal', async () => {
    const { gameId, starter, waiting } = await startedGame('Remove policy')
    const available = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/socialpolicies`,
      headers: bearer(starter),
    })
    const policy = (await available.json() as { name: string }[])[0]
    if (policy === undefined) throw new Error('no social policy')

    const chosen = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/socialpolicy/choose`,
      headers: bearer(starter),
      payload: { name: policy.name },
    })
    expect(chosen.status).toBe(200)

    const forbidden = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/socialpolicy/remove`,
      headers: bearer(waiting),
      payload: { name: policy.name },
    })
    expect(forbidden.status).toBe(404)

    const removed = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/socialpolicy/remove`,
      headers: bearer(starter),
      payload: { name: policy.name },
    })
    expect(removed.status).toBe(200)

    const view = await removed.json() as { you?: { socialPolicies: { name: string }[] } }
    expect(view.you?.socialPolicies.some((candidate) => candidate.name === policy.name)).toBe(false)

    const state = await repo.findGame(gameId)
    expect(state?.socialPolicies.some((candidate) => candidate.name === policy.name)).toBe(true)
    const log = state?.log.at(-1)
    expect(log?.logType).toBe('REMOVED_SOCIAL_POLICY')
    expect(log?.publicLog).toContain('has removed a hidden social policy')
    expect(log?.publicLog).not.toContain(policy.name)
  })
})

/** The board. New in this port — Java had no board model. */
describe('board', () => {
  it('the catalogue of piece types is available', async () => {
    const token = await register('brettkatalog')
    const response = await inject(app, {
      method: 'GET',
      url: '/api/board/assets',
      headers: bearer(token),
    })

    const assets = await response.json() as { id: string; category: string }[]
    expect(response.status).toBe(200)
    expect(assets.length).toBeGreaterThan(50)
    expect(assets.some((asset) => asset.id === 'figures/redarmy')).toBe(true)
    expect(assets.some((asset) => asset.id === 'resources/wheat')).toBe(true)
  })

  it('a new two-player game has an empty 16 by 8 board', async () => {
    const { gameId, starter } = await startedGame('Brettspill')
    const response = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/board`,
      headers: bearer(starter),
    })

    expect(await response.json()).toEqual({
      columns: 16,
      rows: 8,
      squareSize: 94,
      areaRows: 4,
      slots: [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 8, y: 0 },
        { x: 12, y: 0 },
        { x: 0, y: 4 },
        { x: 4, y: 4 },
        { x: 8, y: 4 },
        { x: 12, y: 4 },
      ],
      slotStep: 4,
      startSlots: [
        { x: 0, y: 0, rotation: 90 },
        { x: 12, y: 4, rotation: 270 },
      ],
      pieces: [],
      history: [],
      redo: [],
    })
  })

  it('places a piece and gives it back in the view of the player', async () => {
    const { gameId, starter } = await startedGame('Brikkespill')
    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces`,
      headers: bearer(starter),
      payload: { assetId: 'figures/redarmy', x: 200, y: 300 },
    })

    expect(response.status).toBe(200)
    const view = await response.json() as { board: { pieces: { label: string; x: number }[] } }
    expect(view.board.pieces).toHaveLength(1)
    expect(view.board.pieces[0]?.label).toBe('Red army')
    expect(view.board.pieces[0]?.x).toBe(200)
  })

  it('refuses a piece type that does not exist', async () => {
    const { gameId, starter } = await startedGame('Ukjentbrikke')
    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces`,
      headers: bearer(starter),
      payload: { assetId: '../../../etc/passwd', x: 0, y: 0 },
    })

    expect(response.status).toBe(400)
    expect((await response.json() as { error: string }).error).toBe('BOARD_ASSET_NOT_FOUND')
  })

  it('both players see the same board', async () => {
    const { gameId, starter, waiting } = await startedGame('Deltbrett')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces`,
      headers: bearer(starter),
      payload: { assetId: 'cities/redcity2', x: 500, y: 500 },
    })

    const theirs = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}/board`,
      headers: bearer(waiting),
    })
    expect((await theirs.json() as { pieces: unknown[] }).pieces).toHaveLength(1)
  })

  it('the other player can move a piece, and it ends up on top', async () => {
    const { gameId, starter, waiting } = await startedGame('Flyttbrett')
    for (const assetId of ['figures/redarmy', 'figures/bluearmy']) {
      await inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/board/pieces`,
        headers: bearer(starter),
        payload: { assetId, x: 100, y: 100 },
      })
    }

    const board = await repo.findGame(gameId)
    const bottom = board?.board.pieces[0]
    if (bottom === undefined) throw new Error('no piece')

    const moved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/board/pieces/${bottom.id}/move`,
      headers: bearer(waiting),
      payload: { x: 700, y: 800 },
    })

    expect(moved.status).toBe(200)
    const view = await moved.json() as { board: { pieces: { id: string; x: number }[] } }
    expect(view.board.pieces.at(-1)?.id).toBe(bottom.id)
    expect(view.board.pieces.at(-1)?.x).toBe(700)
  })

})

describe('player stats (#43)', () => {
  interface StatView {
    you: { playerId: string; stats: { culture: number; trade: number } }
    opponents: { playerId: string; stats: { culture: number } }[]
  }

  /** The coin counters ride on the same public stats object. */
  interface CoinView {
    you: { playerId: string; stats: { coinSources: CoinSources } }
    opponents: { playerId: string; stats: { coinSources: CoinSources } }[]
  }

  async function ids(gameId: string, token: string): Promise<{ me: string; other: string }> {
    const response = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(token) })
    const view = await response.json() as StatView
    const other = view.opponents[0]
    if (other === undefined) throw new Error('expected an opponent in the game')
    return { me: view.you.playerId, other: other.playerId }
  }

  it('lets a member set another player and their own stat', async () => {
    const { gameId, starter } = await startedGame('Stats')
    const { me, other } = await ids(gameId, starter)

    const setOther = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'culture', value: 5 },
    })
    expect(setOther.status).toBe(200)
    const afterOther = await setOther.json() as StatView
    expect(afterOther.opponents.find((o) => o.playerId === other)?.stats.culture).toBe(5)

    const setMine = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${me}/stat`,
      headers: bearer(starter),
      payload: { stat: 'trade', value: 3 },
    })
    expect(setMine.status).toBe(200)
    expect((await setMine.json() as StatView).you.stats.trade).toBe(3)
  })

  it('refuses a non-member', async () => {
    const { gameId, starter } = await startedGame('StatsGuard')
    const { other } = await ids(gameId, starter)
    const outsider = await register('stats-outsider')

    const denied = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(outsider),
      payload: { stat: 'culture', value: 1 },
    })
    expect(denied.status).toBe(403)
    expect((await denied.json() as { error: string }).error).toBe('NO_ACCESS')
  })

  it('rejects an unknown stat', async () => {
    const { gameId, starter } = await startedGame('StatsUnknown')
    const { other } = await ids(gameId, starter)

    const rejected = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'gold', value: 1 },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('UNKNOWN_STAT')
  })

  it('rejects a negative value', async () => {
    const { gameId, starter } = await startedGame('StatsNegative')
    const { other } = await ids(gameId, starter)

    const rejected = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'culture', value: -3 },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('INVALID_STAT_VALUE')
  })

  it('stores a Movement expression as text (issue #102)', async () => {
    const { gameId, starter } = await startedGame('StatsMovement')
    const { other } = await ids(gameId, starter)

    const saved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'mvmt', value: '3+1' },
    })
    expect(saved.status).toBe(200)
    const view = await saved.json() as {
      opponents: { playerId: string; stats: { mvmt: string } }[]
    }
    expect(view.opponents.find((o) => o.playerId === other)?.stats.mvmt).toBe('3+1')
  })

  it('still accepts a numeric string for a plain stat', async () => {
    const { gameId, starter } = await startedGame('StatsNumericString')
    const { other } = await ids(gameId, starter)

    const saved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'culture', value: '5' },
    })
    expect(saved.status).toBe(200)
    const view = await saved.json() as StatView
    expect(view.opponents.find((o) => o.playerId === other)?.stats.culture).toBe(5)
  })

  it('stores Aircraft unlocked as a boolean and rejects anything else', async () => {
    const { gameId, starter } = await startedGame('StatsAircraft')
    const { other } = await ids(gameId, starter)
    const post = (value: unknown) => inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'aircraft', value },
    })

    const saved = await post(true)
    expect(saved.status).toBe(200)
    const view = await saved.json() as {
      opponents: { playerId: string; stats: { aircraft: boolean } }[]
    }
    expect(view.opponents.find((o) => o.playerId === other)?.stats.aircraft).toBe(true)

    const cleared = await post(false)
    expect(cleared.status).toBe(200)
    expect((await cleared.json() as typeof view).opponents.find((o) => o.playerId === other)?.stats.aircraft).toBe(false)

    const boolForNumber = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'culture', value: true },
    })
    expect(boolForNumber.status).toBe(400)

    for (const bad of [1, 'true']) {
      const rejected = await post(bad)
      expect(rejected.status).toBe(400)
      expect((await rejected.json() as { error: string }).error).toBe('BAD_REQUEST')
    }
  })

  it('rejects an invalid Movement value', async () => {
    const { gameId, starter } = await startedGame('StatsMovementBad')
    const { other } = await ids(gameId, starter)

    const rejected = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/stat`,
      headers: bearer(starter),
      payload: { stat: 'mvmt', value: '3+' },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('INVALID_STAT_VALUE')
  })

  it('stores Combat hand size as free text and refuses Culture hand size', async () => {
    const { gameId, starter } = await startedGame('StatsHandSizes')
    const { other } = await ids(gameId, starter)
    const url = `/api/games/${gameId}/players/${other}/stat`

    const saved = await inject(app, {
      method: 'POST', url, headers: bearer(starter), payload: { stat: 'combatHandSize', value: '+2' },
    })
    expect(saved.status).toBe(200)
    const view = await saved.json() as {
      opponents: { playerId: string; stats: { combatHandSize: string; cultureHandSize: number } }[]
    }
    const stats = view.opponents.find((o) => o.playerId === other)?.stats
    expect(stats?.combatHandSize).toBe('+2')
    expect(stats?.cultureHandSize).toBe(2)

    // The route returns the derived number, not the stored default: one EftA
    // investment makes it 3.
    const efta = await inject(app, {
      method: 'POST', url, headers: bearer(starter), payload: { stat: 'efta', value: 1 },
    })
    const withEfta = await efta.json() as typeof view
    expect(withEfta.opponents.find((o) => o.playerId === other)?.stats.cultureHandSize).toBe(3)

    const tooLong = await inject(app, {
      method: 'POST', url, headers: bearer(starter), payload: { stat: 'combatHandSize', value: 'x'.repeat(21) },
    })
    expect(tooLong.status).toBe(400)

    const derived = await inject(app, {
      method: 'POST', url, headers: bearer(starter), payload: { stat: 'cultureHandSize', value: 7 },
    })
    expect(derived.status).toBe(400)
    expect((await derived.json() as { error: string }).error).toBe('STAT_NOT_EDITABLE')
  })

  it('lets a member set another player’s coin counter (coin-tab)', async () => {
    const { gameId, starter } = await startedGame('Coins')
    const { other } = await ids(gameId, starter)

    const saved = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/coin`,
      headers: bearer(starter),
      payload: { source: 'codeOfLaws', value: 4 },
    })
    expect(saved.status).toBe(200)
    const view = await saved.json() as CoinView
    expect(view.opponents.find((o) => o.playerId === other)?.stats.coinSources.codeOfLaws).toBe(4)
  })

  it('refuses a coin count above the source’s printed limit', async () => {
    const { gameId, starter } = await startedGame('CoinsLimit')
    const { other } = await ids(gameId, starter)

    const rejected = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/coin`,
      headers: bearer(starter),
      payload: { source: 'codeOfLaws', value: 5 },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('INVALID_COIN_VALUE')
  })

  it('refuses a coin source outside the reference sheet', async () => {
    const { gameId, starter } = await startedGame('CoinsUnknown')
    const { other } = await ids(gameId, starter)

    const rejected = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/coin`,
      headers: bearer(starter),
      payload: { source: 'gold', value: 1 },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('UNKNOWN_COIN_SOURCE')
  })

  it('refuses to set the Great People row, which is derived from the board', async () => {
    const { gameId, starter } = await startedGame('CoinsDerived')
    const { other } = await ids(gameId, starter)

    const rejected = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/coin`,
      headers: bearer(starter),
      payload: { source: 'greatPeople', value: 1 },
    })
    expect(rejected.status).toBe(400)
    expect((await rejected.json() as { error: string }).error).toBe('COIN_SOURCE_NOT_EDITABLE')
  })

  it('spends the required resource and grants a Democracy coin once per City Management turn', async () => {
    const { gameId, starter } = await startedGame('Democracy coin purchase')
    const current = await inject(app, { method: 'GET', url: `/api/games/${gameId}`, headers: bearer(starter) })
    const playerId = (await current.json() as { you: { playerId: string } }).you.playerId

    for (const [url, payload] of [
      [`/api/games/${gameId}/techs/choose`, { name: 'Democracy' }],
      [`/api/games/${gameId}/techs/reveal`, { name: 'Democracy' }],
      [`/api/games/${gameId}/players/${playerId}/stat`, { stat: 'trade', value: 6 }],
      [`/api/games/${gameId}/turns/done`, { phase: 'TRADE' }],
    ] as const) {
      const response = await inject(app, { method: 'POST', url, headers: bearer(starter), payload })
      expect(response.status).toBe(200)
    }

    const purchased = await inject(app, {
      method: 'POST', url: `/api/games/${gameId}/coin-purchase`,
      headers: bearer(starter), payload: { source: 'democracy' },
    })
    expect(purchased.status).toBe(200)
    const view = await purchased.json() as { you: { stats: { trade: number; coinSources: CoinSources } } }
    expect(view.you.stats.trade).toBe(0)
    expect(view.you.stats.coinSources.democracy).toBe(1)

    const repeated = await inject(app, {
      method: 'POST', url: `/api/games/${gameId}/coin-purchase`,
      headers: bearer(starter), payload: { source: 'democracy' },
    })
    expect(repeated.status).toBe(409)
    expect((await repeated.json() as { error: string }).error).toBe('COIN_PURCHASE_REJECTED')
  })

  it('refuses a non-member on the coin route too', async () => {
    const { gameId, starter } = await startedGame('CoinsGuard')
    const { other } = await ids(gameId, starter)
    const outsider = await register('coins-outsider')

    const denied = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/coin`,
      headers: bearer(outsider),
      payload: { source: 'sheet', value: 1 },
    })
    expect(denied.status).toBe(403)
    expect((await denied.json() as { error: string }).error).toBe('NO_ACCESS')
  })
})

describe('player governments (#43)', () => {
  interface GovernmentView {
    you: { playerId: string; government: string }
    opponents: { playerId: string; government: string }[]
    log: { publicLog: string }[]
  }

  async function ids(gameId: string, token: string): Promise<{ me: string; other: string }> {
    const response = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}`,
      headers: bearer(token),
    })
    const view = await response.json() as GovernmentView
    const other = view.opponents[0]
    if (other === undefined) throw new Error('expected an opponent in the game')
    return { me: view.you.playerId, other: other.playerId }
  }

  it('lets a member set another player government and returns the public update', async () => {
    const { gameId, starter } = await startedGame('Governments')
    const { other } = await ids(gameId, starter)

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/government`,
      headers: bearer(starter),
      payload: { government: 'Monarchy' },
    })

    expect(response.status).toBe(200)
    const view = await response.json() as GovernmentView
    expect(view.opponents.find((player) => player.playerId === other)?.government).toBe('Monarchy')
    expect(view.log.at(-1)?.publicLog).toContain('government to Monarchy')
  })

  it('refuses a non-member', async () => {
    const { gameId, starter } = await startedGame('GovernmentGuard')
    const { other } = await ids(gameId, starter)
    const outsider = await register('government-outsider')

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/government`,
      headers: bearer(outsider),
      payload: { government: 'Republic' },
    })

    expect(response.status).toBe(403)
    expect((await response.json() as { error: string }).error).toBe('NO_ACCESS')
  })

  it('rejects a value outside the replacement government cards', async () => {
    const { gameId, starter } = await startedGame('GovernmentUnknown')
    const { other } = await ids(gameId, starter)

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/players/${other}/government`,
      headers: bearer(starter),
      payload: { government: 'Empire' },
    })

    expect(response.status).toBe(400)
    expect((await response.json() as { error: string }).error).toBe('UNKNOWN_GOVERNMENT')
  })
})

describe('HTTP error mapping', () => {
  it('answers 304 with an empty body when an item is already revealed', async () => {
    const { gameId, starter } = await startedGame('AlleredeAvslort')
    await queueToken(gameId, 'hut', 'Wheat')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/draw/HUTS`,
      headers: bearer(starter),
      payload: {},
    })
    const state = await repo.findGame(gameId)
    const hut = state?.players
      .flatMap((player) => player.items)
      .find((item) => item.sheetName === 'HUTS' && item.hidden)
    if (hut === undefined) throw new Error('no hidden hut to reveal')

    const first = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/items/reveal`,
      headers: bearer(starter),
      payload: { sheetName: 'HUTS', itemNumber: hut.itemNumber },
    })
    expect(first.status).toBe(200)

    // Revealing it again: the engine returns ITEM_ALREADY_REVEALED → 304, which
    // must carry no body (a 304 with a body throws when the Response is built).
    const second = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/items/reveal`,
      headers: bearer(starter),
      payload: { sheetName: 'HUTS', itemNumber: hut.itemNumber },
    })
    expect(second.status).toBe(304)
    expect(second.body).toBe('')
  })

  it('rejects a malformed JSON body with 400 before the handler runs', async () => {
    const { gameId, starter } = await startedGame('UgyldigJson')
    const res = await app.request(`/api/games/${gameId}/draw/HUTS`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${starter}` },
      body: '{ not valid json',
    })
    expect(res.status).toBe(400)
    expect((await res.json() as { error: string }).error).toBe('INVALID_JSON')
  })

  it('answers an unknown route with a JSON error body', async () => {
    const res = await inject(app, { method: 'GET', url: '/api/does-not-exist' })
    expect(res.status).toBe(404)
    expect((await res.json() as { error: string }).error).toBe('NOT_FOUND')
  })
})
