/**
 * `D1Repository` against a real SQLite engine through the `node:sqlite` adapter.
 *
 * No workerd and no network: the adapter implements the same prepared-statement
 * API D1 exposes, and wraps `batch()` in a transaction so the guarded
 * compare-and-set writes are exercised the way they run in production.
 */

import { createGame, itemName, joinGame, toPlayerView } from '@civ/engine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp } from '../src/app.js'
import type { App } from '../src/app.js'
import { createGameRevision } from '../src/context.js'
import { D1Repository } from '../src/store/d1.js'
import type { ChatMessage, GameRevision, StoredPlayer } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import type { D1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

const schema = readMigrations()

const ACTOR = { id: 'p1', username: 'Alice' }

function fixtureGame(name = 'Repo fixture') {
  return createGame({ name, numOfPlayers: 2, seed: `${name}:seed` })
}

describe('D1Repository', () => {
  let adapter: D1Adapter
  let repo: D1Repository

  beforeEach(async () => {
    adapter = await createD1Adapter(schema)
    repo = new D1Repository(adapter.db)
  })

  afterEach(() => {
    adapter.close()
  })

  it('round-trips a player and finds the username case-insensitively', async () => {
    const player: StoredPlayer = {
      id: 'p1',
      username: 'Alice',
      email: 'alice@example.com',
      passwordHash: 'salt:hash',
      createdAt: '2020-01-01T00:00:00.000Z',
      role: 'admin',
      disabled: false,
    }
    await repo.createPlayer(player)

    const found = await repo.findPlayerById('p1')
    expect(found?.username).toBe('Alice')
    expect(found?.email).toBe('alice@example.com')
    expect(found?.passwordHash).toBe('salt:hash')
    expect(found?.role).toBe('admin')
    expect(found?.disabled).toBe(false)
    expect(found?.disableEmail).toBe(false)
    expect(found?.notifyNewGames).toBe(false)
    expect(found?.name).toBeNull()
    expect(found?.bio).toBeNull()

    expect((await repo.findPlayerByUsername('alice'))?.id).toBe('p1')
    expect((await repo.findPlayerByUsername('ALICE'))?.id).toBe('p1')
    expect(await repo.findPlayerByUsername('nobody')).toBeUndefined()
    expect((await repo.allPlayers()).map((entry) => entry.id)).toEqual(['p1'])
  })

  it('updates and deletes a player', async () => {
    await repo.createPlayer({
      id: 'p1',
      username: 'Alice',
      email: null,
      passwordHash: 'hash',
      createdAt: '2020-01-01T00:00:00.000Z',
    })

    const updated = await repo.updatePlayer('p1', {
      username: 'Alicia',
      email: 'a@example.com',
      disabled: true,
      disableEmail: true,
      notifyNewGames: true,
      name: 'Alicia Display',
      bio: 'Loves Civ',
    })
    expect(updated?.username).toBe('Alicia')
    expect(updated?.email).toBe('a@example.com')
    expect(updated?.disabled).toBe(true)
    expect(updated?.disableEmail).toBe(true)
    expect(updated?.notifyNewGames).toBe(true)
    expect(updated?.name).toBe('Alicia Display')
    expect(updated?.bio).toBe('Loves Civ')

    const cleared = await repo.updatePlayer('p1', { name: null, bio: null, notifyNewGames: false })
    expect(cleared?.name).toBeNull()
    expect(cleared?.bio).toBeNull()
    expect(cleared?.notifyNewGames).toBe(false)

    await repo.updatePlayerPassword('p1', 'new:hash')
    expect((await repo.findPlayerById('p1'))?.passwordHash).toBe('new:hash')
    // A rename updates the folded lookup column too.
    expect((await repo.findPlayerByUsername('alicia'))?.id).toBe('p1')

    expect(await repo.deletePlayer('p1')).toBe(true)
    expect(await repo.deletePlayer('p1')).toBe(false)
    expect(await repo.findPlayerById('p1')).toBeUndefined()
  })

  it('stores, reads, clears, and cascades deletion of player avatars', async () => {
    await adapter.db.prepare('PRAGMA foreign_keys = ON').run()
    expect(
      await repo.savePlayerAvatar({
        playerId: 'missing',
        contentType: 'image/png',
        data: 'AAAA',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toBeUndefined()
    expect(await repo.findPlayerAvatar('missing')).toBeUndefined()
    expect(await repo.deletePlayerAvatar('missing')).toBeUndefined()

    await repo.createPlayer({
      id: 'p1',
      username: 'Alice',
      email: 'alice@example.com',
      passwordHash: 'hash',
      createdAt: '2020-01-01T00:00:00.000Z',
      name: 'Alice Display',
      bio: 'Keep me',
    })
    expect((await repo.findPlayerById('p1'))?.avatarUpdatedAt).toBeNull()
    expect(await repo.findPlayerAvatar('p1')).toBeUndefined()

    const saved = await repo.savePlayerAvatar({
      playerId: 'p1',
      contentType: 'image/png',
      data: 'AAAA',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    expect(saved?.avatarUpdatedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(await repo.findPlayerAvatar('p1')).toEqual({
      playerId: 'p1',
      contentType: 'image/png',
      data: 'AAAA',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })

    // Overwriting replaces bytes and timestamp without disturbing other columns.
    const overwritten = await repo.savePlayerAvatar({
      playerId: 'p1',
      contentType: 'image/jpeg',
      data: 'CCCC',
      updatedAt: '2026-01-01T00:00:01.000Z',
    })
    expect(overwritten?.avatarUpdatedAt).toBe('2026-01-01T00:00:01.000Z')
    expect(overwritten?.name).toBe('Alice Display')
    expect(overwritten?.bio).toBe('Keep me')
    expect(overwritten?.email).toBe('alice@example.com')
    expect(await repo.findPlayerAvatar('p1')).toEqual({
      playerId: 'p1',
      contentType: 'image/jpeg',
      data: 'CCCC',
      updatedAt: '2026-01-01T00:00:01.000Z',
    })

    // Unrelated updatePlayer keeps avatar_updated_at intact.
    const renamed = await repo.updatePlayer('p1', { bio: 'Updated bio' })
    expect(renamed?.avatarUpdatedAt).toBe('2026-01-01T00:00:01.000Z')
    expect(renamed?.name).toBe('Alice Display')

    expect([...(await repo.playerUsernames())]).toEqual([['p1', 'Alice']])
    expect([...(await repo.playerUsernames(['p1', 'p1', 'missing']))]).toEqual([['p1', 'Alice']])
    expect((await repo.playerUsernames([])).size).toBe(0)

    const cleared = await repo.deletePlayerAvatar('p1')
    expect(cleared?.avatarUpdatedAt).toBeNull()
    expect(await repo.findPlayerAvatar('p1')).toBeUndefined()

    await repo.savePlayerAvatar({
      playerId: 'p1',
      contentType: 'image/png',
      data: 'BBBB',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })
    await adapter.db.prepare('PRAGMA foreign_keys = OFF').run()
    expect(await repo.deletePlayer('p1')).toBe(true)
    expect(await repo.findPlayerAvatar('p1')).toBeUndefined()
  })

  it('renames atomically, rejects case-insensitive conflicts, and bumps highscore_generation once', async () => {
    await repo.createPlayer({
      id: 'p1',
      username: 'Alice',
      email: null,
      passwordHash: 'hash',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    await repo.createPlayer({
      id: 'p2',
      username: 'Bob',
      email: null,
      passwordHash: 'hash',
      createdAt: '2026-01-01T00:00:00.000Z',
    })

    const before = await adapter.db
      .prepare(`SELECT version FROM highscore_generation WHERE id = 1`)
      .first<{ version: number }>()
    expect(await repo.renamePlayer('p1', 'bob')).toEqual({ status: 'conflict' })
    expect(await repo.renamePlayer('missing', 'Ghost')).toEqual({ status: 'not-found' })

    const caseFix = await repo.renamePlayer('p1', 'alice')
    expect(caseFix.status).toBe('ok')
    if (caseFix.status === 'ok') expect(caseFix.player.username).toBe('alice')

    const after = await adapter.db
      .prepare(`SELECT version FROM highscore_generation WHERE id = 1`)
      .first<{ version: number }>()
    expect(after?.version).toBe((before?.version ?? 0) + 1)
  })

  it('keeps a name a rename or an admin edit gave up, until its owner is deleted', async () => {
    const account = (id: string, username: string): StoredPlayer => ({
      id, username, email: null, passwordHash: 'hash', createdAt: '2026-01-01T00:00:00.000Z',
    })
    await repo.createPlayer(account('p1', 'Alice'))
    await repo.createPlayer(account('p2', 'Bob'))

    expect((await repo.renamePlayer('p1', 'Carol')).status).toBe('ok')
    expect(await repo.isUsernameReserved('ALICE')).toBe(true)
    expect(await repo.isUsernameReserved('alice', 'p1')).toBe(false)
    expect(await repo.renamePlayer('p2', 'Alice')).toEqual({ status: 'conflict' })
    // A refused rename gives nothing up
    expect(await repo.isUsernameReserved('Bob')).toBe(false)

    await repo.updatePlayer('p2', { username: 'Robert' })
    expect(await repo.isUsernameReserved('bob')).toBe(true)
    expect((await repo.renamePlayer('p1', 'Alice')).status).toBe('ok')

    expect(await repo.deletePlayer('p2')).toBe(true)
    expect(await repo.isUsernameReserved('Bob')).toBe(false)
  })

  it('ends sessions only when asked to', async () => {
    await repo.createPlayer({
      id: 'p1', username: 'Alice', email: null, passwordHash: 'old', createdAt: '2026-01-01T00:00:00.000Z',
    })
    await repo.updatePlayerPassword('p1', 'upgraded')
    expect((await repo.findPlayerById('p1'))?.sessionVersion).toBe(0)
    await repo.updatePlayerPassword('p1', 'changed', { endSessions: true })
    expect((await repo.findPlayerById('p1'))?.sessionVersion).toBe(1)
  })

  it('chunks playerUsernames queries past 80 IDs', async () => {
    const ids: string[] = []
    for (let i = 0; i < 85; i++) {
      const id = `bulk-${i}`
      ids.push(id)
      await repo.createPlayer({
        id,
        username: `User${i}`,
        email: null,
        passwordHash: 'hash',
        createdAt: '2026-01-01T00:00:00.000Z',
      })
    }
    const map = await repo.playerUsernames(ids)
    expect(map.size).toBe(85)
    expect(map.get('bulk-0')).toBe('User0')
    expect(map.get('bulk-84')).toBe('User84')
  })

  it('matches usernames with Unicode case, like the JSON repository', async () => {
    await repo.createPlayer({
      id: 'u-ase',
      username: 'Åse',
      email: null,
      passwordHash: 'hash',
      createdAt: '2020-01-01T00:00:00.000Z',
    })

    // SQLite's NOCASE would miss these; JavaScript's toLowerCase does not.
    expect((await repo.findPlayerByUsername('åse'))?.id).toBe('u-ase')
    expect((await repo.findPlayerByUsername('ÅSE'))?.id).toBe('u-ase')

    await repo.updatePlayer('u-ase', { username: 'Ändring' })
    expect((await repo.findPlayerByUsername('ändring'))?.id).toBe('u-ase')
    expect(await repo.findPlayerByUsername('Åse')).toBeUndefined()
  })

  it('saves a game and inserts exactly one revision for a new game', async () => {
    const game = fixtureGame()
    const revision = createGameRevision(undefined, game, ACTOR, '2020-01-01T00:00:00.000Z', 'Game created')

    expect(await repo.saveGameWithRevision(game, revision, null)).toBe(true)
    // The id is the primary key: a second insert loses.
    expect(await repo.saveGameWithRevision(game, revision, null)).toBe(false)

    expect((await repo.findGame(game.id))?.rev).toBe(0)
    expect((await repo.listGameRevisions(game.id)).map((entry) => entry.revision)).toEqual([0])
    expect((await repo.findGameRevision(game.id, 0))?.publicDescription).toBe('Game created')
  })

  it('lists revision metadata without the state snapshot', async () => {
    const game = fixtureGame()
    const baseline = createGameRevision(undefined, game, ACTOR, '2020-01-01T00:00:00.000Z', 'Game created')
    await repo.saveGameWithRevision(game, baseline, null)

    const prepare = vi.spyOn(adapter.db, 'prepare')
    const metadata = await repo.listGameRevisionSummaries(game.id)
    const sql = prepare.mock.calls.map(([query]) => query).join('\n')
    const [full] = await repo.listGameRevisions(game.id)

    // The history route renders the same fields it always did, minus the
    // snapshot, which is what tipped the Worker over its limit.
    expect(metadata).toHaveLength(1)
    expect(metadata[0]?.revision).toBe(full?.revision)
    expect(metadata[0]?.publicDescription).toBe(full?.publicDescription)
    expect(metadata[0]?.privateDescriptions).toEqual(full?.privateDescriptions)
    expect(metadata[0]?.logIds).toEqual(full?.logIds)
    expect(metadata[0]).not.toHaveProperty('state')

    // The regression guard: the summary query must not select the column at
    // all. A `state` key would be easy to drop in the mapper while the query
    // still read and parsed every snapshot.
    expect(sql).toMatch(/FROM game_revision/)
    expect(sql).not.toMatch(/\bstate\b/)
  })

  it('reads only the D1 revision column for a game marker', async () => {
    const game = fixtureGame()
    await repo.saveGame(game)
    const prepare = vi.spyOn(adapter.db, 'prepare')
    expect(await repo.findGameRevisionCounter(game.id)).toBe(game.rev)
    expect(await repo.findGameRevisionCounter('missing')).toBeUndefined()
    expect(prepare.mock.calls.map(([query]) => query)).toEqual([
      'SELECT rev FROM game WHERE id = ?',
      'SELECT rev FROM game WHERE id = ?',
    ])
  })

  it('refuses a compare-and-set write from a stale revision', async () => {
    const game = fixtureGame()
    const baseline = createGameRevision(undefined, game, ACTOR, '2020-01-01T00:00:00.000Z', 'Game created')
    await repo.saveGameWithRevision(game, baseline, null)

    const next = { ...game, rev: 1 }
    const nextRevision = createGameRevision(game, next, ACTOR, '2020-01-01T00:01:00.000Z', 'Next')

    expect(await repo.saveGameWithRevision(next, nextRevision, 7)).toBe(false)
    expect((await repo.findGame(game.id))?.rev).toBe(0)
    expect(await repo.listGameRevisions(game.id)).toHaveLength(1)

    expect(await repo.saveGameWithRevision(next, nextRevision, 0)).toBe(true)
    expect((await repo.findGame(game.id))?.rev).toBe(1)
    expect((await repo.listGameRevisions(game.id)).map((entry) => entry.revision)).toEqual([0, 1])
  })

  it('saves a non-revisioned game only while the live revision is unchanged', async () => {
    const game = fixtureGame()
    await repo.saveGame(game)

    expect(await repo.saveGameIfRevision({ ...game, rev: 1 }, 0)).toBe(true)
    expect((await repo.findGame(game.id))?.rev).toBe(1)
    expect(await repo.saveGameIfRevision({ ...game, rev: 2 }, 0)).toBe(false)
    expect((await repo.findGame(game.id))?.rev).toBe(1)
  })

  it('creates at most one revision baseline and refuses once the game moved', async () => {
    const game = fixtureGame()
    const baseline = createGameRevision(undefined, game, ACTOR, '2020-01-01T00:00:00.000Z', 'History starts here')

    expect(await repo.ensureGameRevision(baseline, 0)).toBe(false)

    await repo.saveGame(game)
    expect(await repo.hasGameRevision(game.id, 0)).toBe(false)
    expect(await repo.ensureGameRevision(baseline, 0)).toBe(true)
    expect(await repo.ensureGameRevision(baseline, 0)).toBe(true)
    expect(await repo.listGameRevisions(game.id)).toHaveLength(1)
    // Whether a revision is stored, without rebuilding it
    expect(await repo.hasGameRevision(game.id, 0)).toBe(true)
    expect(await repo.hasGameRevision(game.id, 1)).toBe(false)
    expect(await repo.hasGameRevision('another-game', 0)).toBe(false)

    expect(await repo.ensureGameRevision(baseline, 3)).toBe(false)
  })

  it('lists every game and deletes a game with its revisions', async () => {
    const game = fixtureGame()
    const baseline = createGameRevision(undefined, game, ACTOR, '2020-01-01T00:00:00.000Z', 'Game created')
    await repo.saveGameWithRevision(game, baseline, null)

    expect((await repo.allGames()).map((entry) => entry.id)).toEqual([game.id])
    expect(await repo.deleteGame(game.id)).toBe(true)
    expect(await repo.findGame(game.id)).toBeUndefined()
    expect(await repo.listGameRevisions(game.id)).toEqual([])
    expect(await repo.deleteGame('missing')).toBe(false)
  })

  it('separates lobby chat from a game and keeps insertion order', async () => {
    const message = (id: string, gameId: string | null, at: string): ChatMessage => ({
      id,
      gameId,
      username: 'Alice',
      message: id,
      createdAt: at,
      kind: 'chat',
      turnNumber: null,
      phase: null,
    })
    await repo.appendChat(message('l1', null, '2020-01-01T00:00:00.000Z'))
    await repo.appendChat(message('l2', null, '2020-01-01T00:00:01.000Z'))
    await repo.appendChat(message('g1', 'game-1', '2020-01-01T00:00:00.000Z'))
    await repo.appendChat(message('g2', 'game-1', '2020-01-01T00:00:00.000Z'))

    expect((await repo.chatFor(null)).map((entry) => entry.id)).toEqual(['l1', 'l2'])
    // Identical timestamps fall back to insertion order.
    expect((await repo.chatFor('game-1')).map((entry) => entry.id)).toEqual(['g1', 'g2'])
  })

  it('holds game email until the player opens the game, with a clock as the fallback', async () => {
    const t = (ms: number): Date => new Date(Date.parse('2020-01-01T00:00:00.000Z') + ms)
    const claim = (game: string, player: string, at: Date): Promise<boolean> =>
      repo.claimGameEmail(game, player, 1000, at)

    // Never opened: the wait applies.
    expect(await claim('g1', 'p1', t(0))).toBe(true)
    expect(await claim('g1', 'p1', t(500))).toBe(false)
    expect(await claim('g1', 'p1', t(1001))).toBe(true)

    // Opened once, then emailed: held until the wait has run out.
    await repo.recordGameOpened('g1', 'p1', t(2000))
    expect(await claim('g1', 'p1', t(3000))).toBe(true)
    expect(await claim('g1', 'p1', t(3500))).toBe(false)
    expect(await claim('g1', 'p1', t(4001))).toBe(true)

    // A visit re-arms exactly one more email. A visit made while the player was
    // already armed is not stored, so it cannot re-arm after the next email.
    await repo.recordGameOpened('g1', 'p1', t(900_001))
    await repo.recordGameOpened('g1', 'p1', t(900_002))
    expect(await claim('g1', 'p1', t(900_003))).toBe(true)
    expect(await claim('g1', 'p1', t(900_004))).toBe(false)

    // Per player and per game.
    await repo.recordGameOpened('g2', 'p1', t(900_005))
    expect(await claim('g1', 'p1', t(900_006))).toBe(false)
    expect(await claim('g1', 'p2', t(900_006))).toBe(true)

    // A visit before the very first email does not hold that email back.
    await repo.recordGameOpened('g3', 'p1', t(0))
    expect(await claim('g3', 'p1', t(1))).toBe(true)
    expect(await claim('g3', 'p1', t(2))).toBe(false)

    // A stamp in the future suppresses, far or near.
    expect(await claim('g4', 'p1', t(0))).toBe(true)
    expect(await claim('g4', 'p1', t(-5000))).toBe(false)
  })

  it('lets only one of two concurrent callers claim the game email', async () => {
    const now = new Date('2020-01-01T00:00:00.000Z')
    const claims = await Promise.all([
      repo.claimGameEmail('race', 'p', 60_000, now),
      repo.claimGameEmail('race', 'p', 60_000, now),
    ])
    expect(claims.filter(Boolean)).toHaveLength(1)
  })

  it('forgets the visit and email stamps when the game is deleted', async () => {
    const now = new Date('2020-01-01T00:00:00.000Z')
    await repo.recordGameOpened('gone', 'p', now)
    expect(await repo.claimGameEmail('gone', 'p', 1000, now)).toBe(true)
    await repo.deleteGame('gone')
    const rows = await adapter.db
      .prepare(`SELECT COUNT(*) AS n FROM game_mail WHERE game_id = ?`)
      .bind('gone')
      .first<{ n: number }>()
    expect(rows?.n).toBe(0)
  })

  it('reads highscore sources from both the old pbf table and new games', async () => {
    await adapter.db
      .prepare(
        `INSERT INTO pbf (id, active, winner, num_of_players, players)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        'old-1',
        0,
        'Alice',
        4,
        JSON.stringify([
          { username: 'Alice', civName: 'Greeks' },
          { username: 'Bob', civName: null },
        ]),
      )
      .run()

    const base = createGame({ name: 'Finished D1 game', numOfPlayers: 2, seed: 'finished:seed' })
    const first = joinGame(base, { playerId: 'a', username: 'Alice', gameCreator: true })
    const second = first.ok ? joinGame(first.value, { playerId: 'b', username: 'Bob' }) : undefined
    if (second === undefined || !second.ok) throw new Error('fixture join failed')
    await repo.saveGame({ ...second.value, active: false, winner: 'Bob' })

    const summaries = await repo.finishedGamesForHighscore()
    expect(summaries).toHaveLength(2)
    expect(summaries.find((entry) => entry.winner === 'Alice')?.numOfPlayers).toBe(4)
    // The seat order is shuffled when the game fills up, so only the set of players is checked.
    expect(summaries.find((entry) => entry.winner === 'Bob')?.players.map((p) => p.username).sort()).toEqual([
      'Alice',
      'Bob',
    ])
    // An unfinished game is not a highscore source.
    const running = fixtureGame('Still running')
    await repo.saveGame(running)
    expect(await repo.finishedGamesForHighscore()).toHaveLength(2)
  })

  it('persists the complete highscore cache and refreshes it after a finish or deletion', async () => {
    await adapter.db.prepare(`INSERT INTO pbf_doc (pbf_id, seq, chunk) VALUES (?, 0, ?)`)
      .bind('archived', JSON.stringify({ privateLog: 'secret-private-log', items: ['secret-hand-card'], techsChosen: ['secret-unrevealed-tech'] })).run()
    await repo.createPlayer({ id: 'a', username: 'Alice', email: null, passwordHash: '', createdAt: '' })
    await repo.createPlayer({ id: 'b', username: 'Bob', email: null, passwordHash: '', createdAt: '' })
    const base = fixtureGame('Cached highscore')
    const first = joinGame(base, { playerId: 'a', username: 'Alice', gameCreator: true })
    const second = first.ok ? joinGame(first.value, { playerId: 'b', username: 'Bob' }) : undefined
    if (second === undefined || !second.ok) throw new Error('fixture join failed')
    const running = second.value
    await repo.saveGame(running)
    expect((await repo.cachedHighscore()).players.totalNumberOfGames).toBe(0)
    const initial = await adapter.db.prepare(`SELECT response FROM highscore_cache WHERE key = 'all'`).first<{ response: string }>()
    expect(initial).not.toBeNull()
    await repo.createPlayer({ id: 'c', username: 'Carol', email: null, passwordHash: '', createdAt: '' })
    expect((await repo.cachedHighscore()).players.totalNumberOfPlayers).toBe(3)

    const finished = { ...running, active: false, winner: 'Alice' }
    await repo.saveGame(finished)
    const updated = await repo.cachedHighscore()
    expect(updated.players.totalNumberOfGames).toBe(1)
    expect(updated.ratings?.find((entry) => entry.username === 'Alice')?.games).toBe(1)
    expect(JSON.stringify(updated)).not.toContain('privateLog')
    expect(JSON.stringify(updated)).not.toContain('techsChosen')
    expect(JSON.stringify(updated)).not.toContain('secret-private-log')
    expect(JSON.stringify(updated)).not.toContain('secret-hand-card')
    expect(JSON.stringify(updated)).not.toContain('secret-unrevealed-tech')
    expect(await repo.deleteGame(finished.id)).toBe(true)
    expect((await repo.cachedHighscore()).players.totalNumberOfGames).toBe(0)
  })

  it('does not leak a stored hidden hand to another viewer', async () => {
    const base = createGame({ name: 'Hidden', numOfPlayers: 2, seed: 'Hidden:seed' })
    const first = joinGame(base, { playerId: 'a', username: 'Alice', gameCreator: true })
    const second = first.ok ? joinGame(first.value, { playerId: 'b', username: 'Bob' }) : undefined
    if (second === undefined || !second.ok) throw new Error('fixture join failed')

    const secret = second.value.items[0]
    if (secret === undefined) throw new Error('fixture has no items')
    const withHand = {
      ...second.value,
      players: second.value.players.map((player, index) =>
        index === 0 ? { ...player, items: [secret] } : player,
      ),
    }

    const revision = createGameRevision(undefined, withHand, ACTOR, '2020-01-01T00:00:00.000Z', 'Hand')
    await repo.saveGameWithRevision(withHand, revision, null)
    const stored = await repo.findGame(withHand.id)
    expect(stored).toBeDefined()

    const bob = withHand.players[1]
    if (stored === undefined || bob === undefined) throw new Error('fixture is incomplete')
    const bobView = JSON.stringify(toPlayerView(stored, bob.playerId))
    expect(bobView).not.toContain(itemName(secret))
  })
})

describe('D1Repository through the API', () => {
  let adapter: D1Adapter
  let app: App
  let repo: D1Repository

  beforeEach(async () => {
    adapter = await createD1Adapter(schema)
    repo = new D1Repository(adapter.db)
    app = createApp({
      repo,
      tokenSecret: 'test-secret',
      logger: false,
    })
  })

  afterEach(() => {
    adapter.close()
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
    return (await response.json<{ token: string }>()).token
  }

  it('keeps archived private material out of the public cached response', async () => {
    await register('Alice')
    await adapter.db.prepare(`INSERT INTO pbf_doc (pbf_id, seq, chunk) VALUES ('old', 0, ?)`)
      .bind(JSON.stringify({ privateLog: 'private-log-sentinel', items: ['hand-sentinel'], techsChosen: ['hidden-tech-sentinel'] })).run()
    const first = await inject(app, { url: '/api/highscore' })
    const second = await inject(app, { url: '/api/highscore' })
    expect(first.status).toBe(200)
    expect(second.body).toBe(first.body)
    for (const secret of ['private-log-sentinel', 'hand-sentinel', 'hidden-tech-sentinel']) {
      expect(first.body).not.toContain(secret)
    }
  })

  it('serves registration, a game, its revision history and chat', async () => {
    const token = await register('d1-owner')

    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(token),
      payload: { name: 'D1 game', numOfPlayers: 2 },
    })
    expect(created.status).toBe(201)
    const gameId = (await created.json<{ id: string }>()).id

    const read = await inject(app, { url: `/api/games/${gameId}`, headers: bearer(token) })
    expect(read.status).toBe(200)

    const history = await inject(app, {
      url: `/api/games/${gameId}/revisions`,
      headers: bearer(token),
    })
    expect(history.status).toBe(200)
    const revisions = await history.json<GameRevision[]>()
    expect(revisions.map((entry) => entry.revision)).toEqual([0])

    const chat = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(token),
      payload: { message: 'hello D1' },
    })
    expect(chat.status).toBe(201)
    expect((await repo.chatFor(gameId)).map((entry) => entry.message)).toContain('hello D1')

    expect((await inject(app, { url: '/api/highscore' })).status).toBe(200)

    const deleted = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(token),
    })
    expect(deleted.status).toBe(204)
    expect((await inject(app, { url: `/api/games/${gameId}` })).status).toBe(404)
  })
})
