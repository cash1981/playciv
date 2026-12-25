/**
 * Victories over HTTP (human, 2026-12-25). Between people one is only announced. Against the computer the first one ends the
 * game: the winner is named, the players are told once, nobody is asked to play on, and the game is closed. The rules are in
 * `packages/engine/test/victory.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import { chooseTech, unwrap } from '@civ/engine'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import type { Mailer, OutgoingEmail } from '../src/mail.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { bearer, inject } from './helpers.js'

let app: App
let repo: JsonFileRepository
let sent: OutgoingEmail[]

beforeEach(async () => {
  sent = []
  const mailer: Mailer = { send: async (email) => void sent.push(email) }
  ;({ app, repo } = await createTestApp({ mailer, appOrigin: 'https://playciv.app' }))
})

interface Seat {
  readonly token: string
  readonly id: string
  readonly username: string
}

async function register(username: string): Promise<Seat> {
  const response = await inject(app, {
    method: 'POST', url: '/api/auth/register', payload: { username, password: 'secret', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  const body = await response.json<{ token: string; player: { id: string } }>()
  return { token: body.token, id: body.player.id, username }
}

const post = (seat: Seat, url: string, payload: unknown) => inject(app, { method: 'POST', url, headers: bearer(seat.token), payload })

async function table(vsComputer = true): Promise<{ readonly gameId: string; readonly seats: readonly [Seat, Seat] }> {
  const a = await register('ada')
  const b = await register('bob')
  const gameId = (await (await post(a, '/api/games', { name: 'Final', numOfPlayers: 2 })).json<{ id: string }>()).id
  await post(b, `/api/games/${gameId}/join`, {})
  const state = await repo.findGame(gameId)
  if (state === undefined) throw new Error('game missing')
  // Nothing creates a game against the computer yet (issue #195)
  if (vsComputer) await repo.saveGame({ ...state, vsComputer: true })
  sent.length = 0
  return { gameId, seats: [a, b] }
}

const subjects = (): string[] => sent.map((mail) => mail.subject).sort()

describe('a victory between people', () => {
  it('is announced, ends nothing and mails nobody', async () => {
    const { gameId, seats: [a, b] } = await table(false)
    const coin = await post(a, `/api/games/${gameId}/players/${a.id}/coin`, { source: 'sheet', value: 15 })
    expect(await coin.json()).toMatchObject({ active: true, winner: null })
    const log = await inject(app, { url: `/api/games/${gameId}/log/public`, headers: bearer(b.token) })
    expect(log.body).toContain('ada has 15 coins: an Economic victory')
    expect(log.body).not.toContain('won the game')
    expect(sent).toEqual([])
    expect((await post(b, `/api/games/${gameId}/turns/done`, { phase: 'SOT' })).status).toBe(200)
  })
})

describe('the first victory ends a game against the computer', () => {
  it('at the 15th coin: winner, log, one mail each, and nothing more can be done', async () => {
    const { gameId, seats: [a, b] } = await table()
    const coin = (value: number) => post(a, `/api/games/${gameId}/players/${a.id}/coin`, { source: 'sheet', value })
    expect(await (await coin(14)).json()).toMatchObject({ active: true, winner: null })
    expect(await (await coin(15)).json()).toMatchObject({ active: false, winner: 'ada' })

    const log = await inject(app, { url: `/api/games/${gameId}/log/public`, headers: bearer(b.token) })
    expect(log.body).toContain('ada has 15 coins: an Economic victory')
    expect(log.body).toContain('ada won the game! Congratulations!')
    expect(subjects()).toEqual(['Game ended', 'Game ended'])

    const late = await post(b, `/api/games/${gameId}/turns/done`, { phase: 'SOT' })
    expect(late.status).toBe(409)
    expect(await late.json()).toMatchObject({ error: 'GAME_ENDED' })
  })

  it.each([
    ['Space Flight', { active: false, winner: 'bob' }, ['Game ended', 'Game ended']],
    // The same presses without a victory do pass the turn on, and its new holder is mailed
    ['Pottery', { active: true, winner: null }, ['It is your turn']],
  ])('when Research reveals %s: a victory mails nobody that it is their turn', async (techName, outcome, mails) => {
    const { gameId, seats } = await table()
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game missing')
    // Setup is not what this is about
    const chosen = unwrap(chooseTech(state, { playerId: seats[1].id, techName }))
    await repo.saveGame({
      ...chosen,
      players: chosen.players.map((player) => ({
        ...player,
        ...(player.setup === undefined ? {} : { setup: { ...player.setup, finished: true } }),
        // Researched this turn, so it is revealed when everybody has ended Research
        ...(player.playerId === seats[1].id ? { researchTurns: { [techName]: 1 } } : {}),
      })),
    })

    // The start player ends Research last, so the turn passes to the other one
    const starter = state.players.find((player) => player.yourTurn)?.playerId
    const [first, last] = seats[0].id === starter ? [seats[1], seats[0]] : [seats[0], seats[1]]
    const waiting = await post(first, `/api/games/${gameId}/turns/done`, { phase: 'RESEARCH' })
    expect(await waiting.json()).toMatchObject({ active: true, winner: null })
    expect(waiting.body).not.toContain('Tech victory')
    // Opening the game frees the one game mail each player may have waiting, so a turn mail would go out
    for (const seat of seats) await inject(app, { url: `/api/games/${gameId}`, headers: bearer(seat.token) })
    sent.length = 0

    const ended = await post(last, `/api/games/${gameId}/turns/done`, { phase: 'RESEARCH' })
    expect(await ended.json()).toMatchObject(outcome)
    expect(subjects()).toEqual(mails)
  })
})
