/**
 * Email notifications (issue #30). Ports of Java's `SendEmail` call sites:
 * `PlayerAction.endTurn`, `GameAction.{joinGame,endGame,deleteGame,addChat}` and
 * `TurnAction.update*`.
 *
 * Every test drives the app through `app.request` with a fake mailer, so no
 * provider is ever contacted.
 */

import type { GameState } from '@civ/engine'
import { activeTurnStatus } from '@civ/engine'
import type { App } from '../src/app.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestApp } from '../src/app.js'
import { MailError } from '../src/mail.js'
import type { Mailer, OutgoingEmail } from '../src/mail.js'
import {
  IN_GAME_COOLDOWN_MS,
  createNotifications,
} from '../src/notifications.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import type { InjectResponse } from './helpers.js'
import { inject, bearer } from './helpers.js'

class FakeMailer implements Mailer {
  readonly sent: OutgoingEmail[] = []
  fail = false
  attempts = 0

  async send(email: OutgoingEmail): Promise<void> {
    this.attempts += 1
    if (this.fail) throw new Error('provider is down')
    this.sent.push(email)
  }

  subjects(subject: string): OutgoingEmail[] {
    return this.sent.filter((mail) => mail.subject === subject)
  }
}

let app: App
let repo: JsonFileRepository
let mailer: FakeMailer
let now: Date

beforeEach(async () => {
  mailer = new FakeMailer()
  now = new Date('2026-09-19T12:00:00.000Z')
  const created = await createTestApp({
    mailer,
    appOrigin: 'https://playciv.app',
    now: () => now,
  })
  app = created.app
  repo = created.repo
})

async function register(username: string): Promise<{ token: string; id: string }> {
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
  const body = (await response.json()) as { token: string; player: { id: string } }
  return { token: body.token, id: body.player.id }
}

async function createGame(token: string, name: string, numOfPlayers = 3): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/games',
    headers: bearer(token),
    payload: { name, numOfPlayers },
  })
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

async function join(token: string, gameId: string): Promise<void> {
  const response = await inject(app, {
    method: 'POST',
    url: `/api/games/${gameId}/join`,
    headers: bearer(token),
    payload: {},
  })
  expect(response.status).toBe(200)
}

async function loadGame(gameId: string): Promise<GameState> {
  const state = await repo.findGame(gameId)
  if (state === undefined) throw new Error(`game ${gameId} not found`)
  return state
}

/**
 * A started two-player game: the creator plus one joiner. `starter` is always
 * the creator's own credentials (several tests need the actual creator, e.g.
 * to end or delete the game), which is independent of who holds the turn.
 * `holder` is the player who holds the turn (the first seat, whoever that is) and
 * `waitingPlayer` the other one, who is next once the holder has finished a phase.
 */
async function startedGame(
  name: string,
): Promise<{
  gameId: string
  starter: { token: string; id: string }
  holder: { token: string; id: string }
  waiting: string
  waitingPlayer: { token: string; id: string }
}> {
  const creator = await register(`${name}-a`)
  const gameId = await createGame(creator.token, name, 2)
  const other = await register(`${name}-b`)
  await join(other.token, gameId)

  const state = await loadGame(gameId)
  const holderId = activeTurnStatus(state)?.playerId
  const waitingPlayerState = state.players.find((player) => player.playerId !== holderId)
  if (waitingPlayerState === undefined) throw new Error('no waiting player')
  const waitingPlayer = waitingPlayerState.playerId === creator.id ? creator : other
  const holder = waitingPlayer === creator ? other : creator

  // Joining mailed the creator, which holds further mail until they open the game.
  now = new Date(now.getTime() + 1000)
  await repo.recordGameOpened(gameId, creator.id, now)
  now = new Date(now.getTime() + 1000)

  return { gameId, starter: creator, holder, waiting: waitingPlayerState.username, waitingPlayer }
}

/** The player who holds the turn marks the start of turn done, which hands the turn on. */
const finishStartOfTurn = (gameId: string, token: string): Promise<InjectResponse> =>
  inject(app, {
    method: 'POST',
    url: `/api/games/${gameId}/turns/done`,
    headers: bearer(token),
    payload: { phase: 'SOT' },
  })

describe('your turn', () => {
  it('emails the new turn holder with the subject, phase and link when the holder finishes a phase', async () => {
    const { gameId, holder, waiting } = await startedGame('turn')
    mailer.sent.length = 0

    const response = await finishStartOfTurn(gameId, holder.token)
    expect(response.status).toBe(200)

    expect(mailer.sent).toHaveLength(1)
    const mail = mailer.sent[0]
    expect(mail?.to).toBe(`${waiting}@example.com`)
    expect(mail?.subject).toBe('It is your turn')
    expect(mail?.text).toContain('It is your turn: start of turn, turn 1 in turn.')
    expect(mail?.text).toContain(`https://playciv.app/game/${gameId}`)
    // Issue #30 puts the unsubscribe link on every mail, including this one.
    expect(mail?.text).toContain('/api/admin/email/notification/')
  })

  it('sends nothing when the turn holder stays the same', async () => {
    const { gameId, waitingPlayer } = await startedGame('same-holder')
    mailer.sent.length = 0

    // The player who is not the holder finishes first: the holder is still the holder
    const response = await finishStartOfTurn(gameId, waitingPlayer.token)
    expect(response.status).toBe(200)
    expect(mailer.sent).toHaveLength(0)
  })

  it('a failing provider never fails the turn', async () => {
    const { gameId, holder } = await startedGame('broken')
    mailer.sent.length = 0
    mailer.fail = true

    const response = await finishStartOfTurn(gameId, holder.token)
    expect(response.status).toBe(200)
    mailer.fail = false
  })
})

describe('join, end and delete', () => {
  it('emails the other players when someone joins', async () => {
    const creator = await register('join-mail-a')
    const gameId = await createGame(creator.token, 'join mail', 3)
    mailer.sent.length = 0

    const other = await register('join-mail-b')
    await join(other.token, gameId)

    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]?.to).toBe('join-mail-a@example.com')
    expect(mailer.sent[0]?.subject).toBe('Game update')
    expect(mailer.sent[0]?.text).toContain('join-mail-b joined join mail.')
  })

  it('emails every player when the game ends', async () => {
    const { gameId, starter } = await startedGame('ended')
    mailer.sent.length = 0

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/end`,
      headers: bearer(starter.token),
      payload: {},
    })
    expect(response.status).toBe(200)

    const ended = mailer.subjects('Game ended')
    expect(ended).toHaveLength(2)
    expect(ended.map((mail) => mail.to).sort()).toEqual([
      'ended-a@example.com',
      'ended-b@example.com',
    ])
    expect(ended[0]?.text).toContain('ended has ended. I hope you enjoyed playing.')
  })

  it('emails every player when the game is deleted', async () => {
    const { gameId, starter } = await startedGame('deleted')
    mailer.sent.length = 0

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(starter.token),
      payload: {},
    })
    expect(response.status).toBe(204)
    expect(mailer.subjects('Game deleted')).toHaveLength(2)
  })
})

describe('chat', () => {
  it('emails the other players, once until the player opens the game or 24 hours pass', async () => {
    const creator = await register('chat-a')
    const gameId = await createGame(creator.token, 'chat mail', 3)
    const other = await register('chat-b')
    await join(other.token, gameId)
    mailer.sent.length = 0

    const post = (message: string) =>
      inject(app, {
        method: 'POST',
        url: `/api/games/${gameId}/chat`,
        headers: bearer(creator.token),
        payload: { message },
      })

    await post('first message')
    expect(mailer.subjects('New Chat')).toHaveLength(1)
    expect(mailer.subjects('New Chat')[0]?.to).toBe('chat-b@example.com')
    expect(mailer.subjects('New Chat')[0]?.text).toContain('first message')

    // Held for 24 hours, then one more goes out even if the game stays closed.
    await post('second message')
    now = new Date(now.getTime() + IN_GAME_COOLDOWN_MS - 60_000)
    await post('third message')
    expect(mailer.subjects('New Chat')).toHaveLength(1)
    now = new Date(now.getTime() + 120_000)
    await post('third and a half')
    expect(mailer.subjects('New Chat')).toHaveLength(2)

    now = new Date(now.getTime() + 1000)
    await repo.recordGameOpened(gameId, other.id, now)
    now = new Date(now.getTime() + 1000)
    await post('fourth message')
    expect(mailer.subjects('New Chat')).toHaveLength(3)
  })

  it('excludes the author by player id even when the game keeps an old username', async () => {
    const creator = await register('rename-a')
    const gameId = await createGame(creator.token, 'rename mail', 3)
    const other = await register('rename-b')
    await join(other.token, gameId)

    // An admin renames the account; the Playerhand inside the game keeps the
    // name it was created with. Excluding by username would now mail the author
    // their own message.
    const state = await loadGame(gameId)
    await repo.saveGame({
      ...state,
      players: state.players.map((player) =>
        player.playerId === creator.id ? { ...player, username: 'old-name' } : player,
      ),
    })
    mailer.sent.length = 0

    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(creator.token),
      payload: { message: 'hello' },
    })

    const mails = mailer.subjects('New Chat')
    expect(mails).toHaveLength(1)
    expect(mails[0]?.to).toBe('rename-b@example.com')
  })
})

describe('posted orders', () => {
  it('emails the others like a chat message and excludes the author', async () => {
    const creator = await register('phase-a')
    // Two seats, so the second join starts the game: a game that has not started takes no orders
    const gameId = await createGame(creator.token, 'phase mail', 2)
    const other = await register('phase-b')
    await join(other.token, gameId)
    mailer.sent.length = 0

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/order`,
      headers: bearer(creator.token),
      payload: { phase: 'SOT', turnNumber: 1, markdown: 'build a temple' },
    })
    expect(response.status).toBe(200)

    const mails = mailer.subjects('New Chat')
    expect(mails).toHaveLength(1)
    expect(mails[0]?.to).toBe('phase-b@example.com')
    expect(mails[0]?.text).toContain('phase-a wrote in the chat: build a temple.')
    // The unsubscribe link is the recipient's, not the author's
    expect(mails[0]?.text).toContain(`/api/admin/email/notification/${other.id}/stop`)
    // The old per-phase mails are gone with the old Turn orders panel
    expect(mailer.sent.map((mail) => mail.subject).filter((subject) => subject.endsWith(' updated'))).toEqual([])
  })
})

describe('unsubscribe', () => {
  it('stops every notification once the stop link is followed', async () => {
    const { gameId, holder, waiting } = await startedGame('unsub')
    const state = await loadGame(gameId)
    const waitingPlayer = state.players.find((player) => player.username === waiting)
    if (waitingPlayer === undefined) throw new Error('no waiting player')

    // No Authorization header: the link in a mail cannot carry a token.
    const stop = await inject(app, {
      method: 'GET',
      url: `/api/admin/email/notification/${waitingPlayer.playerId}/stop`,
    })
    expect(stop.status).toBe(200)
    expect(stop.body).toContain('no longer get anymore emails')

    mailer.sent.length = 0
    await finishStartOfTurn(gameId, holder.token)
    expect(mailer.sent).toHaveLength(0)

    const start = await inject(app, {
      method: 'GET',
      url: `/api/admin/email/notification/${waitingPlayer.playerId}/start`,
    })
    expect(start.status).toBe(200)
    expect((await repo.findPlayerById(waitingPlayer.playerId))?.disableEmail).toBe(false)
  })

  it('answers 400 for an unknown player', async () => {
    const response = await inject(app, {
      method: 'GET',
      url: '/api/admin/email/notification/does-not-exist/stop',
    })
    expect(response.status).toBe(400)
  })
})

describe('game creation', () => {
  it('sends no email to any account', async () => {
    const creator = await register('no-mail-a')
    // A second opted-in account proves the silence is not just "nobody had an
    // address": Java's new-game blast would have reached both.
    await register('no-mail-b')
    await createGame(creator.token, 'silent', 3)
    expect(mailer.sent).toHaveLength(0)
  })
})

describe('email cooldown', () => {
  it('claims a slot atomically: two concurrent claims, one winner', async () => {
    const at = new Date('2026-09-19T12:00:00.000Z')
    const [first, second] = await Promise.all([
      repo.claimGameEmail('game', 'player', IN_GAME_COOLDOWN_MS, at),
      repo.claimGameEmail('game', 'player', IN_GAME_COOLDOWN_MS, at),
    ])
    expect([first, second].filter(Boolean)).toHaveLength(1)
  })

  it('holds until the player opens the game or 24 hours pass', async () => {
    const at = new Date('2026-09-19T12:00:00.000Z')
    const wait = IN_GAME_COOLDOWN_MS
    expect(await repo.claimGameEmail('g', 'p', wait, at)).toBe(true)
    expect(await repo.claimGameEmail('g', 'p', wait, new Date(at.getTime() + wait - 1))).toBe(false)
    expect(await repo.claimGameEmail('g', 'p', wait, new Date(at.getTime() + wait + 1))).toBe(true)
    await repo.recordGameOpened('g', 'p', new Date(at.getTime() + wait + 2000))
    expect(await repo.claimGameEmail('g', 'p', wait, new Date(at.getTime() + wait + 3000))).toBe(true)
  })

  it('sends a single mail when two chat messages race for the same slot', async () => {
    const creator = await register('race-a')
    const gameId = await createGame(creator.token, 'race mail', 3)
    const other = await register('race-b')
    await join(other.token, gameId)
    mailer.sent.length = 0

    const game = await loadGame(gameId)
    const notifications = createNotifications({
      repo,
      mailer,
      appOrigin: 'https://playciv.app',
      now: () => now,
    })
    await Promise.all([
      notifications.chatPosted(game, creator.id, 'race-a', 'one'),
      notifications.chatPosted(game, creator.id, 'race-a', 'two'),
    ])

    expect(mailer.subjects('New Chat')).toHaveLength(1)
  })
})

describe('held until the game is opened (issue #217)', () => {
  const HOUR = 60 * 60 * 1000

  const chat = (token: string, gameId: string, message: string) =>
    inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/chat`,
      headers: bearer(token),
      payload: { message },
    })

  const open = async (token: string | undefined, gameId: string, route = ''): Promise<void> => {
    now = new Date(now.getTime() + 1000)
    const response = await inject(app, {
      method: 'GET',
      url: `/api/games/${gameId}${route}`,
      ...(token === undefined ? {} : { headers: bearer(token) }),
    })
    expect(response.status).toBe(200)
  }

  /** Two players and a chat; the reader has opened the game once. */
  async function openedGame(name: string) {
    const writer = await register(`${name}-w`)
    const gameId = await createGame(writer.token, name, 3)
    const reader = await register(`${name}-r`)
    await join(reader.token, gameId)
    await open(reader.token, gameId)
    mailer.sent.length = 0
    return { writer, reader, gameId }
  }

  it('gives ten chat messages in a row one email, however long the reader stays away', async () => {
    const { writer, gameId } = await openedGame('burst')
    for (let index = 0; index < 10; index += 1) {
      now = new Date(now.getTime() + HOUR)
      await chat(writer.token, gameId, `message ${index}`)
    }
    expect(mailer.subjects('New Chat')).toHaveLength(1)
  })

  it('does not count an auto-refresh poll as opening the game', async () => {
    const { writer, reader, gameId } = await openedGame('poll')
    await chat(writer.token, gameId, 'one')
    expect(mailer.subjects('New Chat')).toHaveLength(1)

    await open(reader.token, gameId, '?background=1')
    await chat(writer.token, gameId, 'two')
    expect(mailer.subjects('New Chat')).toHaveLength(1)

    await open(reader.token, gameId)
    await chat(writer.token, gameId, 'three')
    expect(mailer.subjects('New Chat')).toHaveLength(2)
  })

  it('sends one new email after the reader opens the game', async () => {
    const { writer, reader, gameId } = await openedGame('rearm')
    await chat(writer.token, gameId, 'one')
    await chat(writer.token, gameId, 'two')
    expect(mailer.subjects('New Chat')).toHaveLength(1)

    await open(reader.token, gameId)
    await chat(writer.token, gameId, 'three')
    await chat(writer.token, gameId, 'four')
    expect(mailer.subjects('New Chat')).toHaveLength(2)
    expect(mailer.subjects('New Chat')[1]?.text).toContain('three')
  })

  it('counts the state endpoint as opening the game too', async () => {
    const { writer, reader, gameId } = await openedGame('state')
    await chat(writer.token, gameId, 'one')
    await open(reader.token, gameId, '/state')
    await chat(writer.token, gameId, 'two')
    expect(mailer.subjects('New Chat')).toHaveLength(2)
  })

  it('holds chat, orders, your turn and joins behind the same single email', async () => {
    const creator = await register('shared-a')
    const gameId = await createGame(creator.token, 'shared', 2)
    const other = await register('shared-b')
    await join(other.token, gameId)
    // The creator was mailed by the join; both players then open the game.
    await open(creator.token, gameId)
    await open(other.token, gameId)
    mailer.sent.length = 0

    const onTurn = activeTurnStatus(await loadGame(gameId))
    const [mover, waiter] = onTurn?.playerId === creator.id ? [creator, other] : [other, creator]

    await chat(mover.token, gameId, 'hello')
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/order`,
      headers: bearer(mover.token),
      payload: { phase: 'SOT', turnNumber: 1, markdown: 'build' },
    })
    await finishStartOfTurn(gameId, mover.token)
    const toWaiter = (): string[] =>
      mailer.sent
        .filter((mail) => mail.to === `${waiter === creator ? 'shared-a' : 'shared-b'}@example.com`)
        .map((mail) => mail.subject)
    expect(toWaiter()).toEqual(['New Chat'])

    await open(waiter.token, gameId)
    // The waiter finishes the start of turn, and then the mover trade: the turn comes back to the waiter
    await finishStartOfTurn(gameId, waiter.token)
    await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/turns/done`,
      headers: bearer(mover.token),
      payload: { phase: 'TRADE' },
    })
    // The waiter opened the game, so the turn that came back to them mails once.
    expect(toWaiter()).toEqual(['New Chat', 'It is your turn'])
  })

  it('holds the join email until the creator opens the game', async () => {
    const creator = await register('joinhold-a')
    const gameId = await createGame(creator.token, 'join hold', 4)
    await open(creator.token, gameId)
    mailer.sent.length = 0

    now = new Date(now.getTime() + 1000)
    const second = await register('joinhold-b')
    await join(second.token, gameId)
    const third = await register('joinhold-c')
    await join(third.token, gameId)
    const toCreator = (): OutgoingEmail[] =>
      mailer.subjects('Game update').filter((mail) => mail.to === 'joinhold-a@example.com')
    expect(toCreator()).toHaveLength(1)

    await open(creator.token, gameId)
    const fourth = await register('joinhold-d')
    await join(fourth.token, gameId)
    expect(toCreator()).toHaveLength(2)
  })

  it('does not let a visit to one game re-arm the mail of another', async () => {
    const writer = await register('twogames-w')
    const reader = await register('twogames-r')
    const first = await createGame(writer.token, 'game one', 3)
    const second = await createGame(writer.token, 'game two', 3)
    await join(reader.token, first)
    await join(reader.token, second)
    await open(reader.token, first)
    await open(reader.token, second)
    mailer.sent.length = 0

    await chat(writer.token, first, 'a')
    await chat(writer.token, second, 'b')
    expect(mailer.subjects('New Chat')).toHaveLength(2)

    await open(reader.token, first)
    await chat(writer.token, first, 'c')
    await chat(writer.token, second, 'd')
    const texts = mailer.subjects('New Chat').map((mail) => mail.text)
    expect(texts).toHaveLength(3)
    expect(texts[2]).toContain('c')
  })

  it('ignores anonymous viewers and accounts that are not in the game', async () => {
    const { writer, gameId } = await openedGame('outsider')
    const outsider = await register('outsider-x')
    await chat(writer.token, gameId, 'one')
    const recorded = vi.spyOn(repo, 'recordGameOpened')

    await open(undefined, gameId)
    await open(outsider.token, gameId)
    await open(outsider.token, gameId, '/state')
    await chat(writer.token, gameId, 'two')
    expect(mailer.subjects('New Chat')).toHaveLength(1)
    // The mail count alone cannot tell: nothing may be stored for them at all.
    expect(recorded).not.toHaveBeenCalled()
  })

  it('still sends the final game emails to a player who has not opened the game', async () => {
    const { writer, gameId } = await openedGame('final')
    await chat(writer.token, gameId, 'one')
    mailer.sent.length = 0

    const response = await inject(app, {
      method: 'POST',
      url: `/api/games/${gameId}/delete`,
      headers: bearer(writer.token),
      payload: {},
    })
    expect(response.status).toBe(204)
    expect(mailer.subjects('Game deleted')).toHaveLength(2)
  })

  it('stays silent for an unsubscribed player who opens the game', async () => {
    const { writer, reader, gameId } = await openedGame('quiet')
    await inject(app, { method: 'GET', url: `/api/admin/email/notification/${reader.id}/stop` })
    await open(reader.token, gameId)
    await chat(writer.token, gameId, 'hello')
    expect(mailer.sent).toHaveLength(0)
  })
})

describe('battle turn', () => {
  type Reply = {
    rev: number
    you: { battlehand: { id: string; attack: number; health: number }[] }
    battle: { arena: { id: string }[] }
  }

  async function post(token: string, url: string, payload: object = {}): Promise<Reply> {
    const response = await inject(app, { method: 'POST', url, headers: bearer(token), payload })
    expect(response.status).toBe(200)
    return (await response.json()) as Reply
  }

  /** Starts a battle; the starter attacks. The defender holds the first turn. */
  async function battle(name: string, opponent: 'player' | 'barbarians') {
    const creator = await register(`${name}-a`)
    const gameId = await createGame(creator.token, name, 2)
    const joiner = await register(`${name}-b`)
    await join(joiner.token, gameId)
    // Only the turn holder may draw, so that player attacks.
    const onTurn = activeTurnStatus(await loadGame(gameId))
    const starter = onTurn?.playerId === creator.id ? creator : joiner
    const waitingPlayer = starter === creator ? joiner : creator
    const mailOf = (who: { id: string }): string =>
      `${who.id === creator.id ? name + '-a' : name + '-b'}@example.com`
    await post(starter.token, `/api/games/${gameId}/draw/INFANTRY`)
    const drawn = await post(starter.token, `/api/games/${gameId}/battle/draw`, { numberOfUnits: 1 })
    const unit = drawn.you.battlehand[0]!
    // Joining mailed both players and used their one held game mail; opening the game re-arms it.
    now = new Date(now.getTime() + 1000)
    for (const who of [creator, joiner]) {
      await inject(app, { method: 'GET', url: `/api/games/${gameId}/state`, headers: bearer(who.token) })
    }
    mailer.sent.length = 0
    const initiated = await post(starter.token, `/api/games/${gameId}/battle/arena/initiate`, {
      opponentId: opponent === 'barbarians' ? 'barbarians' : waitingPlayer.id,
      rev: drawn.rev,
    })
    // Initiating a battle must not mail anyone.
    expect(mailer.sent).toHaveLength(0)
    return { gameId, starter, waitingPlayer, mailOf, unit, rev: initiated.rev, base: `/api/games/${gameId}/battle/arena` }
  }

  const battleMails = (): OutgoingEmail[] => mailer.subjects('Your battle turn')

  it('mails exactly the new turn holder, once, with no unit or hand data', async () => {
    const { gameId, rev, base, unit, waitingPlayer, starter, mailOf } = await battle('bt-one', 'player')

    // The defender holds the first turn and ends it, so the attacker is mailed.
    await post(waitingPlayer.token, `${base}/turn/end`, { rev })

    expect(mailer.sent).toHaveLength(1)
    const mail = mailer.sent[0]
    expect(mail?.to).toBe(mailOf(starter))
    expect(mail?.subject).toBe('Your battle turn')
    expect(mail?.text).toContain('It is your turn to play a unit in the battle arena in bt-one!')
    expect(mail?.text).toContain(`https://playciv.app/game/${gameId}`)
    expect(mail?.text).not.toContain(unit.id)
    expect(mail?.text.toLowerCase()).not.toContain('infantry')
    expect(mail?.text).not.toContain('battlehand')
  })

  it('holds battle mail: one per player until they open the game', async () => {
    const { gameId, starter, waitingPlayer, mailOf, rev, base } = await battle('bt-two', 'player')
    const first = await post(waitingPlayer.token, `${base}/turn/end`, { rev })
    const second = await post(starter.token, `${base}/turn/end`, { rev: first.rev })
    const third = await post(waitingPlayer.token, `${base}/turn/end`, { rev: second.rev })

    // The starter's second mail is held; it was never opened.
    expect(battleMails().map((mail) => mail.to)).toEqual([mailOf(starter), mailOf(waitingPlayer)])

    now = new Date(now.getTime() + 1000)
    await inject(app, {
      method: 'GET', url: `/api/games/${gameId}/state`,
      headers: bearer(starter.token),
    })
    const fourth = await post(starter.token, `${base}/turn/end`, { rev: third.rev })
    await post(waitingPlayer.token, `${base}/turn/end`, { rev: fourth.rev })
    expect(battleMails().map((mail) => mail.to)).toEqual([
      mailOf(starter),
      mailOf(waitingPlayer),
      mailOf(starter),
    ])
  })

  it('does not mail the presser when the turn lands on themselves', async () => {
    const { starter, rev, base } = await battle('bt-self', 'player')
    await post(starter.token, `${base}/turn/end`, { rev })
    expect(mailer.sent).toHaveLength(0)
  })

  it('sends nothing on initiate, place, move, kill, return or end', async () => {
    const { starter, waitingPlayer, unit, rev, base } = await battle('bt-quiet', 'player')
    const placed = await post(starter.token, `${base}/place`, {
      unitId: unit.id, side: 'attacker', position: 0,
      attack: unit.attack, health: unit.health, rev,
    })
    const arenaId = placed.battle.arena[0]!.id
    const moved = await post(starter.token, `${base}/${arenaId}/move`, { position: 1, rev: placed.rev })
    const killed = await post(waitingPlayer.token, `${base}/${arenaId}/kill`, { rev: moved.rev })
    const undone = await post(waitingPlayer.token, `${base}/${arenaId}/kill`, { rev: killed.rev })
    const returned = await post(starter.token, `${base}/${arenaId}/return`, { rev: undone.rev })
    await post(starter.token, `${base}/end`, { rev: returned.rev })
    expect(mailer.sent).toHaveLength(0)
  })

  it('sends nothing to an unsubscribed player', async () => {
    const { waitingPlayer, starter, rev, base } = await battle('bt-unsub', 'player')
    await inject(app, { method: 'GET', url: `/api/admin/email/notification/${starter.id}/stop` })
    await post(waitingPlayer.token, `${base}/turn/end`, { rev })
    expect(mailer.sent).toHaveLength(0)
  })

  it('sends nothing to a player without an address', async () => {
    const { waitingPlayer, starter, rev, base } = await battle('bt-blank', 'player')
    await repo.updatePlayer(starter.id, { email: '' })
    await post(waitingPlayer.token, `${base}/turn/end`, { rev })
    expect(mailer.sent).toHaveLength(0)
  })

  it('mails the player controlling the barbarians', async () => {
    const { starter, waitingPlayer, mailOf, rev, base } = await battle('bt-barb', 'barbarians')
    // Barbarians are the defender and hold the first turn. The attacker ends
    // their own turn twice: first to the attacker (no mail, presser), then back
    // to the barbarians, whose controller is the player to the left.
    const first = await post(starter.token, `${base}/turn/end`, { rev })
    expect(mailer.sent).toHaveLength(0)
    await post(starter.token, `${base}/turn/end`, { rev: first.rev })

    expect(battleMails()).toHaveLength(1)
    expect(battleMails()[0]?.to).toBe(mailOf(waitingPlayer))
  })

  it('a failing mailer does not fail the request', async () => {
    const { waitingPlayer, rev, base } = await battle('bt-fail', 'player')
    mailer.fail = true
    mailer.attempts = 0
    const response = await inject(app, {
      method: 'POST',
      url: `${base}/turn/end`,
      headers: bearer(waitingPlayer.token),
      payload: { rev },
    })
    expect(response.status).toBe(200)
    expect(mailer.attempts).toBe(1)
  })
})

describe('New-game notifications (issue #124)', () => {
  it('emails only enabled, non-unsubscribed, opted-in players except the creator for public games', async () => {
    const creator = await register('Creator')
    const optedIn = await register('OptedIn')
    await register('DefaultOff')
    const unsubscribed = await register('Unsubscribed')
    const disabled = await register('Disabled')
    const noEmail = await register('NoEmail')
    const malformedEmail = await register('MalformedEmail')

    await repo.updatePlayer(creator.id, { notifyNewGames: true })
    await repo.updatePlayer(optedIn.id, { notifyNewGames: true })
    await repo.updatePlayer(unsubscribed.id, { notifyNewGames: true, disableEmail: true })
    await repo.updatePlayer(disabled.id, { notifyNewGames: true, disabled: true })
    await repo.updatePlayer(noEmail.id, { notifyNewGames: true, email: null })
    await repo.updatePlayer(malformedEmail.id, { notifyNewGames: true, email: 'not-an-email' })

    const response = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(creator.token),
      payload: {
        name: 'Fresh Match',
        numOfPlayers: 4,
        houseRules: [{ title: 'No rushes', description: 'Wait until turn 3' }],
      },
    })
    expect(response.status).toBe(201)

    const mails = mailer.subjects('New game: Fresh Match')
    expect(mails).toHaveLength(1)
    const mail = mails[0]!
    expect(mail.to).toBe('OptedIn@example.com')
    expect(mail.text).toContain('Creator created a new 4-player game: Fresh Match.')
    expect(mail.text).toContain('House rules: No rushes.')
    expect(mail.text).toContain('https://playciv.app/')
    expect(mail.text).toContain('https://playciv.app/profile')
    expect(mail.text).toContain(`/api/admin/email/notification/${optedIn.id}/stop`)
  })

  it('does not email non-invited opted-in players for private games', async () => {
    const creator = await register('Creator')
    await register('Invited')
    const bystander = await register('Bystander')
    await repo.updatePlayer(bystander.id, { notifyNewGames: true })

    const response = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(creator.token),
      payload: {
        name: 'Secret Match',
        numOfPlayers: 2,
        invitedUsernames: ['Invited'],
      },
    })
    expect(response.status).toBe(201)

    expect(mailer.subjects('New game: Secret Match')).toHaveLength(0)
    expect(mailer.subjects('You are invited to Secret Match').map((m) => m.to)).toEqual([
      'Invited@example.com',
    ])
  })

  it('does not fail game creation when the mailer throws', async () => {
    const creator = await register('Creator')
    const optedIn = await register('OptedIn')
    await repo.updatePlayer(optedIn.id, { notifyNewGames: true })
    mailer.fail = true

    const response = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(creator.token),
      payload: { name: 'Still Created', numOfPlayers: 2 },
    })
    expect(response.status).toBe(201)
    expect(mailer.attempts).toBe(1)
  })

  it('uses sendBatch when the mailer supports batching', async () => {
    const batches: OutgoingEmail[][] = []
    const batchMailer: Mailer = {
      async send() {
        throw new Error('should use sendBatch')
      },
      async sendBatch(emails) {
        batches.push([...emails])
      },
    }
    const batched = await createTestApp({
      mailer: batchMailer,
      appOrigin: 'https://playciv.app',
      now: () => now,
    })
    const creatorResp = await inject(batched.app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'Maker', password: 'hemmelig', email: 'maker@example.com', securityAnswer: 'writing' },
    })
    const { token } = (await creatorResp.json()) as { token: string }
    for (const username of ['One', 'Two']) {
      const reg = await inject(batched.app, {
        method: 'POST',
        url: '/api/auth/register',
        payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
      })
      const body = (await reg.json()) as { player: { id: string } }
      await batched.repo.updatePlayer(body.player.id, { notifyNewGames: true })
    }

    const response = await inject(batched.app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(token),
      payload: { name: 'Batch Match', numOfPlayers: 3 },
    })
    expect(response.status).toBe(201)
    expect(batches).toHaveLength(1)
    expect(batches[0]!.map((m) => m.to).sort()).toEqual(['One@example.com', 'Two@example.com'])
  })

  it('logs incomplete batch outcome without failing game creation when sendBatch returns 429', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rateLimitedMailer: Mailer = {
      async send() {
        throw new Error('should use sendBatch')
      },
      async sendBatch() {
        throw new MailError('rate limited', 429, 'too many requests')
      },
    }
    const limited = await createTestApp({
      mailer: rateLimitedMailer,
      appOrigin: 'https://playciv.app',
      now: () => now,
    })
    const creatorResp = await inject(limited.app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'Maker', password: 'hemmelig', email: 'maker@example.com', securityAnswer: 'writing' },
    })
    const { token } = (await creatorResp.json()) as { token: string }
    const optedResp = await inject(limited.app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'Opted', password: 'hemmelig', email: 'opted@example.com', securityAnswer: 'writing' },
    })
    const opted = (await optedResp.json()) as { player: { id: string } }
    await limited.repo.updatePlayer(opted.player.id, { notifyNewGames: true })

    try {
      const response = await inject(limited.app, {
        method: 'POST',
        url: '/api/games',
        headers: bearer(token),
        payload: { name: 'Rate Limited Match', numOfPlayers: 2 },
      })
      expect(response.status).toBe(201)
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('incomplete'),
        expect.objectContaining({
          sent: 0,
          unsent: 1,
          stopReason: expect.stringContaining('429'),
        }),
      )
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('omits the House rules line when a public game has no house rules', async () => {
    const creator = await register('PlainCreator')
    const opted = await register('PlainOpted')
    await repo.updatePlayer(opted.id, { notifyNewGames: true })

    const response = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(creator.token),
      payload: { name: 'Plain Match', numOfPlayers: 2 },
    })
    expect(response.status).toBe(201)
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]!.text).not.toContain('House rules:')
  })

  it('caps new-game notifications at NEW_GAME_REQUEST_BUDGET (5 batches)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const batches: OutgoingEmail[][] = []
    const batchMailer: Mailer = {
      async send() {
        throw new Error('should use sendBatch')
      },
      async sendBatch(emails) {
        batches.push([...emails])
      },
    }
    const capped = await createTestApp({
      mailer: batchMailer,
      appOrigin: 'https://playciv.app',
      now: () => now,
    })
    const creatorResp = await inject(capped.app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'Maker', password: 'hemmelig', email: 'maker@example.com', securityAnswer: 'writing' },
    })
    const { token } = (await creatorResp.json()) as { token: string }
    for (let i = 0; i < 520; i++) {
      await capped.repo.createPlayer({
        id: `opted-${i}`,
        username: `Opted${i}`,
        email: `opted-${i}@example.com`,
        passwordHash: 'hash',
        createdAt: '2026-01-01T00:00:00.000Z',
        notifyNewGames: true,
      })
    }

    try {
      const response = await inject(capped.app, {
        method: 'POST',
        url: '/api/games',
        headers: bearer(token),
        payload: { name: 'Huge Broadcast', numOfPlayers: 2 },
      })
      expect(response.status).toBe(201)
      expect(batches).toHaveLength(5)
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('incomplete'),
        expect.objectContaining({
          sent: 500,
          unsent: 20,
        }),
      )
    } finally {
      errorSpy.mockRestore()
    }
  })
})
