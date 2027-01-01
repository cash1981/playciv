/**
 * Victories over HTTP (human, 2026-12-25). A military victory ends every game, any other only one against the computer:
 * the winner is named, nobody is asked to play on, and only turn-based games between people mail the result.
 * The rules are in `packages/engine/test/victory.test.ts`.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import {
  SQUARE_SIZE, chooseTech, draw, drawUnitsForBattle, findBoardAsset, findPlayer, initiateBattle, killArenaUnit, mapTop, placePiece,
  placeUnitInArena, unwrap,
} from '@civ/engine'
import type { GameState } from '@civ/engine'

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

async function table(vsComputer: boolean, live = false): Promise<{ readonly gameId: string; readonly seats: readonly [Seat, Seat] }> {
  const a = await register('ada')
  const b = await register('bob')
  const gameId = (await (await post(a, '/api/games', { name: 'Final', numOfPlayers: 2, ...(live ? { live } : {}) })).json<{ id: string }>()).id
  await post(b, `/api/games/${gameId}/join`, {})
  if (live) for (const seat of [a, b]) await post(seat, `/api/games/${gameId}/ready`, {})
  const state = await repo.findGame(gameId)
  if (state === undefined) throw new Error('game missing')
  // Keep both seats signed in so the test can drive both sides of a game marked as solo.
  if (vsComputer) await repo.saveGame({ ...state, vsComputer: true })
  sent.length = 0
  return { gameId, seats: [a, b] }
}

const subjects = (): string[] => sent.map((mail) => mail.subject).sort()

describe('an economic victory between people', () => {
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

/**
 * `attacker` stands in the capital of `defender` with the battle fought out: only End battle is left. The capital adds 12 to the
 * defender's total, so `health` 13 or more on the attacker's one unit takes it.
 */
function battleForCapital(start: GameState, attacker: string, defender: string, health: number): GameState {
  const colour = (id: string): string => findPlayer(start, id)?.color?.toLowerCase() ?? ''
  const put = (state: GameState, playerId: string, assetId: string): GameState => {
    const asset = findBoardAsset(assetId)
    if (asset === undefined) throw new Error(`no asset ${assetId}`)
    const x = 2 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2
    return unwrap(placePiece(state, { playerId, assetId, x, y: mapTop(state.board) + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2 }))
  }
  let state = put(put(start, defender, `cities/${colour(defender)}capital2`), attacker, `figures/${colour(attacker)}army`)
  for (const playerId of [attacker, defender]) {
    state = unwrap(draw(state, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    state = unwrap(drawUnitsForBattle(state, { playerId, numberOfDraws: 1 }))
  }
  state = unwrap(initiateBattle(state, { initiatorId: attacker, opponentId: defender }))
  for (const [playerId, side, position] of [[attacker, 'attacker', 0], [defender, 'defender', 10]] as const) {
    const unitId = findPlayer(state, playerId)?.battlehand[0]?.id ?? ''
    state = unwrap(placeUnitInArena(state, { playerId, unitId, side, position, attack: 1, health }))
  }
  const lost = state.battle?.arena.find((unit) => unit.side === 'defender')?.id ?? ''
  return unwrap(killArenaUnit(state, { playerId: attacker, arenaUnitId: lost }))
}

describe('a military victory between people', () => {
  it.each([
    ['turn-based', false, ['Game ended', 'Game ended']],
    ['live, without the vote and without mail', true, []],
  ])('ends the game at once: %s', async (_kind, live, mails) => {
    const { gameId, seats: [a, b] } = await table(false, live)
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game missing')
    await repo.saveGame(battleForCapital(state, a.id, b.id, 13))

    const ended = await post(a, `/api/games/${gameId}/battle/arena/end`, {})
    expect(await ended.json()).toMatchObject({ active: false, winner: 'ada' })
    const log = await inject(app, { url: `/api/games/${gameId}/log/public`, headers: bearer(b.token) })
    expect(log.body).toContain('ada wins by a military victory')
    expect(log.body).toContain('ada won the game! Congratulations!')
    expect(subjects()).toEqual(mails)
    expect((await repo.reputationEventsFor(['ada', 'bob'])).map((event) => event.kind)).toEqual(live ? ['finished', 'finished'] : [])
    expect((await post(b, `/api/games/${gameId}/battle/arena/end/undo`, {})).status).toBe(409)
  })
})

describe('a capital that holds', () => {
  it('ends nothing', async () => {
    const { gameId, seats: [a, b] } = await table(false)
    const state = await repo.findGame(gameId)
    if (state === undefined) throw new Error('game missing')
    await repo.saveGame(battleForCapital(state, a.id, b.id, 3))
    expect(await (await post(a, `/api/games/${gameId}/battle/arena/end`, {})).json()).toMatchObject({ active: true, winner: null })
  })
})

describe('a victory ends a game against the computer when the turn is over', () => {
  it('at the 15th coin: winner, log, no mail, and nothing more can be done', async () => {
    const { gameId, seats: [a, b] } = await table(true)
    const coin = (value: number) => post(a, `/api/games/${gameId}/players/${a.id}/coin`, { source: 'sheet', value })
    expect(await (await coin(14)).json()).toMatchObject({ active: true, winner: null })
    expect(await (await coin(15)).json()).toMatchObject({ active: true, winner: null })

    // The seat whose turn it is ends it first
    const order = (await repo.findGame(gameId))?.players.find((player) => player.yourTurn)?.playerId === a.id ? [a, b] : [b, a]
    for (const phase of ['SOT', 'TRADE', 'CM', 'MOVEMENT', 'RESEARCH']) {
      for (const seat of order) await post(seat, `/api/games/${gameId}/turns/done`, { phase })
    }
    expect((await repo.findGame(gameId))).toMatchObject({ active: false, winner: 'ada' })

    const log = await inject(app, { url: `/api/games/${gameId}/log/public`, headers: bearer(b.token) })
    expect(log.body).toContain('ada has 15 coins: an Economic victory')
    expect(log.body).toContain('ada won the game! Congratulations!')
    expect(sent).toEqual([])

    const late = await post(b, `/api/games/${gameId}/turns/done`, { phase: 'SOT' })
    expect(late.status).toBe(409)
    expect(await late.json()).toMatchObject({ error: 'GAME_ENDED' })
  })
})

describe('notifications when Research ends', () => {
  it.each([
    { scenario: 'Space Flight ends a solo game without mail', techName: 'Space Flight', vsComputer: true, outcome: { active: false, winner: 'bob' }, mails: [] },
    { scenario: 'Pottery keeps a solo game going without mail', techName: 'Pottery', vsComputer: true, outcome: { active: true, winner: null }, mails: [] },
    { scenario: 'Pottery passes the turn and sends mail between people', techName: 'Pottery', vsComputer: false, outcome: { active: true, winner: null }, mails: ['It is your turn'] },
  ])('$scenario', async ({ techName, vsComputer, outcome, mails }) => {
    const { gameId, seats } = await table(vsComputer)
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
    if (!vsComputer) sent.length = 0

    const ended = await post(last, `/api/games/${gameId}/turns/done`, { phase: 'RESEARCH' })
    expect(await ended.json()).toMatchObject(outcome)
    expect(subjects()).toEqual(mails)
  })
})
