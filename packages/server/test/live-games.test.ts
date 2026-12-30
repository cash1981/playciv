/** Live games (issue #473): creation, the ready check, the vote to end and the front page numbers. */

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TILE_CHOICE_RULE, activeTurnStatus, createPlayerTurn, mapTop, placePiece, unwrap, usesTileChoice } from '@civ/engine'
import type { GameState, PlayerView } from '@civ/engine'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import { createNotifications } from '../src/notifications.js'
import { finishedAtOf } from '../src/routes/games.js'
import { D1Repository } from '../src/store/d1.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp({})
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
  return ((await response.json()) as { token: string }).token
}

const post = (token: string, url: string, payload: unknown = {}) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

interface View {
  readonly active: boolean
  readonly winner: string | null
  readonly live?: boolean
  readonly serverNow?: string
  readonly readyCheck?: { readonly deadline: string | null; readonly ready: string[] } | null
  readonly endVote?: { readonly agreed: string[] } | null
  readonly activeTurn: unknown
}

interface Status {
  readonly online: number
  readonly inLiveLobby: number
  readonly turnBasedGames: number
  readonly liveGames: { readonly name: string; readonly started: boolean }[]
}

const viewOf = async (token: string, gameId: string): Promise<View> =>
  (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(token) })).json<View>()

async function fullTable(): Promise<{ id: string; anna: string; bo: string }> {
  const anna = await register('anna')
  const bo = await register('bo')
  const created = await post(anna, '/api/games', { name: 'Evening', numOfPlayers: 2, live: true })
  expect(created.status).toBe(201)
  const { id } = await created.json<{ id: string }>()
  expect((await post(bo, `/api/games/${id}/join`)).status).toBe(200)
  return { id, anna, bo }
}

async function startedGame(): Promise<{ id: string; anna: string; bo: string }> {
  const table = await fullTable()
  await post(table.anna, `/api/games/${table.id}/ready`)
  await post(table.bo, `/api/games/${table.id}/ready`)
  return table
}

describe('live games', () => {
  it('waits for everybody to be ready before it starts', async () => {
    const { id, anna, bo } = await fullTable()
    const waiting = await viewOf(anna, id)
    expect(waiting.live).toBe(true)
    expect(waiting.activeTurn).toBeNull()
    expect(waiting.serverNow).toBeDefined()
    expect(waiting.readyCheck?.ready).toEqual([])

    expect((await post(anna, `/api/games/${id}/ready`)).status).toBe(200)
    const rev = await repo.findGameRevisionCounter(id)
    // Asking again, or asking to expire before the deadline, saves nothing
    await post(anna, `/api/games/${id}/ready`)
    await post(bo, `/api/games/${id}/ready/expire`)
    expect(await repo.findGameRevisionCounter(id)).toBe(rev)

    const started = await (await post(bo, `/api/games/${id}/ready`)).json<View>()
    expect(started.readyCheck).toBeNull()
    expect(started.activeTurn).not.toBeNull()
  })

  it('needs no name: the table is named after the host, with a number when that is taken', async () => {
    const anna = await register('anna')
    const create = async (live: boolean) => post(anna, '/api/games', { numOfPlayers: 2, live })
    const names = []
    for (let i = 0; i < 3; i += 1) names.push((await (await create(true)).json<{ name: string }>()).name)
    expect(names).toEqual(["anna's game", "anna's game 2", "anna's game 3"])
    // A turn-based game still has to be named
    expect((await create(false)).status).toBe(400)
    // A name somebody typed for another game is taken too, whatever its case
    const bo = await register('bo')
    await post(anna, '/api/games', { numOfPlayers: 2, name: "BO'S GAME" })
    expect((await (await post(bo, '/api/games', { numOfPlayers: 2, live: true })).json<{ name: string }>()).name).toBe("bo's game 2")
  })

  it('cannot be ended, left or deleted by one player once started', async () => {
    const { id, anna } = await startedGame()
    expect((await post(anna, `/api/games/${id}/end`, { winner: 'anna' })).status).toBe(409)
    expect((await post(anna, `/api/games/${id}/withdraw`)).status).toBe(409)
    expect((await post(anna, `/api/games/${id}/delete`)).status).toBe(409)
    expect((await viewOf(anna, id)).active).toBe(true)
  })

  it('holds a playing admin to the same rules, and lets one who is not playing delete', async () => {
    const { id, anna } = await startedGame()
    const account = await repo.findPlayerByUsername('anna')
    if (account === undefined) throw new Error('no account')
    await repo.updatePlayer(account.id, { role: 'admin' })
    expect((await post(anna, `/api/games/${id}/delete`)).status).toBe(409)
    expect((await post(anna, `/api/games/${id}/end`, { winner: 'anna' })).status).toBe(409)

    const root = await register('root')
    const outsider = await repo.findPlayerByUsername('root')
    if (outsider === undefined) throw new Error('no account')
    await repo.updatePlayer(outsider.id, { role: 'admin' })
    expect((await post(root, `/api/games/${id}/delete`)).status).toBe(204)
  })

  it('ends with the proposed winner when everybody agrees', async () => {
    const { id, anna, bo } = await startedGame()
    const asked = await (await post(anna, `/api/games/${id}/end-vote`, { winner: 'bo' })).json<View>()
    expect(asked.active).toBe(true)
    expect(asked.endVote?.agreed).toEqual(['anna'])
    expect((await post(bo, `/api/games/${id}/end-vote/answer`, { agree: 'yes' })).status).toBe(400)
    const ended = await (await post(bo, `/api/games/${id}/end-vote/answer`, { agree: true, winner: 'bo' })).json<View>()
    expect(ended.active).toBe(false)
    expect(ended.winner).toBe('bo')
  })

  it('takes an answer only for the proposal that is open', async () => {
    const { id, anna, bo } = await startedGame()
    await post(anna, `/api/games/${id}/end-vote`, { winner: 'anna' })
    expect((await post(bo, `/api/games/${id}/end-vote/answer`, { agree: true })).status).toBe(400)
    expect((await post(bo, `/api/games/${id}/end-vote/answer`, { agree: true, winner: 'bo' })).status).toBe(409)
    expect((await viewOf(anna, id)).active).toBe(true)
  })

  it('gives an account called admin no rights without the role', async () => {
    const { id, anna } = await startedGame()
    const impostor = await register('admin')
    expect((await post(impostor, `/api/games/${id}/end`, { winner: 'anna' })).status).toBeGreaterThanOrEqual(400)
    expect((await viewOf(anna, id)).active).toBe(true)
  })

  it('does not delete a table that started while it was being called off', async () => {
    const { id, anna, bo } = await fullTable()
    await post(anna, `/api/games/${id}/ready`)
    const waiting = await repo.findGame(id)
    await post(bo, `/api/games/${id}/ready`)
    // The delete read the table just before the last ready landed
    vi.spyOn(repo, 'findGame').mockResolvedValueOnce(waiting)
    expect((await post(anna, `/api/games/${id}/delete`)).status).toBe(409)
    expect((await viewOf(anna, id)).active).toBe(true)
  })

  it('deletes only the revision it was asked to, history and all, in D1', async () => {
    const adapter = await createD1Adapter(readMigrations())
    const d1 = new D1Repository(adapter.db)
    const { id } = await fullTable()
    const game = await repo.findGame(id)
    if (game === undefined) throw new Error('no game')
    await d1.saveGame(game)
    const revision = (await repo.listGameRevisions(id)).at(-1)
    if (revision === undefined) throw new Error('no revision')
    expect(await d1.ensureGameRevision({ ...revision, revision: game.rev }, game.rev)).toBe(true)
    await adapter.db.prepare('INSERT INTO game_mail (game_id, player_id, opened_at) VALUES (?, ?, ?)').bind(id, 'p', 'now').run()
    const kept = async (): Promise<number[]> => [
      (await d1.listGameRevisions(id)).length,
      (await adapter.db.prepare('SELECT player_id FROM game_mail WHERE game_id = ?').bind(id).all()).results.length,
    ]

    expect(await d1.deleteGame(id, game.rev - 1)).toBe(false)
    expect(await d1.findGame(id)).toBeDefined()
    expect(await kept()).toEqual([1, 1])
    expect(await d1.deleteGame(id, game.rev)).toBe(true)
    expect(await d1.findGame(id)).toBeUndefined()
    expect(await kept()).toEqual([0, 0])
    adapter.close()
  })

  it('shows who is online and the running live games, apart from the turn-based ones', async () => {
    const { anna, bo } = await fullTable()
    await post(anna, '/api/games', { name: 'Slow', numOfPlayers: 3 })
    expect((await post(anna, '/api/presence', { place: 'live' })).status).toBe(204)
    await post(bo, '/api/presence', { place: 'site' })

    const status = await (await inject(app, { url: '/api/public/status' })).json<Status>()
    expect(status.online).toBe(2)
    expect(status.inLiveLobby).toBe(1)
    expect(status.turnBasedGames).toBe(1)
    expect(status.liveGames).toEqual([expect.objectContaining({ name: 'Evening', started: false })])
  })

  it('counts and lists the same way in D1', async () => {
    const adapter = await createD1Adapter(readMigrations())
    const d1 = new D1Repository(adapter.db)
    const created = await createTestApp({})
    app = created.app
    const anna = await register('anna')
    await post(anna, '/api/games', { name: 'Evening', numOfPlayers: 2, live: true })
    await post(anna, '/api/games', { name: 'Slow', numOfPlayers: 2 })
    for (const game of await created.repo.allGames()) await d1.saveGame(game)
    const player = await created.repo.findPlayerByUsername('anna')
    if (player === undefined) throw new Error('no player')
    await d1.createPlayer(player)
    await d1.recordPresence(player.id, 'site', new Date(1000))
    await d1.recordPresence(player.id, 'live', new Date(2000))

    expect((await d1.activeLiveGames()).map((game) => game.name)).toEqual(['Evening'])
    expect((await d1.unstartedLiveGames()).map((game) => game.name)).toEqual(['Evening'])
    const evening = (await d1.activeLiveGames())[0]!
    await d1.saveGame({ ...evening, players: evening.players.map((seat) => ({ ...seat, yourTurn: true })) })
    expect(await d1.unstartedLiveGames()).toEqual([])
    expect(await d1.countActiveTurnBasedGames()).toBe(1)
    expect(await d1.countPresence(new Date(1500))).toEqual({ online: 1, inLiveLobby: 1 })
    expect(await d1.countPresence(new Date(2500))).toEqual({ online: 0, inLiveLobby: 0 })
    adapter.close()
  })
})

describe('a host refusing a player', () => {
  it('frees the seat, keeps that player out and counts nothing against them', async () => {
    const { id, anna, bo } = await fullTable()
    expect((await post(bo, `/api/games/${id}/refuse`, { username: 'anna' })).status).not.toBe(200)
    expect((await post(anna, `/api/games/${id}/refuse`)).status).toBe(400)

    const refused = await post(anna, `/api/games/${id}/refuse`, { username: 'bo' })
    expect(refused.status).toBe(200)
    expect(await refused.json<View>()).toMatchObject({ readyCheck: null })
    expect((await viewOf(anna, id))).not.toHaveProperty('refusedYou')

    const asBo = await (await inject(app, { url: `/api/games/${id}`, headers: bearer(bo) })).json<{ refusedYou?: boolean; mayJoin: boolean }>()
    expect(asBo).toMatchObject({ refusedYou: true, mayJoin: false })
    expect((await post(bo, `/api/games/${id}/join`)).status).not.toBe(200)
    expect((await repo.findGame(id))?.players.map((player) => player.username)).toEqual(['anna'])
    expect(await repo.reputationEventsFor(['bo'])).toEqual([])
    // Anybody can read the public log and the history: neither says that somebody was refused
    for (const url of [`/api/games/${id}/log/public`, `/api/games/${id}/revisions`]) {
      const response = await inject(app, { url, headers: bearer(anna) })
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(text).toContain('is no longer at the table')
      expect(text).not.toContain('refused')
    }
    const history = await (await inject(app, { url: `/api/games/${id}/revisions`, headers: bearer(anna) }))
      .json<{ actor: { username: string } }[]>()
    expect(history.at(-1)?.actor.username).toBe('System')
    // The seat is open to somebody else
    const cleo = await register('cleo')
    expect((await post(cleo, `/api/games/${id}/join`)).status).toBe(200)
  })

  it('is over once the game has started', async () => {
    const { id, anna } = await startedGame()
    const refused = await post(anna, `/api/games/${id}/refuse`, { username: 'bo' })
    expect(refused.status).not.toBe(200)
    expect((await repo.findGame(id))?.players).toHaveLength(2)
  })
})

describe('the clock, the kick and leaving', () => {
  /** Moves the running clock's start and any countdown into the past, as if `seconds` had gone by. */
  async function elapse(gameId: string, seconds: number): Promise<void> {
    const game = await repo.findGame(gameId)
    if (game?.clock === undefined) throw new Error('no clock')
    const earlier = (iso: string) => new Date(Date.parse(iso) - seconds * 1000).toISOString()
    await repo.saveGame({
      ...game,
      clock: { ...game.clock, since: game.clock.since === null ? null : earlier(game.clock.since) },
      ...(game.kick == null ? {} : { kick: { ...game.kick, deadline: earlier(game.kick.deadline) } }),
    })
  }

  interface ClockedView {
    readonly active: boolean
    readonly winner: string | null
    readonly clock?: { readonly running: string | null; readonly leftMs: Record<string, number> }
    readonly kick?: { readonly target: string } | null
    readonly forfeit?: { readonly reason: string; readonly username: string }
  }

  /** The two tokens, the late player's first. */
  async function lateGame() {
    const table = await startedGame()
    const view = await (await inject(app, { url: `/api/games/${table.id}`, headers: bearer(table.anna) })).json<ClockedView>()
    const late = view.clock?.running ?? ''
    const [slow, other] = late === 'anna' ? [table.anna, table.bo] : [table.bo, table.anna]
    return { id: table.id, late, slow, other }
  }

  it('takes the chosen time control, and refuses a silly one', async () => {
    const anna = await register('anna')
    const made = await post(anna, '/api/games',
      { name: 'Quick', numOfPlayers: 2, live: true, timeControl: { bankSeconds: 1800, incrementSeconds: 30 } })
    const summary = await made.json<{ timeControl: unknown }>()
    expect(summary.timeControl).toEqual({ bankSeconds: 1800, incrementSeconds: 30 })
    const bad = await post(anna, '/api/games',
      { name: 'No', numOfPlayers: 2, live: true, timeControl: { bankSeconds: 1, incrementSeconds: 0 } })
    expect(bad.status).toBe(400)
  })

  it('starts the clock with the game and ends it by a kick', async () => {
    const { id, late, slow, other } = await lateGame()
    expect(['anna', 'bo']).toContain(late)
    expect((await post(other, `/api/games/${id}/kick`)).status).toBe(409)
    await elapse(id, 3601)
    expect((await post(slow, `/api/games/${id}/kick`)).status).toBe(409)
    const kicked = await (await post(other, `/api/games/${id}/kick`)).json<ClockedView>()
    expect(kicked.kick?.target).toBe(late)

    // Asking early changes nothing
    const rev = await repo.findGameRevisionCounter(id)
    await post(other, `/api/games/${id}/kick/complete`)
    expect(await repo.findGameRevisionCounter(id)).toBe(rev)

    await elapse(id, 31)
    const over = await (await post(other, `/api/games/${id}/kick/complete`)).json<ClockedView>()
    expect(over.active).toBe(false)
    expect(over.forfeit).toEqual({ reason: 'kick', username: late })
    expect(over.winner).toBe(late === 'anna' ? 'bo' : 'anna')
  })

  it('ends the game instead of taking an action that arrives too late', async () => {
    const { id, late, slow, other } = await lateGame()
    await elapse(id, 3601)
    await post(other, `/api/games/${id}/kick`)
    await elapse(id, 31)
    const refused = await post(slow, `/api/games/${id}/turns/done`, { turnNumber: 1, phase: 'SOT' })
    expect(refused.status).toBe(409)
    const game = await repo.findGame(id)
    expect(game?.active).toBe(false)
    expect(game?.forfeit?.username).toBe(late)
  })

  it('counts a leave as a loss for the leaver and a win for the other', async () => {
    const { id, anna } = await startedGame()
    const over = await (await post(anna, `/api/games/${id}/leave`)).json<ClockedView>()
    expect(over.active).toBe(false)
    expect(over.forfeit).toEqual({ reason: 'left', username: 'anna' })
    const rows = await repo.finishedGamesForHighscore()
    expect(rows[0]?.winners).toEqual(['bo'])
    expect((await post(anna, `/api/games/${id}/leave`)).status).toBe(409)
  })

  it('keeps a private note that arrives after the countdown, leaving the kick to the next request', async () => {
    const { id, slow, other } = await lateGame()
    await elapse(id, 3601)
    await post(other, `/api/games/${id}/kick`)
    await elapse(id, 31)
    expect((await post(slow, `/api/games/${id}/note`, { note: 'next time' })).status).toBe(200)
    expect((await repo.findGame(id))?.active).toBe(true)
    await post(other, `/api/games/${id}/kick/complete`)
    const over = await repo.findGame(id)
    expect(over?.active).toBe(false)
    expect(over?.players.map((player) => player.gamenote)).toContain('next time')
  })

  it('finishes a game that was left at the line that ended it, whatever is written later', async () => {
    const { id, anna } = await startedGame()
    await post(anna, `/api/games/${id}/leave`)
    const game = await repo.findGame(id)
    if (game === undefined) throw new Error('game missing')
    const ending = game.log.find((entry) => entry.publicLog === 'System: Leaving Ended this game')
    expect(ending?.createdAt).toEqual(expect.any(String))
    const later = { ...game.log.at(-1)!, id: 'later', publicLog: 'System: corrected', createdAt: '2099-01-01T00:00:00.000Z' }
    expect(finishedAtOf({ ...game, log: [...game.log, later] })).toBe(ending?.createdAt)
  })

  it('goes on after a victory: ending it still needs everybody', async () => {
    const { id, anna, bo } = await startedGame()
    const playerId = (await repo.findGame(id))?.players.find((player) => player.username === 'anna')?.playerId
    const reached = await post(anna, `/api/games/${id}/players/${playerId}/coin`, { source: 'sheet', value: 15 })
    expect(await reached.json<View>()).toMatchObject({ active: true, winner: null })
    const log = await inject(app, { url: `/api/games/${id}/log/public`, headers: bearer(bo) })
    expect(log.body).toContain('anna has 15 coins: an Economic victory')
    expect(await repo.reputationEventsFor(['anna', 'bo'])).toEqual([])
  })

  it('sends no game mail at all for a live game, whose players are at the table', async () => {
    const { id, anna, bo } = await startedGame()
    const before = await repo.findGame(id)
    if (before === undefined) throw new Error('game missing')
    const holder = before.players.find((player) => player.yourTurn)?.username
    expect((await post(holder === 'anna' ? anna : bo, `/api/games/${id}/turns/done`, { turnNumber: 1, phase: 'SOT' })).status).toBe(200)
    const after = await repo.findGame(id)
    if (after === undefined) throw new Error('game missing')

    // A day and more between the mails, so that the one-mail hold never stands in for the rule
    let day = 0
    const sent: string[] = []
    const notifications = createNotifications({
      repo,
      mailer: { send: async (mail) => { sent.push(mail.subject) } },
      appOrigin: 'https://playciv.app',
      now: () => new Date(Date.UTC(2027, 0, 1 + 2 * ++day)),
    })
    const first = after.players.find((player) => player.username === holder)!
    const second = after.players.find((player) => player.username !== holder)!
    const side = { playerId: second.playerId }
    const battle = { turn: 'attacker', attacker: side, defender: side } as unknown as NonNullable<GameState['battle']>
    const mails = async (live: boolean): Promise<string[][]> => {
      const each: (() => Promise<void>)[] = [
        () => notifications.turnHolderChanged({ ...before, live }, { ...after, live }),
        () => notifications.battleTurnChanged({ ...after, live, battle }, first.playerId),
        () => notifications.chatPosted({ ...after, live }, first.playerId, first.username, 'hi'),
        () => notifications.playersInvited({ ...after, live, invitedPlayerIds: [second.playerId] }, first.username, first.playerId),
        () => notifications.playerJoined({ ...after, live }, first.playerId),
        () => notifications.gameEnded({ ...after, live }),
        () => notifications.gameDeleted({ ...after, live }),
      ]
      const subjects: string[][] = []
      for (const announce of each) {
        sent.length = 0
        await announce()
        subjects.push([...sent])
      }
      return subjects
    }
    expect(await mails(true)).toEqual([[], [], [], [], [], [], []])
    // The same of a turn-based game do mail
    expect(await mails(false)).toEqual([
      ['It is your turn'],
      ['Your battle turn'],
      ['New Chat'],
      [`You are invited to ${after.name}`],
      ['Game update'],
      ['Game ended', 'Game ended'],
      ['Game deleted', 'Game deleted'],
    ])
  })
})

describe('Live tile choice', () => {
  const { title, description, automation } = TILE_CHOICE_RULE
  const text = { title, description }

  it('never enables automation from matching free text or a standalone switch', async () => {
    const anna = await register('anna')
    const create = { live: true, numOfPlayers: 2 }
    const response = await post(anna, '/api/games', { ...create, houseRules: [text] })
    const { id } = await response.json<{ id: string }>()
    const game = await repo.findGame(id)
    expect(game?.houseRules).toMatchObject([text])
    expect(game?.houseRules[0]?.automation).toBeUndefined()
    if (!game) throw new Error('missing game')
    expect(usesTileChoice(game)).toBe(false)
    expect((await post(anna, '/api/games', { ...create, tileChoice: true })).status).toBe(400)
  })

  it('rejects unknown, mixed and duplicate automations in either order', async () => {
    const anna = await register('anna')
    for (const houseRules of [
      [{ automation: 'unknown' }], [{ automation, ...text }], [{ automation, catalogId: 'c1' }],
      [{ automation }, { automation }], [{ automation }, text], [text, { automation }],
    ]) {
      expect((await post(anna, '/api/games', { live: true, houseRules })).status).toBe(400)
    }
  })

  it('offers another pair at C5 after E2 in the same phase and rejects a stale reply from E2', async () => {
    const anna = await register('anna')
    const bo = await register('bo')
    const created = await post(anna, '/api/games', { live: true, numOfPlayers: 2, houseRules: [{ automation }] })
    const { id } = await created.json<{ id: string }>()
    const url = '/api/games/' + id
    await post(bo, url + '/join')
    for (const token of [anna, bo]) await post(token, url + '/ready')
    const base = await repo.findGame(id)
    if (!base) throw new Error('missing game')
    const playerId = activeTurnStatus(base)?.playerId
    const player = base.players.find(p => p.playerId === playerId)
    if (!player || !playerId) throw new Error('missing starter')
    const [me, other] = player.username === 'anna' ? [anna, bo] : [bo, anna]
    const top = mapTop(base.board)
    const size = base.board.squareSize
    const assetId = 'figures/' + player.color?.toLowerCase() + 'army'
    const board = unwrap(placePiece(base, { playerId, assetId: 'tiles/tile05', x: 0, y: top }))
    await repo.saveGame({ ...board, players: board.players.map(seat => {
      const t = createPlayerTurn(seat.username, 1)
      return { ...seat, playerTurns: [{ ...t, done: { ...t.done, SOT: true, TRADE: true, CM: true } }] }
    }) })
    const pieces = url + '/board/pieces'
    const choose = url + '/board/tile-choice'
    const explore = async (x: number, y: number, column: number, row: number) => {
      const placed = await post(me, pieces, { assetId, x: x * size + 20, y: top + y * size + 20 })
      const army = (await placed.json<PlayerView>()).board.pieces.find(p => p.assetId === assetId && !p.movement)
      if (!army) throw new Error('missing fresh army')
      const opened = await post(me, pieces + '/' + army.id + '/explore', { column, row })
      const offer = (await opened.json<PlayerView>()).board.tileOffer
      if (!offer) throw new Error('missing tile offer')
      return offer
    }
    const first = await explore(3, 1, 4, 1)
    expect(first.square).toBe('E2')
    const reply = { offerId: first.offerId, choice: 1 }
    expect((await post(me, choose, reply)).status).toBe(200)
    const second = await explore(2, 3, 2, 4)
    expect(second.square).toBe('C5')
    expect(second.assets).toHaveLength(2)
    expect(second.offerId).not.toBe(first.offerId)
    const hidden = await inject(app, { url, headers: bearer(other) })
    expect((await hidden.json<PlayerView>()).board.tileOffer).toBeUndefined()
    expect((await post(me, choose, reply)).status).toBe(400)
    const resolved = await post(me, choose, { offerId: second.offerId, choice: 0 })
    expect(resolved.status).toBe(200)
    const result = (await resolved.json<PlayerView>()).board
    expect(result.tileOffer).toBeUndefined()
    expect(result.pieces.filter(p => p.category === 'tile').map(p => p.assetId))
      .toEqual(expect.arrayContaining([first.assets[1], second.assets[0]]))
    expect(result.pieces.filter(p => p.assetId === assetId).map(p => p.movement?.used)).toEqual([1, 1])

    // Undo takes the second exploration back and offers the same two tiles again, to its owner only
    const taken = await post(me, url + '/board/undo', { confirm: true })
    expect(taken.status).toBe(200)
    const again = (await taken.json<PlayerView>()).board
    expect(again.tileOffer?.assets).toEqual(second.assets)
    expect(again.tileOffer?.offerId).not.toBe(second.offerId)
    expect(again.pieces.filter(p => p.assetId === assetId).map(p => p.movement?.used ?? 0)).toEqual([1, 0])
    expect((await (await inject(app, { url, headers: bearer(other) })).json<PlayerView>()).board.tileOffer).toBeUndefined()
    expect((await post(me, choose, { offerId: again.tileOffer?.offerId, choice: 1 })).status).toBe(200)
  })

  it('offers a separate private pair to each seat and resolves it exactly once', async () => {
    const anna = await register('anna')
    const bo = await register('bo')
    const create = { numOfPlayers: 2, houseRules: [{ automation }] }
    expect((await post(anna, '/api/games', { ...create, name: 'Not live' })).status).toBe(400)
    const created = await post(anna, '/api/games', { ...create, live: true })
    const { id } = await created.json<{ id: string }>()
    const url = '/api/games/' + id
    const lobby = await inject(app, { url: '/api/public/games' })
    expect(await lobby.json()).toMatchObject([{ id, houseRules: [TILE_CHOICE_RULE] }])
    expect((await post(bo, url + '/join')).status).toBe(200)
    for (const token of [anna, bo]) await post(token, url + '/ready')
    const load = async () => {
      const state = await repo.findGame(id)
      if (!state) throw new Error('missing game')
      return state
    }
    const view = (token: string) => inject(app, { url, headers: bearer(token) }).then(r => r.json<PlayerView>())
    const base = await load()
    expect(base.houseRules).toMatchObject([TILE_CHOICE_RULE])
    const start = activeTurnStatus(base)?.playerId
    if (!start) throw new Error('missing starter')
    const top = mapTop(base.board)
    let state = unwrap(placePiece(base, { playerId: start, assetId: 'tiles/tile05', x: 0, y: top }))
    const size = base.board.squareSize
    const players = [...base.players].sort((a, b) => Number(b.playerId === start) - Number(a.playerId === start))
    for (const [i, p] of players.entries()) {
      state = unwrap(placePiece(state, { playerId: p.playerId, assetId: 'figures/' + p.color?.toLowerCase() + 'army',
        x: (i === 0 ? 3 : 1) * size + 20, y: top + (i === 0 ? 1 : 3) * size + 20 }))
    }
    for (const [i, p] of players.entries()) {
      const before = i ? await load() : state
      await repo.saveGame({ ...before, players: before.players.map(seat => {
        const t = createPlayerTurn(seat.username, 1)
        return { ...seat, playerTurns: [{ ...t, done: { ...t.done, SOT: true, TRADE: true, CM: true,
          MOVEMENT: i === 1 && seat.playerId === start } }] }
      }) })
      const [me, other] = p.username === 'anna' ? [anna, bo] : [bo, anna]
      const army = before.board.pieces.find(f => f.assetId === 'figures/' + p.color?.toLowerCase() + 'army')
      const target = i ? { column: 1, row: 4 } : { column: 4, row: 1 }
      const response = await post(me, url + '/board/pieces/' + army?.id + '/explore', target)
      const offered = await response.json<PlayerView>()
      expect(response.status, JSON.stringify(offered).slice(0, 160)).toBe(200)
      const offerId = offered.board.tileOffer?.offerId
      const pair = offered.board.tileOffer?.assets
      expect(pair).toHaveLength(2)
      expect((await view(me)).board.tileOffer?.assets).toEqual(pair)
      expect((await view(other)).board.tileOffer).toBeUndefined()
      expect((await post(me, url + '/board/pieces', { assetId: 'tiles/tile13', x: 0, y: top })).status).toBe(409)
      // The other player is not held up, unless they would spoil the offer
      expect((await post(other, url + '/board/pieces', { assetId: 'figures/bluescout', x: 20, y: top + 7 * size + 20 })).status).toBe(200)
      const onTarget = { assetId: 'tiles/tile13', x: Math.floor(target.column / 4) * 4 * size, y: top + Math.floor(target.row / 4) * 4 * size }
      const refused = await post(other, url + '/board/pieces', onTarget)
      expect(refused.status).toBe(409)
      expect(await refused.json()).toMatchObject({ message: 'This has to wait until the current move is finished.' })
      expect((await view(me)).board.tileOffer?.assets).toEqual(pair)
      const choose = url + '/board/tile-choice'
      expect((await post(other, choose, { offerId, choice: 1 })).status).toBe(400)
      expect((await post(me, choose, { offerId, choice: -1 })).status).toBe(400)
      const chosen = await post(me, choose, { offerId, choice: i })
      expect(chosen.status).toBe(200)
      expect((await view(other)).board.pieces.some(piece => piece.assetId === pair?.[i])).toBe(true)
      expect((await view(me)).board.tileOffer).toBeUndefined()
      expect((await post(me, choose, { offerId, choice: i })).status).toBe(400)
    }
    expect((await load()).pendingTileOffer).toBeUndefined()
  })
})

describe('Live starting bonus', () => {
  it('lets the host assign a seat and only that player commit one bonus after revealing', async () => {
    const { id, anna, bo } = await fullTable()
    const root = `/api/games/${id}`
    const assign = (token: string, username: string | null) => post(token, root + '/starting-bonus', { username })
    const pick = (token: string) => post(token, root + '/setup', { step: 'bonus', bonus: 'boost' })
    expect((await assign(bo, 'anna')).status).toBe(409)
    expect((await assign(anna, 'anna')).status).toBe(409)
    expect((await assign(anna, 'bo')).status).toBe(200)
    expect(await viewOf(bo, id)).toMatchObject({ startingBonus: { username: 'bo', choice: 'pending' } })
    expect((await assign(anna, null)).status).toBe(200)
    expect(await viewOf(bo, id)).not.toHaveProperty('startingBonus')
    await assign(anna, 'bo')
    await post(anna, root + '/ready')
    expect((await assign(anna, null)).status).toBe(409)
    await post(bo, root + '/ready')
    expect((await pick(bo)).status).toBe(400)
    for (const [token, username] of [[anna, 'anna'], [bo, 'bo']] as const) {
      const player = (await repo.findGame(id))?.players.find((p) => p.username === username)
      const card = player?.items.find((item) => item.kind === 'civ')
      expect(card).toBeDefined()
      expect((await post(token, root + '/items/reveal', { sheetName: 'CIV', itemNumber: card?.itemNumber })).status).toBe(200)
    }
    expect((await pick(anna)).status).toBe(400)
    expect((await post(bo, root + '/setup', { step: 'bonus', bonus: 'boost', tech: 'Navigation' })).status).toBe(400)
    expect((await pick(bo)).status).toBe(200)
    expect((await pick(bo)).status).toBe(400)
    expect(await viewOf(anna, id)).toMatchObject({ startingBonus: { username: 'bo', choice: 'boost' } })
    expect(JSON.stringify(await viewOf(anna, id))).not.toContain('bonusTechnologies')
    expect((await assign(anna, null)).status).toBe(409)
  })
})
