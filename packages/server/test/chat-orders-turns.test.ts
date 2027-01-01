/**
 * Chat orders (issue #215), slice 3 on the server: the turn row, the start
 * player marker, and the mail to a new turn holder.
 * New in the port, so there is no Java counterpart.
 */

import type { GameState, PlayerView } from '@civ/engine'
import {
  chooseSocialPolicy,
  revealSocialPolicy,
  countSetupTrade,
  markPhasesDone,
  placeSetupFigure,
  revealItem,
  setCapital,
  toPlayerView,
  turnHolder,
  unwrap,
} from '@civ/engine'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import type { Mailer, OutgoingEmail } from '../src/mail.js'
import { IN_GAME_COOLDOWN_MS, createNotifications } from '../src/notifications.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import type { ChatMessage } from '../src/store/types.js'
import { bearer, inject, withoutDealtCivs } from './helpers.js'

class FakeMailer implements Mailer {
  readonly sent: OutgoingEmail[] = []
  async send(email: OutgoingEmail): Promise<void> {
    this.sent.push(email)
  }
}

let app: App
let repo: JsonFileRepository
let mailer: FakeMailer
let now: Date

beforeEach(async () => {
  mailer = new FakeMailer()
  now = new Date('2026-09-29T12:00:00.000Z')
  const created = await createTestApp({ mailer, appOrigin: 'https://playciv.app', now: () => now })
  app = created.app
  repo = created.repo
})

const post = (token: string, url: string, payload: unknown = {}) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

async function register(username: string): Promise<{ token: string; id: string }> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  const body = (await response.json()) as { token: string; player: { id: string } }
  return { token: body.token, id: body.player.id }
}

interface Table {
  readonly gameId: string
  /** Tokens by seat: index 0 is seat 1. Seats are shuffled when the last player joins. */
  readonly seats: readonly { readonly token: string; readonly username: string; readonly id: string }[]
  readonly admin: string
}

async function threePlayerGame(name: string): Promise<Table> {
  const accounts = await Promise.all(['a', 'b', 'c'].map((letter) => register(`${name}-${letter}`)))
  const [first] = accounts
  if (first === undefined) throw new Error('no accounts')
  const created = await post(first.token, '/api/games', { name, numOfPlayers: 3 })
  const gameId = (await created.json() as { id: string }).id
  for (const account of accounts.slice(1)) {
    expect((await post(account.token, `/api/games/${gameId}/join`)).status).toBe(200)
  }
  const game = await loadGame(gameId)
  const seats = [...game.players]
    .sort((a, b) => a.playernumber - b.playernumber)
    .map((player) => {
      const account = accounts.find((candidate) => candidate.id === player.playerId)
      if (account === undefined) throw new Error('unknown seat')
      return { token: account.token, username: player.username, id: player.playerId }
    })
  const admin = await register(`${name}-admin`)
  const promoted = await repo.updatePlayer(admin.id, { role: 'admin' })
  expect(promoted).not.toBeUndefined()
  return { gameId, seats, admin: admin.token }
}

async function loadGame(gameId: string): Promise<GameState> {
  const game = await repo.findGame(gameId)
  if (game === undefined) throw new Error(`no game ${gameId}`)
  return game
}

const done = (table: Table, seat: number, phase: string, turnNumber?: number) => {
  const who = table.seats[seat]
  if (who === undefined) throw new Error(`no seat ${seat}`)
  return post(who.token, `/api/games/${table.gameId}/turns/done`, {
    phase,
    ...(turnNumber === undefined ? {} : { turnNumber }),
  })
}

/** Everyone, in seat order, marks Research (and so everything) done. */
async function finishTurn(table: Table, turnNumber: number): Promise<void> {
  for (const seat of [0, 1, 2]) {
    expect((await done(table, seat, 'RESEARCH', turnNumber)).status).toBe(200)
  }
}

const rowsOf = (gameId: string): Promise<readonly ChatMessage[]> => repo.chatFor(gameId)

const markerOwner = (view: PlayerView): string | undefined => {
  const piece = view.board.pieces.find((candidate) => candidate.assetId === 'markers/startplayer')
  const area = view.boardAreas.find(
    (candidate) =>
      piece !== undefined &&
      piece.x + piece.width / 2 >= candidate.x &&
      piece.x + piece.width / 2 < candidate.x + candidate.width &&
      piece.y + piece.height / 2 >= candidate.y &&
      piece.y + piece.height / 2 < candidate.y + candidate.height,
  )
  return area?.username
}

describe('the start player marker', () => {
  it('a new game has the marker in seat 1\'s area, and seat 1 is named as the start player', async () => {
    const table = await threePlayerGame('never-on')
    const seat1 = table.seats[0]
    if (seat1 === undefined) throw new Error('no seat 1')
    const view = await (await inject(app, { method: 'GET', url: `/api/games/${table.gameId}`, headers: bearer(seat1.token) })).json<PlayerView>()
    expect(view.board.pieces.filter((piece) => piece.assetId === 'markers/startplayer')).toHaveLength(1)
    expect(markerOwner(view)).toBe(seat1.username)
    expect(view.activeTurn?.startPlayer).toBe(seat1.username)
  })

  it('the marker moves to the next seat when the first turn is finished', async () => {
    const table = await threePlayerGame('marker')
    const seat2 = table.seats[1]
    if (seat2 === undefined) throw new Error('no seat 2')

    await finishTurn(table, 1)

    const view = await (await inject(app, { method: 'GET', url: `/api/games/${table.gameId}`, headers: bearer(seat2.token) })).json<PlayerView>()
    expect(markerOwner(view)).toBe(seat2.username)
    expect(view.activeTurn?.startPlayer).toBe(seat2.username)
  })
})

describe('the row that starts a turn', () => {
  it('is written when the last player finishes Research, tagged with the new turn', async () => {
    const table = await threePlayerGame('turn-row')
    const seat2 = table.seats[1]
    if (seat2 === undefined) throw new Error('no seat 2')

    await finishTurn(table, 1)

    const rows = await rowsOf(table.gameId)
    const dones = rows.filter((row) => row.turnNumber === 1)
    expect(dones).toHaveLength(3)
    const started = rows.filter((row) => row.turnNumber === 2)
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({
      kind: 'system',
      phase: 'SOT',
      message: `Turn 2: ${seat2.username} starts with the Start of turn phase`,
    })
    // It comes straight after the row that finished the turn
    expect(rows.at(-1)).toBe(started[0])
    expect(rows.at(-2)?.message).toContain('marked all phases up to research done')

    const view = await (await inject(app, { method: 'GET', url: `/api/games/${table.gameId}`, headers: bearer(seat2.token) })).json<PlayerView>()
    expect(view.activeTurn).toMatchObject({ turnNumber: 2, startPlayer: seat2.username })
    expect(markerOwner(view)).toBe(seat2.username)
  })

  it('takes the divider text from the engine line straight after the done line', async () => {
    const table = await threePlayerGame('turn-line')
    await finishTurn(table, 1)

    const lines = (await loadGame(table.gameId)).log.map((entry) => entry.publicLog)
    const lastDone = lines.map((line) => line.includes('marked all phases up to research done')).lastIndexOf(true)
    const startLine = lines[lastDone + 1]
    expect(startLine).toMatch(/^Turn 2: .* starts with the Start of turn phase$/)
    // Nothing follows it, and the two rows are those two lines in that order
    expect(lines).toHaveLength(lastDone + 2)
    const rows = await rowsOf(table.gameId)
    expect(rows.at(-2)?.message).toBe(lines[lastDone])
    expect(rows.at(-1)?.message).toBe(startLine)
  })

  it('keeps the divider text when a reveal and a trade reset are logged at the turn change', async () => {
    const table = await threePlayerGame('turn-reveal')
    const seat1 = table.seats[0]
    if (seat1 === undefined) throw new Error('no seat 1')
    const game = await loadGame(table.gameId)
    const tech = game.techs.find((candidate) => candidate.name === 'Pottery')
    if (tech === undefined) throw new Error('no tech')
    await repo.saveGame({
      ...game,
      players: game.players.map((player) =>
        player.playerId === seat1.id
          ? {
              ...player,
              techsChosen: [...player.techsChosen, { ...tech, hidden: true, ownerId: seat1.id }],
              researchTurns: { [tech.name]: 1 },
              stats: { ...player.stats, trade: 9 },
            }
          : player,
      ),
    })

    await finishTurn(table, 1)

    const lines = (await loadGame(table.gameId)).log.map((entry) => entry.publicLog)
    expect(lines.some((line) => line.includes('lost 9 (0) trade'))).toBe(true)
    const started = (await rowsOf(table.gameId)).filter((row) => row.turnNumber === 2)
    expect(started).toHaveLength(1)
    expect(started[0]?.message).toMatch(/^Turn 2: .* starts with the Start of turn phase$/)
  })

  it('splits the timeline page exactly at that row', async () => {
    const table = await threePlayerGame('turn-page')
    const seat1 = table.seats[0]
    if (seat1 === undefined) throw new Error('no seat 1')
    await post(seat1.token, `/api/games/${table.gameId}/chat`, { message: 'talk in turn 1' })
    await finishTurn(table, 1)
    await post(seat1.token, `/api/games/${table.gameId}/chat`, { message: 'talk in turn 2' })
    const page = (extra = '') =>
      inject(app, { method: 'GET', url: `/api/games/${table.gameId}/chat${extra}`, headers: bearer(seat1.token) })
        .then((response) => response.json<{ messages: ChatMessage[]; hasMore: boolean }>())

    const current = await page()
    const divider = current.messages.find((row) => row.turnNumber === 2)
    expect(divider?.message).toMatch(/^Turn 2: .* starts with the Start of turn phase$/)
    expect(current.messages.at(-1)?.message).toBe('talk in turn 2')

    // The turn before ends right where the divider begins
    const before = await page(`?before=${divider?.id ?? ''}`)
    expect(before.messages.some((row) => row.turnNumber === 2)).toBe(false)
    expect(before.messages.at(-1)?.message).toContain('marked all phases up to research done')
    // Chat has no turn tag, so a turn's page begins at its first tagged row
    expect(before.messages.filter((row) => row.turnNumber === 1)).toHaveLength(3)
  })

  it('is not written a second time when Research is unmarked and marked again', async () => {
    const table = await threePlayerGame('turn-twice')
    await finishTurn(table, 1)
    const last = table.seats[2]
    if (last === undefined) throw new Error('no seat 3')

    expect((await post(last.token, `/api/games/${table.gameId}/turns/undone`, { phase: 'RESEARCH', turnNumber: 1 })).status).toBe(200)
    expect((await done(table, 2, 'RESEARCH', 1)).status).toBe(200)

    const rows = await rowsOf(table.gameId)
    expect(rows.filter((row) => row.turnNumber === 2)).toHaveLength(1)
    // Two dones by the last player, one unmark, all tagged turn 1
    expect(rows.filter((row) => row.message.includes('not done'))).toHaveLength(1)
  })

  it('does not pull a turn back when an unmark carries a stale revision', async () => {
    const table = await threePlayerGame('turn-stale-unmark')
    await finishTurn(table, 1)
    const last = table.seats[2]
    if (last === undefined) throw new Error('no seat 3')
    const before = await rowsOf(table.gameId)

    const stale = await post(last.token, `/api/games/${table.gameId}/turns/undone`, { phase: 'RESEARCH', turnNumber: 1, rev: 0 })

    expect(stale.status).toBe(409)
    expect(await rowsOf(table.gameId)).toEqual(before)
    const bad = await post(last.token, `/api/games/${table.gameId}/turns/undone`, { phase: 'RESEARCH', turnNumber: 1, rev: -1 })
    expect(bad.status).toBe(400)

    const rev = (await repo.findGame(table.gameId))?.rev
    if (rev === undefined) throw new Error('no game')
    const current = await post(last.token, `/api/games/${table.gameId}/turns/undone`, { phase: 'RESEARCH', turnNumber: 1, rev })
    expect(current.status).toBe(200)
  })

  it('is not written for a done that leaves the turn open', async () => {
    const table = await threePlayerGame('turn-open')
    expect((await done(table, 0, 'RESEARCH', 1)).status).toBe(200)
    expect((await rowsOf(table.gameId)).map((row) => row.turnNumber)).toEqual([1])
  })
})

/** Stands in for every player loading the game, which re-arms their mail. */
async function everyoneOpens(gameId: string): Promise<void> {
  now = new Date(now.getTime() + 1000)
  for (const player of (await loadGame(gameId)).players) {
    await repo.recordGameOpened(gameId, player.playerId, now)
  }
  now = new Date(now.getTime() + 1000)
}

describe('the mail to a new turn holder', () => {
  const mailsTo = (username: string): OutgoingEmail[] =>
    mailer.sent.filter((mail) => mail.to === `${username}@example.com`)

  it('goes to the new holder only, and only when the holder changes', async () => {
    const table = await threePlayerGame('holder-mail')
    const [one, two, three] = table.seats
    if (one === undefined || two === undefined || three === undefined) throw new Error('no seats')
    // Joining mailed the other players; they open the game
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    // Seat 1 holds the turn; finishing Start of turn hands it to seat 2
    await done(table, 0, 'SOT')
    expect(mailsTo(two.username)).toHaveLength(1)
    expect(mailsTo(two.username)[0]).toMatchObject({ subject: 'It is your turn' })
    expect(mailsTo(two.username)[0]?.text).toContain('It is your turn: start of turn, turn 1')
    expect(mailsTo(two.username)[0]?.text).toContain(`https://playciv.app/game/${table.gameId}`)
    expect(mailer.sent).toHaveLength(1)

    // Seat 3 finishing it too leaves seat 2 the holder: no mail. They have
    // opened the game by now, so only the "same holder" rule keeps this quiet.
    await everyoneOpens(table.gameId)
    await done(table, 2, 'SOT')
    expect(mailer.sent).toHaveLength(1)

    // Seat 2 finishing hands the next phase to seat 1, who started the turn
    await done(table, 1, 'SOT')
    expect(mailsTo(one.username)).toHaveLength(1)
    expect(mailsTo(one.username)[0]?.text).toContain('It is your turn: trade, turn 1')
    expect(mailer.sent).toHaveLength(2)
  })

  it('names the next turn and its starter when the turn rolls over', async () => {
    const table = await threePlayerGame('holder-roll')
    const two = table.seats[1]
    if (two === undefined) throw new Error('no seat 2')
    await done(table, 0, 'RESEARCH', 1)
    await done(table, 1, 'RESEARCH', 1)
    // Seat 2 was mailed when seat 1 finished; they open the game
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    await done(table, 2, 'RESEARCH', 1)

    // Turn 2 starts with seat 2, who was not the holder of turn 1's last phase (seat 3)
    expect(mailsTo(two.username)).toHaveLength(1)
    expect(mailsTo(two.username)[0]?.text).toContain('It is your turn: start of turn, turn 2')
  })

  it('is held like the other in-game mail: once, until the player opens the game or 24 hours pass', async () => {
    const table = await threePlayerGame('holder-throttle')
    const before = await loadGame(table.gameId)
    const after = unwrap(markPhasesDone(before, { playerId: table.seats[0]?.id ?? '', turnNumber: 1, upToPhase: 'SOT' }))
    const notifications = createNotifications({ repo, mailer, appOrigin: 'https://playciv.app', now: () => now })
    // Joining mailed the other players; they open the game
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    await notifications.turnHolderChanged(before, after)
    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(1)

    now = new Date(now.getTime() + IN_GAME_COOLDOWN_MS - 60_000)
    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(1)

    now = new Date(now.getTime() + 120_000)
    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(2)

    await everyoneOpens(table.gameId)
    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(3)
  })

  it('is sent again once the new holder has opened the game', async () => {
    const table = await threePlayerGame('holder-opened')
    const before = await loadGame(table.gameId)
    const after = unwrap(markPhasesDone(before, { playerId: table.seats[0]?.id ?? '', turnNumber: 1, upToPhase: 'SOT' }))
    const holder = table.seats[1]
    if (holder === undefined) throw new Error('no seat 2')
    const notifications = createNotifications({ repo, mailer, appOrigin: 'https://playciv.app', now: () => now })
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(1)
    // Held: nothing more, however many times the turn passes to them, until they look
    now = new Date(now.getTime() + 1000)
    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(1)

    now = new Date(now.getTime() + 1000)
    await notifications.gameOpened(after, holder.id)
    now = new Date(now.getTime() + 1000)
    await notifications.turnHolderChanged(before, after)
    expect(mailer.sent).toHaveLength(2)
  })

  it('sends nothing when the holder is the same, even once the hold has run out', async () => {
    const table = await threePlayerGame('holder-none')
    const notifications = createNotifications({ repo, mailer, appOrigin: 'https://playciv.app', now: () => now })
    const on = await loadGame(table.gameId)
    expect(turnHolder(on)?.playerId).toBe(table.seats[0]?.id)
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    await notifications.turnHolderChanged(on, on)

    expect(mailer.sent).toHaveLength(0)
  })

})

describe('the mail in the setup stage (#374)', () => {
  const mailsTo = (username: string): OutgoingEmail[] =>
    mailer.sent.filter((mail) => mail.to === `${username}@example.com`)

  /** The seat is dealt a civilization it has not revealed yet, and reveals it, which opens its setup. */
  async function reveal(table: Table, seat: number, civ: string): Promise<void> {
    const who = table.seats[seat]
    if (who === undefined) throw new Error(`no seat ${seat}`)
    // Without the cards dealt at the start: the named one may be among them
    const state = withoutDealtCivs(await loadGame(table.gameId))
    const card = state.items.find((item) => item.kind === 'civ' && item.name === civ)
    if (card === undefined) throw new Error(`no ${civ} card`)
    const handed: GameState = {
      ...state,
      items: state.items.filter((item) => item.id !== card.id),
      players: state.players.map((player) =>
        player.playerId === who.id ? { ...player, items: [...player.items, { ...card, ownerId: who.id }] } : player,
      ),
    }
    await repo.saveGame(unwrap(revealItem(handed, { playerId: who.id, sheetName: 'CIV', itemNumber: card.itemNumber })))
  }

  const pass = (table: Table, seat: number) => {
    const who = table.seats[seat]
    if (who === undefined) throw new Error(`no seat ${seat}`)
    return post(who.token, `/api/games/${table.gameId}/setup`, { step: 'pass' })
  }

  it('tells the next player without a civilization to choose it and do their setup, and nobody else', async () => {
    const table = await threePlayerGame('setup-mail')
    const [, two] = table.seats
    if (two === undefined) throw new Error('no seat 2')
    await reveal(table, 0, 'Germans')
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    expect((await pass(table, 0)).status).toBe(200)

    expect(mailer.sent).toHaveLength(1)
    expect(mailsTo(two.username)).toHaveLength(1)
    expect(mailsTo(two.username)[0]).toMatchObject({ subject: 'It is your turn' })
    expect(mailsTo(two.username)[0]?.text).toContain('It is your turn to choose your civilization and do your setup, turn 1')
    expect(mailsTo(two.username)[0]?.text).toContain(`https://playciv.app/game/${table.gameId}`)
    // The mail names no card
    expect(mailsTo(two.username)[0]?.text).not.toContain('Germans')

    // A repeat of the pass changes nothing and mails nobody
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0
    expect((await pass(table, 0)).status).toBe(200)
    expect(mailer.sent).toHaveLength(0)
  })

  it('tells the first player to finish their setup once everybody has passed', async () => {
    const table = await threePlayerGame('setup-mail-all')
    const [one, , three] = table.seats
    if (one === undefined || three === undefined) throw new Error('no seats')
    await reveal(table, 0, 'Germans')
    await reveal(table, 1, 'Chinese')
    await reveal(table, 2, 'Romans')
    expect((await pass(table, 0)).status).toBe(200)
    expect((await pass(table, 1)).status).toBe(200)
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    // Seat 3 holds the turn in the stage; their pass hands it back to seat 1, whose own setup is open
    expect((await pass(table, 2)).status).toBe(200)

    expect(mailer.sent).toHaveLength(1)
    expect(mailsTo(one.username)).toHaveLength(1)
    expect(mailsTo(one.username)[0]?.text).toContain('It is your turn to finish your setup, turn 1')
    expect(mailsTo(three.username)).toHaveLength(0)
  })

  /** Does every step of the seat's setup (capital, army, scout, trade, policy) with the engine, and saves it. Not the finish. */
  async function completeSetupOf(table: Table, seat: number): Promise<void> {
    const who = table.seats[seat]
    if (who === undefined) throw new Error(`no seat ${seat}`)
    const squares = async (id: string, figure?: string) => {
      const steps = toPlayerView(await loadGame(table.gameId), who.id).you?.setup?.steps ?? []
      const step = steps.find((candidate) => candidate.id === id)
      const found = figure === undefined ? step?.squares[0] : step?.items.find((item) => item.id === figure)?.squares[0]
      if (found === undefined) throw new Error(`no square for ${id} ${figure ?? ''}`)
      return found
    }
    let state = await loadGame(table.gameId)
    const capital = await squares('capital')
    state = unwrap(setCapital(state, { playerId: who.id, column: capital.column, row: capital.row }))
    await repo.saveGame(state)
    for (const figure of ['army', 'scout'] as const) {
      const square = await squares('figures', figure)
      state = unwrap(placeSetupFigure(await loadGame(table.gameId), { playerId: who.id, figure, column: square.column, row: square.row }))
      await repo.saveGame(state)
    }
    const policy = (await loadGame(table.gameId)).socialPolicies[0]?.name ?? ''
    state = unwrap(chooseSocialPolicy(await loadGame(table.gameId), { playerId: who.id, name: policy }))
    state = unwrap(revealSocialPolicy(state, { playerId: who.id, name: policy }))
    state = unwrap(countSetupTrade(state, { playerId: who.id }))
    await repo.saveGame(state)
  }

  const finish = (table: Table, seat: number) => {
    const who = table.seats[seat]
    if (who === undefined) throw new Error(`no seat ${seat}`)
    return post(who.token, `/api/games/${table.gameId}/setup`, { step: 'finish' })
  }

  it('keeps the holder and mails nobody when the passer finishes; the ordinary text follows once the others have passed', async () => {
    const table = await threePlayerGame('setup-mail-plain')
    const [one, two, three] = table.seats
    if (one === undefined || two === undefined || three === undefined) throw new Error('no seats')
    await reveal(table, 0, 'Germans')
    expect((await pass(table, 0)).status).toBe(200)
    await completeSetupOf(table, 0)
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    // Seat 1 finishes after passing: seat 2 still has to choose a civilization, so nothing moves and nobody is mailed
    expect((await finish(table, 0)).status).toBe(200)
    const finished = await loadGame(table.gameId)
    expect(turnHolder(finished)?.playerId).toBe(two.id)
    expect(mailer.sent).toHaveLength(0)

    await reveal(table, 1, 'Chinese')
    await reveal(table, 2, 'Romans')
    expect((await pass(table, 1)).status).toBe(200)
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0
    expect((await pass(table, 2)).status).toBe(200)

    // Everybody has passed: the normal rule hands the turn to seat 1, whose setup is over
    expect(mailsTo(one.username)).toHaveLength(1)
    expect(mailsTo(one.username)[0]?.text).toContain('It is your turn: start of turn, turn 1')
    expect(mailsTo(one.username)[0]?.text).not.toContain('finish your setup')
  })

  it('mails the new holder when Finish setup changes who holds the turn, and never the player who pressed it', async () => {
    const table = await threePlayerGame('setup-mail-finish')
    const [one, , three] = table.seats
    if (one === undefined || three === undefined) throw new Error('no seats')
    await reveal(table, 0, 'Germans')
    expect((await pass(table, 0)).status).toBe(200)
    await reveal(table, 1, 'Chinese')
    expect((await pass(table, 1)).status).toBe(200)
    await reveal(table, 2, 'Romans')
    await completeSetupOf(table, 2)
    expect(turnHolder(await loadGame(table.gameId))?.playerId).toBe(three.id)
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    expect((await finish(table, 2)).status).toBe(200)

    // The stage is over for lack of anybody to wait for: seat 1, whose own setup is open, is told to finish it
    expect(mailer.sent).toHaveLength(1)
    expect(mailsTo(one.username)).toHaveLength(1)
    expect(mailsTo(one.username)[0]?.text).toContain('It is your turn to finish your setup, turn 1')
    expect(mailsTo(three.username)).toHaveLength(0)
  })

  it('does not mail the player who made the change, even when they become the holder', async () => {
    const table = await threePlayerGame('setup-mail-actor')
    const [one] = table.seats
    if (one === undefined) throw new Error('no seat 1')
    const before = await loadGame(table.gameId)
    // Seat 1 marks Start of Turn done: the holder moves to seat 2, and a call that names seat 2 as the actor mails nobody
    const after = unwrap(markPhasesDone(before, { playerId: one.id, turnNumber: 1, upToPhase: 'SOT' }))
    const holder = turnHolder(after)
    expect(holder?.playerId).not.toBe(one.id)
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0
    const notifications = createNotifications({ repo, mailer, appOrigin: 'https://playciv.app', now: () => now })
    await notifications.turnHolderChanged(before, after, holder?.playerId)
    expect(mailer.sent).toHaveLength(0)
    await notifications.turnHolderChanged(before, after, one.id)
    expect(mailer.sent).toHaveLength(1)
  })
})

describe('the mail for an order', () => {
  const mailsTo = (username: string): OutgoingEmail[] =>
    mailer.sent.filter((mail) => mail.to === `${username}@example.com`)

  const order = (table: Table, seat: number, markdown: string) => {
    const who = table.seats[seat]
    if (who === undefined) throw new Error(`no seat ${seat}`)
    return post(who.token, `/api/games/${table.gameId}/turns/order`, { phase: 'SOT', markdown })
  }

  it('mails the other players like a chat message, with the public order in it', async () => {
    const table = await threePlayerGame('order-mail')
    const [one, two, three] = table.seats
    if (one === undefined || two === undefined || three === undefined) throw new Error('no seats')
    // Joining mailed the other players; they open the game
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    expect((await order(table, 0, 'Settle on the river')).status).toBe(200)

    expect(mailsTo(one.username)).toHaveLength(0)
    for (const other of [two, three]) {
      expect(mailsTo(other.username)).toHaveLength(1)
      expect(mailsTo(other.username)[0]?.subject).toBe('New Chat')
      expect(mailsTo(other.username)[0]?.text).toContain(`${one.username} wrote in the chat: Settle on the river`)
    }
  })

  it('is held like the chat mail: a second order mails nobody until the game is opened', async () => {
    const table = await threePlayerGame('order-held')
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0

    await order(table, 0, 'first')
    expect(mailer.sent).toHaveLength(2)
    now = new Date(now.getTime() + 1000)
    await order(table, 0, 'second')
    expect(mailer.sent).toHaveLength(2)
  })

  it('still mails the new turn holder when writing the done row to the timeline fails', async () => {
    const table = await threePlayerGame('row-fails')
    const two = table.seats[1]
    if (two === undefined) throw new Error('no seat 2')
    await everyoneOpens(table.gameId)
    mailer.sent.length = 0
    vi.spyOn(repo, 'appendChat').mockRejectedValue(new Error('timeline is down'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect((await done(table, 0, 'SOT')).status).toBe(200)

    expect(mailsTo(two.username)).toHaveLength(1)
    expect(mailsTo(two.username)[0]?.subject).toBe('It is your turn')
    expect(logged).toHaveBeenCalled()
  })
})
