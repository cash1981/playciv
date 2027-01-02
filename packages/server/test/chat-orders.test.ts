/**
 * Chat orders (issue #215), slice 1: the order / done / undone routes, the paged
 * timeline and the chat row kinds. New in the port, so there is no Java
 * counterpart. Since the single chat it is the only mode.
 */

import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GameState, PlayerView } from '@civ/engine'
import { createPlayerTurn, migrateGameState } from '@civ/engine'
import { beforeEach, describe, expect, it } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import { timelinePage } from '../src/routes/games.js'
import { D1Repository } from '../src/store/d1.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import type { ChatMessage } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'
import { savedOrder } from './saved-orders.js'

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
    payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { token: string }).token
}

async function registerAdmin(username: string): Promise<string> {
  const token = await register(username)
  const account = await repo.findPlayerByUsername(username)
  if (account === undefined) throw new Error(`${username} was just registered`)
  await repo.updatePlayer(account.id, { role: 'admin' })
  return token
}

interface Started {
  readonly gameId: string
  /** Seat 1, the turn holder at the start. */
  readonly seat1: string
  readonly seat2: string
  readonly name1: string
  readonly name2: string
}

async function startedGame(name: string): Promise<Started> {
  const seat1 = await register(`${name}-a`)
  const created = await inject(app, {
    method: 'POST',
    url: '/api/games',
    headers: bearer(seat1),
    payload: { name, numOfPlayers: 2 },
  })
  const gameId = (await created.json() as { id: string }).id
  const seat2 = await register(`${name}-b`)
  const join = await inject(app, { method: 'POST', url: `/api/games/${gameId}/join`, headers: bearer(seat2), payload: {} })
  expect(join.status).toBe(200)
  // The seats are shuffled when the last player joins, so look up who got seat 1
  const state = await repo.findGame(gameId)
  const first = state?.players.find((player) => player.playernumber === 1)?.username
  const swap = first !== `${name}-a`
  return {
    gameId,
    seat1: swap ? seat2 : seat1,
    seat2: swap ? seat1 : seat2,
    name1: swap ? `${name}-b` : `${name}-a`,
    name2: swap ? `${name}-a` : `${name}-b`,
  }
}

async function loadGame(gameId: string) {
  const game = await repo.findGame(gameId)
  if (game === undefined) throw new Error(`no game ${gameId}`)
  return game
}

const post = (token: string, url: string, payload: unknown = {}) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

const get = (token: string, url: string) => inject(app, { method: 'GET', url, headers: bearer(token) })

interface Timeline {
  readonly messages: readonly ChatMessage[]
  readonly hasMore: boolean
}

/** One page of the timeline; `before` is the id of the oldest row held. */
const timeline = async (token: string, gameId: string, before?: string): Promise<Timeline> =>
  (await get(token, `/api/games/${gameId}/chat${before === undefined ? '' : `?before=${before}`}`)).json<Timeline>()

const row = (id: string, gameId: string, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  gameId,
  username: 'someone',
  message: id,
  createdAt: '2026-01-01T00:00:00.000Z',
  kind: 'chat',
  turnNumber: null,
  phase: null,
  ...over,
})

describe('posting an order', () => {
  it('writes the engine state and an order row together', async () => {
    const game = await startedGame('order')

    const response = await post(game.seat2, `/api/games/${game.gameId}/turns/order`, { phase: 'movement', markdown: 'A6 to A5' })
    expect(response.status).toBe(200)

    const state = await loadGame(game.gameId)
    const turn = state.players.find((player) => player.username === game.name2)?.playerTurns[0]
    expect(turn?.turnNumber).toBe(1)
    expect(turn?.orders.MOVEMENT).toBe('A6 to A5')
    expect(turn?.revealed.MOVEMENT).toBe(true)
    expect(turn?.done.MOVEMENT).toBe(false)

    const rows = await repo.chatFor(game.gameId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'order', message: 'A6 to A5', turnNumber: 1, phase: 'MOVEMENT', username: game.name2 })
  })

  it('two orders for the same phase: both in history, the newest is the order, both in the timeline', async () => {
    const game = await startedGame('two-orders')
    for (const markdown of ['first plan', 'second plan']) {
      const response = await post(game.seat1, `/api/games/${game.gameId}/turns/order`, { phase: 'SOT', markdown, turnNumber: 1 })
      expect(response.status).toBe(200)
    }

    const turn = (await repo.findGame(game.gameId))?.players[0]?.playerTurns[0]
    expect(turn?.orders.SOT).toBe('second plan')
    expect(turn?.history.SOT.map((version) => version.markdown)).toEqual(['first plan', 'second plan'])

    const page = await timeline(game.seat2, game.gameId)
    expect(page.messages.map((message) => message.message)).toEqual(['first plan', 'second plan'])
  })

  it('defaults to the current turn and validates its input', async () => {
    const game = await startedGame('order-input')
    const url = `/api/games/${game.gameId}/turns/order`
    expect((await post(game.seat1, url, { phase: 'nonsense', markdown: 'x' })).status).toBe(400)
    expect((await post(game.seat1, url, { phase: 'SOT' })).status).toBe(400)
    expect((await post(game.seat1, url, { phase: 'SOT', markdown: '   ' })).status).toBe(400)
    expect((await post(game.seat1, url, { phase: 'SOT', markdown: 'x', turnNumber: 0 })).status).toBe(400)
    expect((await post(game.seat1, url, { phase: 'SOT', markdown: 'x', turnNumber: 1.5 })).status).toBe(400)
    expect(await repo.chatFor(game.gameId)).toEqual([])

    // Both players finish turn 1, so the default is turn 2
    for (const token of [game.seat1, game.seat2]) {
      await post(token, `/api/games/${game.gameId}/turns/done`, { phase: 'RESEARCH' })
    }
    expect((await post(game.seat1, url, { phase: 'SOT', markdown: 'next' })).status).toBe(200)
    expect((await repo.chatFor(game.gameId)).at(-1)).toMatchObject({ kind: 'order', turnNumber: 2 })
  })

  it('a stranger is refused and leaves no row behind', async () => {
    const game = await startedGame('order-stranger')
    const stranger = await register('order-stranger-x')
    const response = await post(stranger, `/api/games/${game.gameId}/turns/order`, { phase: 'SOT', markdown: 'hi' })
    expect(response.status).toBe(403)
    expect(await repo.chatFor(game.gameId)).toEqual([])
  })
})

describe('marking phases done and not done', () => {
  it('marks several phases at once, writes one system row, and the view follows', async () => {
    const game = await startedGame('done')

    const response = await post(game.seat1, `/api/games/${game.gameId}/turns/done`, { phase: 'CM' })
    expect(response.status).toBe(200)
    const view = await response.json<PlayerView>()
    expect(view.you?.playerTurns[0]?.done).toEqual({ SOT: true, TRADE: true, CM: true, MOVEMENT: false, RESEARCH: false })
    // Seat 2 has not done Start of turn, so that is the earliest open phase and seat 2 holds the turn
    expect(view.activeTurn).toMatchObject({ username: game.name2, phase: 'SOT', turnNumber: 1 })
    expect(view.activeTurn?.waitingFor).toEqual([
      { username: game.name1, phase: 'MOVEMENT' },
      { username: game.name2, phase: 'SOT' },
    ])

    const rows = await repo.chatFor(game.gameId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'system',
      turnNumber: 1,
      phase: 'CM',
      message: `Turn 1 - ${game.name1} marked all phases up to city management done (${view.you?.playerTurns[0]?.tradeCollected} trade)`,
    })
  })

  it('marking again changes nothing and writes no second row', async () => {
    const game = await startedGame('done-twice')
    const url = `/api/games/${game.gameId}/turns/done`
    await post(game.seat1, url, { phase: 'TRADE' })
    const revBefore = (await repo.findGame(game.gameId))?.rev
    expect((await post(game.seat1, url, { phase: 'SOT' })).status).toBe(200)
    expect(await repo.chatFor(game.gameId)).toHaveLength(1)
    // The write still counts as a revision (applyToGame always bumps it)
    expect((await repo.findGame(game.gameId))?.rev).toBe((revBefore ?? 0) + 1)
  })

  it('unmarks one phase without touching later ones, and writes a system row', async () => {
    const game = await startedGame('undone')
    await post(game.seat2, `/api/games/${game.gameId}/turns/done`, { phase: 'MOVEMENT', turnNumber: 1 })

    const response = await post(game.seat2, `/api/games/${game.gameId}/turns/undone`, { phase: 'trade', turnNumber: 1 })
    expect(response.status).toBe(200)
    const view = await response.json<PlayerView>()
    expect(view.you?.playerTurns[0]?.done).toEqual({ SOT: true, TRADE: false, CM: true, MOVEMENT: true, RESEARCH: false })

    const last = (await repo.chatFor(game.gameId)).at(-1)
    expect(last).toMatchObject({ kind: 'system', phase: 'TRADE', message: `Turn 1 - ${game.name2} marked trade phase not done` })
  })

  it('unmarking in a turn the player has nothing in is a 404', async () => {
    const game = await startedGame('undone-404')
    const response = await post(game.seat1, `/api/games/${game.gameId}/turns/undone`, { phase: 'SOT', turnNumber: 3 })
    expect(response.status).toBe(404)
    expect(await repo.chatFor(game.gameId)).toEqual([])
  })

  it('does not need to be the players turn', async () => {
    const game = await startedGame('done-any-time')
    // Seat 2 has neither the baton nor the turn, and can still mark
    const response = await post(game.seat2, `/api/games/${game.gameId}/turns/done`, { phase: 'SOT' })
    expect(response.status).toBe(200)
  })
})

describe('a game that has not started', () => {
  /** A table of four with one player in it. */
  async function lobby(name: string): Promise<{ gameId: string; creator: string }> {
    const creator = await register(`${name}-a`)
    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(creator),
      payload: { name, numOfPlayers: 4 },
    })
    expect(created.status).toBe(201)
    return { gameId: (await created.json() as { id: string }).id, creator }
  }

  const join = async (token: string, gameId: string) =>
    post(token, `/api/games/${gameId}/join`)

  it('takes no order and no done marker, and writes no board marker, turn row or chat row', async () => {
    const table = await lobby('lobby')
    const before = await loadGame(table.gameId)
    expect(before.players).toHaveLength(1)
    const rows = (await repo.chatFor(table.gameId)).length

    const attempts = [
      post(table.creator, `/api/games/${table.gameId}/turns/order`, { phase: 'SOT', markdown: 'too early' }),
      post(table.creator, `/api/games/${table.gameId}/turns/done`, { phase: 'SOT' }),
      post(table.creator, `/api/games/${table.gameId}/turns/undone`, { phase: 'SOT', turnNumber: 1 }),
    ]
    for (const response of await Promise.all(attempts)) {
      expect(response.status).toBe(409)
      expect(response.body).toContain('GAME_NOT_STARTED')
    }

    const after = await loadGame(table.gameId)
    expect(after).toEqual(before)
    expect(after.board).toEqual(before.board)
    expect(after.players[0]?.playerTurns).toEqual([])
    expect(after.publicTurns).toEqual({})
    expect((await repo.chatFor(table.gameId)).length).toBe(rows)
    expect(JSON.stringify(await timeline(table.creator, table.gameId))).not.toContain('too early')
  })

  it('has no active turn in the game view, whoever asks', async () => {
    const table = await lobby('lobby-view')
    const second = await register('lobby-view-b')
    expect((await join(second, table.gameId)).status).toBe(200)

    for (const token of [table.creator, second]) {
      const view = await (await get(token, `/api/games/${table.gameId}`)).json<PlayerView>()
      expect(view.activeTurn).toBeNull()
    }
    expect((await inject(app, { url: `/api/games/${table.gameId}` })).body).toContain('"activeTurn":null')
  })

  it('starts the first turn as usual when the table fills', async () => {
    const table = await lobby('lobby-fills')
    for (const suffix of ['b', 'c', 'd']) {
      expect((await join(await register(`lobby-fills-${suffix}`), table.gameId)).status).toBe(200)
    }
    const view = await (await get(table.creator, `/api/games/${table.gameId}`)).json<PlayerView>()
    expect(view.activeTurn).toMatchObject({ turnNumber: 1, phase: 'SOT' })
    expect((await loadGame(table.gameId)).players.some((player) => player.yourTurn)).toBe(true)

    const posted = await post(table.creator, `/api/games/${table.gameId}/turns/order`, { phase: 'SOT', markdown: 'first order' })

    expect(posted.status).toBe(200)
    expect((await repo.chatFor(table.gameId)).filter((entry) => entry.kind === 'order').map((entry) => entry.message)).toEqual(['first order'])
  })
})

describe('a game adopted from the old view', () => {
  it('has no route left for the old Turn orders panel', async () => {
    const game = await startedGame('no-classic-routes')
    for (const [method, route] of [
      ['POST', 'turns/update'],
      ['POST', 'turns/reveal'],
      ['POST', 'turns/lock'],
      ['GET', 'turns/public'],
      ['GET', 'turns/mine'],
      ['POST', 'endturn'],
      ['POST', 'taketurn'],
    ] as const) {
      const response = await inject(app, {
        method,
        url: `/api/games/${game.gameId}/${route}`,
        headers: bearer(game.seat1),
        ...(method === 'POST' ? { payload: { turnNumber: 1, phase: 'SOT', order: 'x' } } : {}),
      })
      expect(response.status, `${method} ${route}`).toBe(404)
    }
    // Nothing was written by any of them
    expect((await loadGame(game.gameId)).players.flatMap((player) => player.playerTurns)).toEqual([])
  })

  it('a game adopted from the old view uses its baseline as the default turn', async () => {
    const game = await startedGame('baseline')
    // Turn 4 was played with the old view by both, and the game is saved as it was then
    const base = await loadGame(game.gameId)
    let played = base
    for (const player of base.players) {
      played = {
        ...played,
        players: played.players.map((entry) =>
          entry.playerId === player.playerId
            ? {
                ...entry,
                playerTurns: [
                  {
                    ...createPlayerTurn(entry.username, 4),
                    revealed: { SOT: true, TRADE: true, CM: true, MOVEMENT: true, RESEARCH: true },
                    done: { SOT: true, TRADE: true, CM: true, MOVEMENT: true, RESEARCH: true },
                  },
                ],
              }
            : entry,
        ),
      }
    }
    // The stores migrate a game when they read it from disk; do the same here
    await repo.saveGame(migrateGameState({ ...played, chatOrders: false } as unknown as GameState))
    expect((await loadGame(game.gameId)).chatOrdersStartTurn).toBe(5)

    const response = await post(game.seat1, `/api/games/${game.gameId}/turns/order`, { phase: 'SOT', markdown: 'turn five' })
    expect(response.status).toBe(200)
    expect((await repo.chatFor(game.gameId)).at(-1)).toMatchObject({ kind: 'order', turnNumber: 5 })
  })
})

describe('an ended game', () => {
  it('refuses orders and done markers for players', async () => {
    const game = await startedGame('ended')
    await post(game.seat1, `/api/games/${game.gameId}/turns/done`, { phase: 'SOT' })
    // Seats are shuffled, so seat 1 is not necessarily the creator; an admin can always end a game
    const admin = await registerAdmin('ended-admin')
    const ended = await post(admin, `/api/games/${game.gameId}/end`, { winner: game.name2 })
    expect(ended.status).toBe(200)
    const revision = (await repo.findGame(game.gameId))?.rev
    const rowsBefore = (await repo.chatFor(game.gameId)).length

    for (const [path, payload] of [
      ['turns/order', { phase: 'SOT', markdown: 'too late' }],
      ['turns/done', { phase: 'TRADE' }],
      ['turns/undone', { phase: 'SOT' }],
    ] as const) {
      const response = await post(game.seat2, `/api/games/${game.gameId}/${path}`, payload)
      expect(response.status).toBe(409)
      expect(JSON.parse(response.body)).toMatchObject({ error: 'GAME_ENDED' })
    }
    expect((await repo.findGame(game.gameId))?.rev).toBe(revision)
    expect(await repo.chatFor(game.gameId)).toHaveLength(rowsBefore)
  })
})

describe('GET /chat', () => {
  it('answers a page with all three kinds of row', async () => {
    const game = await startedGame('opt-in')
    await post(game.seat1, `/api/games/${game.gameId}/chat`, { message: 'talk' })
    await post(game.seat1, `/api/games/${game.gameId}/turns/order`, { phase: 'SOT', markdown: 'an order' })
    await post(game.seat1, `/api/games/${game.gameId}/turns/done`, { phase: 'SOT' })

    const page = await (await get(game.seat2, `/api/games/${game.gameId}/chat`)).json<Timeline>()
    expect(Array.isArray(page)).toBe(false)
    expect(page.messages.map((message) => message.kind)).toEqual(['chat', 'order', 'system'])
  })

  it('answers an unknown game with 404', async () => {
    const reader = await register('chat-404')
    expect((await get(reader, '/api/games/missing/chat')).status).toBe(404)
  })

  it('answers a page with hasMore, and a chat row is kind chat with no tags', async () => {
    const game = await startedGame('page-shape')
    const posted = await post(game.seat1, `/api/games/${game.gameId}/chat`, { message: 'hi' })
    expect(await posted.json()).toMatchObject({ kind: 'chat', turnNumber: null, phase: null })

    const page = await timeline(game.seat2, game.gameId)
    expect(page.hasMore).toBe(false)
    expect(page.messages).toHaveLength(1)
    expect(page.messages[0]).toMatchObject({ kind: 'chat', message: 'hi', turnNumber: null, phase: null })
  })

  it('returns the whole current turn, and before= returns the previous turn', async () => {
    const game = await startedGame('paging')
    // Turn 1: 40 rows, turn 2: 45 rows, all far more than the 30 minimum
    for (let index = 0; index < 40; index += 1) {
      await repo.appendChat(row(`t1-${index}`, game.gameId, { kind: 'order', turnNumber: 1, phase: 'SOT' }))
    }
    // Finish turn 1 for both, so the current turn is 2 (writes 2 system rows into turn 1, then the row that starts turn 2)
    for (const token of [game.seat1, game.seat2]) {
      await post(token, `/api/games/${game.gameId}/turns/done`, { phase: 'RESEARCH', turnNumber: 1 })
    }
    for (let index = 0; index < 45; index += 1) {
      await repo.appendChat(row(`t2-${index}`, game.gameId, { kind: 'order', turnNumber: 2, phase: 'SOT' }))
    }

    const current = await timeline(game.seat1, game.gameId)
    // 45 seeded rows plus the row that starts turn 2, which the last done wrote (slice 3)
    expect(current.messages).toHaveLength(46)
    expect(current.messages[0]?.message).toMatch(/^Turn 2: .* starts with the Start of turn phase$/)
    expect(current.messages.every((message) => message.turnNumber === 2)).toBe(true)
    expect(current.hasMore).toBe(true)

    const first = current.messages[0]?.id
    if (first === undefined) throw new Error('the current turn has no rows')
    const previous = await timeline(game.seat1, game.gameId, first)
    // 40 seeded rows plus the two done rows
    expect(previous.messages).toHaveLength(42)
    expect(previous.messages.every((message) => message.turnNumber === 1)).toBe(true)
    expect(previous.hasMore).toBe(false)

    const missing = await get(game.seat1, `/api/games/${game.gameId}/chat?before=nope`)
    expect(missing.status).toBe(400)
  })

  it('a young turn still gets at least the 30 newest rows', async () => {
    const game = await startedGame('min-page')
    for (let index = 0; index < 50; index += 1) {
      await repo.appendChat(row(`old-${index}`, game.gameId))
    }
    await repo.appendChat(row('order-now', game.gameId, { kind: 'order', turnNumber: 1, phase: 'SOT' }))

    const page = await timeline(game.seat1, game.gameId)
    expect(page.messages).toHaveLength(30)
    expect(page.messages.at(-1)?.id).toBe('order-now')
    expect(page.hasMore).toBe(true)
  })
})

describe('timelinePage', () => {
  const rows = (turns: readonly (number | null)[]): readonly ChatMessage[] =>
    turns.map((turnNumber, index) => row(`r${index}`, 'g', { turnNumber }))

  it('starts at the first row of the current turn when that is more than 30 rows back from the end', () => {
    const many = rows([null, 1, 1, ...Array.from({ length: 35 }, () => 2)])
    const page = timelinePage(many, 2, undefined)
    expect(page?.messages).toHaveLength(35)
    expect(page?.hasMore).toBe(true)
  })

  it('an empty timeline is an empty page', () => {
    expect(timelinePage([], 1, undefined)).toEqual({ messages: [], hasMore: false })
  })

  it('walks back one turn at a time and ends at the first row', () => {
    const many = rows([null, 1, 1, 2, 2, 3])
    const turn3 = timelinePage(many, 3, undefined)
    // fewer than 30 rows in all, so the page is everything
    expect(turn3).toEqual({ messages: many, hasMore: false })

    expect(timelinePage(many, 3, 'r5')?.messages.map((message) => message.id)).toEqual(['r3', 'r4'])
    expect(timelinePage(many, 3, 'r3')?.messages.map((message) => message.id)).toEqual(['r1', 'r2'])
    const last = timelinePage(many, 3, 'r1')
    expect(last?.messages.map((message) => message.id)).toEqual(['r0'])
    expect(last?.hasMore).toBe(false)
    expect(timelinePage(many, 3, 'r0')).toEqual({ messages: [], hasMore: false })
  })
})

describe('chat row kinds in storage', () => {
  it('the JSON store reads an old file with rows that have no kind', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'civ-chat-'))
    const path = join(directory, 'state.json')
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        players: [],
        games: [],
        chat: [{ id: 'old', gameId: 'g', username: 'a', message: 'old row', createdAt: '2020-01-01T00:00:00.000Z' }],
      }),
      'utf8',
    )
    const legacy = new JsonFileRepository({ filePath: path })
    await legacy.load()
    expect(await legacy.chatFor('g')).toEqual([
      { id: 'old', gameId: 'g', username: 'a', message: 'old row', createdAt: '2020-01-01T00:00:00.000Z', kind: 'chat', turnNumber: null, phase: null },
    ])
    await legacy.flush()
  })

  it('D1 reads a row written before the migration as chat, and round-trips the new kinds', async () => {
    const adapter = await createD1Adapter(readMigrations())
    try {
      const d1 = new D1Repository(adapter.db)
      // The column list an old release used: the new columns take their defaults
      await adapter.db
        .prepare(`INSERT INTO chat (id, game_id, username, message, created_at) VALUES (?, ?, ?, ?, ?)`)
        .bind('old', 'g', 'a', 'old row', '2020-01-01T00:00:00.000Z')
        .run()
      await d1.appendChat(row('new', 'g', { kind: 'order', turnNumber: 4, phase: 'CM', message: 'an order', createdAt: '2020-01-01T12:00:00.000Z' }))
      // Plain chat with no timeline fields, as older callers send it
      await d1.appendChat({ id: 'plain', gameId: 'g', username: 'a', message: 'plain', createdAt: '2020-01-02T00:00:00.000Z' })

      const rows = await d1.chatFor('g')
      expect(rows.map((entry) => [entry.id, entry.kind, entry.turnNumber, entry.phase])).toEqual([
        ['old', 'chat', null, null],
        ['new', 'order', 4, 'CM'],
        ['plain', 'chat', null, null],
      ])
    } finally {
      adapter.close()
    }
  })

  it('an unknown kind or phase in a stored row reads as chat and no phase', async () => {
    const adapter = await createD1Adapter(readMigrations())
    try {
      await adapter.db
        .prepare(`INSERT INTO chat (id, game_id, username, message, created_at, kind, phase) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind('odd', 'g', 'a', 'x', '2020-01-01T00:00:00.000Z', 'weird', 'NOPE')
        .run()
      expect((await new D1Repository(adapter.db).chatFor('g'))[0]).toMatchObject({ kind: 'chat', phase: null })
    } finally {
      adapter.close()
    }
  })
})

describe('out-of-turn draws through the API', () => {
  it('the non-holder needs confirmedOutOfTurn and the holder does not', async () => {
    const game = await startedGame('draws-on')
    const url = `/api/games/${game.gameId}/draw/CIV`

    const refused = await post(game.seat2, url)
    expect(refused.status).toBe(403)
    expect(JSON.parse(refused.body)).toMatchObject({ error: 'NOT_YOUR_TURN' })
    expect((await post(game.seat2, url, { confirmedOutOfTurn: 'true' })).status).toBe(403)
    expect((await post(game.seat2, url, { confirmedOutOfTurn: true })).status).toBe(200)

    // Seat 1 is the holder, whatever `yourTurn` says
    expect((await post(game.seat1, url)).status).toBe(200)
  })

  it('a wonder draw follows the same rule', async () => {
    const game = await startedGame('wonder-on')
    const url = `/api/games/${game.gameId}/draw/ANCIENT_WONDERS`
    expect((await post(game.seat2, url)).status).toBe(403)
    expect((await post(game.seat2, url, { confirmedOutOfTurn: true })).status).toBe(200)
  })
})

describe('culture draws over the culture hand size through the API', () => {
  it('refuses a culture card to a hand over its size unless confirmedOverLimit is true', async () => {
    const game = await startedGame('culture-over')
    const url = `/api/games/${game.gameId}/draw/CULTURE_1`
    // The base hand size is 2, and a hand at its size may still take one more
    for (let draws = 0; draws < 3; draws += 1) expect((await post(game.seat1, url)).status).toBe(200)

    const refused = await post(game.seat1, url)
    expect(refused.status).toBe(409)
    expect(JSON.parse(refused.body)).toMatchObject({ error: 'CULTURE_HAND_OVER' })
    expect((await post(game.seat1, url, { confirmedOverLimit: 'true' })).status).toBe(409)
    expect((await post(game.seat1, `/api/games/${game.gameId}/draw/INFANTRY`)).status).toBe(200)
    expect((await post(game.seat1, url, { confirmedOverLimit: true })).status).toBe(200)
  })
})

describe('hidden information', () => {
  it('an opponent sees flags and published orders but not the private log, note or an unpublished draft', async () => {
    const game = await startedGame('leak')
    await post(game.seat1, `/api/games/${game.gameId}/draw/CULTURE_1`)
    await post(game.seat1, `/api/games/${game.gameId}/note`, { note: 'NOTE-SECRET' })
    // An unpublished draft of the old Turn orders panel, as a game saved before the single chat holds it
    const seat1Id = (await loadGame(game.gameId)).players.find((player) => player.username === game.name1)?.playerId
    if (seat1Id === undefined) throw new Error('seat 1 missing')
    await repo.saveGame(savedOrder(await loadGame(game.gameId), seat1Id, 1, 'CM', 'DRAFT-SECRET'))
    await post(game.seat1, `/api/games/${game.gameId}/turns/order`, { phase: 'SOT', markdown: 'public order' })
    await post(game.seat1, `/api/games/${game.gameId}/turns/done`, { phase: 'SOT' })

    const state = await repo.findGame(game.gameId)
    const privateLog = state?.log.find((entry) => entry.item !== null)?.privateLog
    if (privateLog === undefined || privateLog === '') throw new Error('the draw has no private log')

    const seen = await get(game.seat2, `/api/games/${game.gameId}/state`)
    expect(seen.body).not.toContain('NOTE-SECRET')
    expect(seen.body).not.toContain('DRAFT-SECRET')
    expect(seen.body).not.toContain(privateLog)
    const view = JSON.parse(seen.body) as PlayerView
    expect(view.activeTurn?.waitingFor?.length).toBeGreaterThan(0)
    // A posted order reaches the others through the timeline, not through the view
    expect(seen.body).not.toContain('public order')

    // Neither does the timeline carry them
    const page = await timeline(game.seat2, game.gameId)
    expect(page.messages.map((message) => message.message)).toContain('public order')
    expect(JSON.stringify(page)).not.toContain('NOTE-SECRET')
    expect(JSON.stringify(page)).not.toContain('DRAFT-SECRET')
    expect(JSON.stringify(page)).not.toContain(privateLog)
  })
})

describe('trade offers', () => {
  it('returns exact committed requests on stale revisions without accepting changed retries', async () => {
    const game = await startedGame('offer-retries')
    const before = await loadGame(game.gameId)
    const recipient = before.players.find((player) => player.username === game.name2)
    if (recipient === undefined) throw new Error('recipient missing')
    const path = `/api/games/${game.gameId}/trade-offers`
    const request = { recipientId: recipient.playerId, terms: 'two trade', requestId: 'retry-create', rev: before.rev }
    expect((await post(game.seat1, path, request)).status).toBe(200)
    expect((await post(game.seat1, path, request)).status).toBe(200)
    expect((await loadGame(game.gameId)).tradeOffers).toHaveLength(1)

    const changedRetry = await post(game.seat1, path, { ...request, terms: 'changed terms' })
    expect(changedRetry.status).toBe(409)

    const pending = await loadGame(game.gameId)
    const offer = pending.tradeOffers[0]
    if (offer === undefined) throw new Error('offer missing')
    const acceptPath = `/api/games/${game.gameId}/trade-offers/${offer.id}/accept`
    const acceptRequest = { requestId: 'retry-accept', rev: pending.rev }
    expect((await post(game.seat2, acceptPath, acceptRequest)).status).toBe(200)
    expect((await post(game.seat2, acceptPath, acceptRequest)).status).toBe(200)
    const accepted = await loadGame(game.gameId)
    expect(accepted.tradeOffers[0]?.status).toBe('accepted')
    expect(accepted.log.filter((entry) => entry.publicLog?.includes('accepted trade offer'))).toHaveLength(1)
  })

  it('creates and accepts an offer without changing inventory or stats', async () => {
    const game = await startedGame('offers')
    const before = await loadGame(game.gameId)
    const recipient = before.players.find((player) => player.username === game.name2)
    if (recipient === undefined) throw new Error('recipient missing')
    const created = await post(game.seat1, `/api/games/${game.gameId}/trade-offers`, {
      recipientId: recipient.playerId, terms: 'two trade for one wheat', requestId: 'offer-1', rev: before.rev,
    })
    expect(created.status).toBe(200)
    const offer = (await created.json() as PlayerView).tradeOffers[0]
    if (offer === undefined) throw new Error('offer missing')
    expect(offer).toMatchObject({ status: 'pending', terms: 'two trade for one wheat' })

    const accepted = await post(game.seat2, `/api/games/${game.gameId}/trade-offers/${offer.id}/accept`, {
      requestId: 'accept-1', rev: (await loadGame(game.gameId)).rev,
    })
    expect(accepted.status).toBe(200)
    expect((await accepted.json() as PlayerView).tradeOffers[0]?.status).toBe('accepted')
    const after = await loadGame(game.gameId)
    expect(after.players.map((player) => player.stats)).toEqual(before.players.map((player) => player.stats))
    expect(after.players.map((player) => player.items.length)).toEqual(before.players.map((player) => player.items.length))
  })

  it('rejects stale writes and responses from the wrong player', async () => {
    const game = await startedGame('offer-guards')
    const before = await loadGame(game.gameId)
    const recipient = before.players.find((player) => player.username === game.name2)
    if (recipient === undefined) throw new Error('recipient missing')
    const created = await post(game.seat1, `/api/games/${game.gameId}/trade-offers`, {
      recipientId: recipient.playerId, terms: 'a map tile', requestId: 'offer-guard-1', rev: before.rev,
    })
    const offer = (await created.json() as PlayerView).tradeOffers[0]
    if (offer === undefined) throw new Error('offer missing')
    const stale = await post(game.seat1, `/api/games/${game.gameId}/trade-offers/${offer.id}/withdraw`, {
      requestId: 'withdraw-stale', rev: before.rev,
    })
    expect(stale.status).toBe(409)
    const wrongActor = await post(game.seat1, `/api/games/${game.gameId}/trade-offers/${offer.id}/accept`, {
      requestId: 'accept-wrong', rev: (await loadGame(game.gameId)).rev,
    })
    expect(wrongActor.status).toBe(403)
  })

  it('sends an open deal, which in a game of two is a plain offer the other player accepts', async () => {
    const game = await startedGame('offer-open')
    const before = await loadGame(game.gameId)
    const recipient = before.players.find((player) => player.username === game.name2)
    if (recipient === undefined) throw new Error('recipient missing')
    const path = `/api/games/${game.gameId}/trade-offers`
    const created = await post(game.seat1, path, { open: true, terms: 'a wheat for anything', requestId: 'open-1', rev: before.rev })
    expect(created.status).toBe(200)
    const offer = (await created.json() as PlayerView).tradeOffers[0]
    if (offer === undefined) throw new Error('offer missing')
    expect(offer).toMatchObject({ open: true, status: 'pending', recipientIds: [recipient.playerId] })

    // only the sender may choose, and only a player who accepted
    const byRecipient = await post(game.seat2, `${path}/${offer.id}/choose`, {
      requestId: 'open-choose-bad', rev: (await loadGame(game.gameId)).rev, chosenId: recipient.playerId,
    })
    expect(byRecipient.status).toBe(403)
    const noChoice = await post(game.seat1, `${path}/${offer.id}/choose`, { requestId: 'open-choose-none', rev: (await loadGame(game.gameId)).rev })
    expect(noChoice.status).toBe(400)
    const notAccepted = await post(game.seat1, `${path}/${offer.id}/choose`, {
      requestId: 'open-choose-early', rev: (await loadGame(game.gameId)).rev, chosenId: recipient.playerId,
    })
    expect(notAccepted.status).toBe(400)

    // the one recipient accepts, which makes the deal with them
    const accepted = await post(game.seat2, `${path}/${offer.id}/accept`, { requestId: 'open-accept', rev: (await loadGame(game.gameId)).rev })
    expect(accepted.status).toBe(200)
    expect((await accepted.json() as PlayerView).tradeOffers[0]).toMatchObject({ status: 'accepted', chosenId: recipient.playerId })
  })

  it('refuses a deal with nobody to send it to, and one to yourself', async () => {
    const game = await startedGame('offer-nobody')
    const before = await loadGame(game.gameId)
    const me = before.players.find((player) => player.username === game.name1)
    if (me === undefined) throw new Error('sender missing')
    const path = `/api/games/${game.gameId}/trade-offers`
    expect((await post(game.seat1, path, { recipientIds: [], terms: 'x', requestId: 'nobody-1', rev: before.rev })).status).toBe(400)
    expect((await post(game.seat1, path, { recipientIds: [me.playerId], terms: 'x', requestId: 'nobody-2', rev: before.rev })).status).toBe(400)
    expect((await post(game.seat1, path, { terms: 'x', requestId: 'nobody-3', rev: before.rev })).status).toBe(400)
  })

  it('logs and persists expiry when the last player ends the round', async () => {
    const game = await startedGame('offer-expiry')
    let before = await loadGame(game.gameId)
    const recipient = before.players.find((player) => player.username === game.name2)
    if (recipient === undefined) throw new Error('recipient missing')
    const created = await post(game.seat1, `/api/games/${game.gameId}/trade-offers`, {
      recipientId: recipient.playerId, terms: 'two trade', requestId: 'offer-expiry-1', rev: before.rev,
    })
    expect(created.status).toBe(200)

    expect((await post(game.seat1, `/api/games/${game.gameId}/turns/done`, { phase: 'RESEARCH' })).status).toBe(200)
    expect((await post(game.seat2, `/api/games/${game.gameId}/turns/done`, { phase: 'RESEARCH' })).status).toBe(200)
    before = await loadGame(game.gameId)
    expect(before.tradeOffers[0]?.status).toBe('expired')
    expect(before.log.at(-1)?.publicLog).toContain('expired because Turn 1 ended')
  })
})
