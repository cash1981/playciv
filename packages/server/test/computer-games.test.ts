/** Games against the computer (issue #195): created with its seat taken, moved one step for each request, and rated nowhere. */

import { COMPUTER_PLAYER_ID, computerStep, computerToMove, turnHolder, turnStatus } from '@civ/engine'
import type { GameState, PlayerView } from '@civ/engine'
import { describe, expect, it, vi } from 'vitest'

import { createTestApp } from '../src/app.js'
import type { Mailer } from '../src/mail.js'
import { bearer, inject } from './helpers.js'

// Watched, to see how much thought the route asks for
vi.mock('@civ/engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@civ/engine')>()
  return { ...actual, computerStep: vi.fn(actual.computerStep) }
})

type View = PlayerView & { readonly rev: number; readonly computerToMove?: boolean }

async function setUp(person = 'anna') {
  const mails: Parameters<Mailer['send']>[0][] = []
  const { app, repo } = await createTestApp({ mailer: { send: async (mail) => { mails.push(mail) } } })
  const register = async (username: string): Promise<string> => {
    const response = await inject(app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
    })
    return ((await response.json()) as { token: string }).token
  }
  const anna = await register(person)
  const berit = await register('berit')
  const post = (url: string, payload: Record<string, unknown> = {}, token = anna) =>
    inject(app, { method: 'POST', url, headers: bearer(token), payload })
  const create = async (payload: Record<string, unknown> = {}): Promise<string> => {
    const response = await post('/api/games', { vsComputer: true, ...payload })
    expect(response.status).toBe(201)
    return ((await response.json()) as { id: string }).id
  }
  return { app, repo, mails, anna, berit, post, create }
}

/** The game after the computer has played both seats until `isThere`: the way to a real position without playing it by hand. */
function playedUntil(game: GameState, isThere: (state: GameState) => boolean): GameState {
  let state = game
  for (let step = 0; step < 1_000; step++) {
    if (isThere(state)) return state
    const seat = state.players.find((player) => computerToMove(state, player.playerId))
    const next = seat === undefined ? undefined : computerStep(state, seat.playerId, undefined, undefined, 'little')
    if (next?.ok !== true) break
    state = next.value.state
  }
  throw new Error('The game did not get there')
}

describe('a game against the computer', () => {
  it('starts at once with the computer in the other seat, unrated, and mails nobody', async () => {
    const { app, repo, mails, create } = await setUp()
    const id = await create()
    const game = await repo.findGame(id)
    expect(game).toMatchObject({ name: 'anna against the computer', numOfPlayers: 2, vsComputer: true, unrated: true, active: true })
    expect(game?.players.map((player) => player.username).sort()).toEqual(['Computer', 'anna'])
    expect(game?.players.filter((player) => player.yourTurn)).toHaveLength(1)
    expect(mails).toEqual([])
    const listed = await (await inject(app, { url: '/api/public/games' })).json<{ vsComputer?: boolean }[]>()
    expect(listed[0]?.vsComputer).toBe(true)
  })

  it('deals no civilization and does not move the computer until the person has named or left open both', async () => {
    const { repo, post, create } = await setUp()
    const id = await create({ askCivilizations: true })
    const civsOf = async (computer: boolean): Promise<string[]> => (await repo.findGame(id))!.players
      .find((player) => (player.playerId === COMPUTER_PLAYER_ID) === computer)!.items
      .flatMap((item) => (item.kind === 'civ' ? [item.name] : []))

    const waiting = (await (await post(`/api/games/${id}/computer`)).json()) as View
    expect(waiting.computerToMove).toBe(false)
    expect(waiting.civChoice?.civilizations).toContain('Spanish')
    expect(await civsOf(true)).toEqual([])
    expect((await post(`/api/games/${id}/civilizations`, { own: 'Atlantis' })).status).toBe(400)
    expect((await post(`/api/games/${id}/civilizations`, { own: 5 })).status).toBe(400)

    const answered = await post(`/api/games/${id}/civilizations`, { own: 'England', computer: 'Spanish' })
    expect(answered.status).toBe(200)
    expect((await answered.json()) as View).toMatchObject({ computerToMove: true })
    expect(await civsOf(false)).toEqual(['England'])
    expect(await civsOf(true)).toEqual(['Spanish'])
    expect((await post(`/api/games/${id}/civilizations`)).status).toBe(409)
  })

  it('is for one person, turn-based and without invitations', async () => {
    const { post } = await setUp()
    for (const payload of [{ numOfPlayers: 3 }, { live: true }, { invitedUsernames: ['berit'] }]) {
      expect((await post('/api/games', { name: 'Odd', vsComputer: true, ...payload })).status).toBe(400)
    }
    expect((await post('/api/games', { name: 'Odd', vsComputer: 'yes' })).status).toBe(400)
  })

  it('keeps the difficulty it was created with, and shows it, unless it is the normal one', async () => {
    const { app, repo, post, create } = await setUp()
    const easy = await create({ computerLevel: 'easy' })
    const normal = await create({ computerLevel: 'normal' })
    expect((await repo.findGame(easy))?.computerLevel).toBe('easy')
    expect((await repo.findGame(normal))?.computerLevel).toBeUndefined()
    const listed = await (await inject(app, { url: '/api/public/games' })).json<{ id: string; computerLevel?: string }[]>()
    expect(listed.find((game) => game.id === easy)?.computerLevel).toBe('easy')
    expect(listed.find((game) => game.id === normal)).not.toHaveProperty('computerLevel')
    const view = (await (await post(`/api/games/${easy}/computer`)).json()) as View
    expect(view.computerLevel).toBe('easy')
    for (const payload of [{ vsComputer: true, computerLevel: 'hard' }, { computerLevel: 'easy' }]) {
      expect((await post('/api/games', { name: 'Odd', ...payload })).status).toBe(400)
    }
  }, 30_000)

  it('thinks as much as the level of the game says, and less for a move that has failed', async () => {
    const { post, create } = await setUp()
    const effortOf = async (id: string, failures: number): Promise<unknown> => {
      vi.mocked(computerStep).mockClear()
      await post(`/api/games/${id}/computer`, failures === 0 ? {} : { failures })
      return vi.mocked(computerStep).mock.lastCall?.[4]
    }
    const easy = await create({ computerLevel: 'easy' })
    expect(await effortOf(easy, 1)).toBe('little')
    expect(await effortOf(easy, 0)).toBe('easy')
    expect(await effortOf(await create(), 0)).toBe('deep')
  }, 30_000)

  it('moves the computer one step for each request, in its own name, until it waits for the person', async () => {
    const { repo, post, create } = await setUp()
    const id = await create()
    let view: View | undefined
    let steps = 0
    for (; steps < 60; steps++) {
      const response = await post(`/api/games/${id}/computer`)
      expect(response.status).toBe(200)
      const next = (await response.json()) as View
      if (next.rev === view?.rev) break
      view = next
    }
    expect(steps).toBeGreaterThan(3)
    expect(steps).toBeLessThan(60)
    expect(view?.computerToMove).toBe(false)
    const game = await repo.findGame(id)
    const computer = game?.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)
    expect(computer?.civilization).not.toBeNull()
    expect(game?.players.find((player) => player.username === 'anna')?.civilization).toBeNull()
    const revisions = await repo.listGameRevisionSummaries(id)
    expect(revisions.slice(-1)[0]?.actor).toEqual({ playerId: COMPUTER_PLAYER_ID, username: 'Computer' })
  })

  it.each([1, 2, 5])('still moves after %i failures, with less thought', async (failures) => {
    const { post, create } = await setUp()
    const id = await create()
    const before = ((await (await post(`/api/games/${id}/computer`)).json()) as View).rev
    const response = await post(`/api/games/${id}/computer`, { failures })
    expect(response.status).toBe(200)
    expect(((await response.json()) as View).rev).toBeGreaterThan(before)
  })

  it('shows the person nothing of what the computer holds: not in any answer, the log or the earlier versions', async () => {
    const { app, repo, anna, post, create } = await setUp()
    const id = await create()
    const started = (await repo.findGame(id)) as GameState
    // Far enough for the computer to hold cards and to be on its turn
    const far = (state: GameState): boolean =>
      state.log.length > 150 && state.battle === null && computerToMove(state, COMPUTER_PLAYER_ID) &&
      (state.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)?.items.filter((item) => item.hidden).length ?? 0) > 4
    await repo.saveGame(playedUntil(started, far))
    let checked = 0
    for (let step = 0; step < 12; step++) {
      const answers = [
        await (await post(`/api/games/${id}/computer`)).text(),
        await (await inject(app, { url: `/api/games/${id}`, headers: bearer(anna) })).text(),
        await (await inject(app, { url: `/api/games/${id}/revisions`, headers: bearer(anna) })).text(),
      ]
      const game = await repo.findGame(id)
      const computer = game?.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)
      // Cards from a deck only: each has an id of its own, where a tech or social policy shares its id with every other copy
      const cards = (computer?.items ?? []).filter((item) => item.hidden)
      const privateLines = game?.log.filter((entry) => entry.playerId === COMPUTER_PLAYER_ID && entry.privateLog !== '' && entry.privateLog !== entry.publicLog) ?? []
      expect(cards.length).toBeGreaterThan(0)
      expect(privateLines.length).toBeGreaterThan(0)
      for (const answer of answers) {
        for (const card of cards) expect(answer).not.toContain(`"${card.id}"`)
        for (const line of privateLines) expect(answer).not.toContain(JSON.stringify(line.privateLog))
        checked++
      }
    }
    expect(checked).toBe(36)

    // The id of a tech or social policy is also in the list of all of them and on the person's own copy, so those are left
    // out of the search. The computer turns its own face up at once: turn them down first, so there are some to find.
    const last = (await repo.findGame(id)) as GameState
    const down = last.players.map((player) => player.playerId !== COMPUTER_PLAYER_ID ? player : {
      ...player,
      techsChosen: player.techsChosen.map((tech) => ({ ...tech, hidden: true })),
      socialPolicies: player.socialPolicies.map((policy) => ({ ...policy, hidden: true })),
    })
    await repo.saveGame({ ...last, players: down })
    const faceDown = down.flatMap((player) => player.playerId === COMPUTER_PLAYER_ID ? [...player.techsChosen, ...player.socialPolicies] : [])
    expect(faceDown.length).toBeGreaterThan(0)
    type Seen = { playerId: string }
    const view = (await (await inject(app, { url: `/api/games/${id}`, headers: bearer(anna) })).json()) as
      { you: Seen; opponents: Seen[]; log: (Seen & { item?: { ownerId: string | null } | null })[] }
    expect(view.opponents.map((player) => player.playerId)).toContain(COMPUTER_PLAYER_ID)
    // The computer's civilization card is public and names its starting tech, face down or not
    const told = JSON.stringify({
      ...view,
      techs: undefined,
      you: undefined,
      opponents: view.opponents.map((player) => player.playerId === COMPUTER_PLAYER_ID ? { ...player, civilization: undefined } : player),
      // The person's own lines keep their own cards
      log: view.log.map((entry) => entry.playerId === view.you.playerId && entry.item?.ownerId === view.you.playerId ? { ...entry, item: undefined } : entry),
    })
    for (const item of faceDown) expect(told).not.toContain(`"${item.id}"`)
  }, 60_000)

  it('answers when the person asks for an undo, also of what the computer did', async () => {
    const { repo, post, create } = await setUp()
    const id = await create()
    const undoable = (state: GameState) => state.log.filter((entry) => entry.username === 'Computer' && entry.assistedActionId !== undefined && entry.superseded !== true)
    await repo.saveGame(playedUntil((await repo.findGame(id)) as GameState, (state) => undoable(state).length > 3 && state.battle === null))
    const line = undoable((await repo.findGame(id)) as GameState).at(-1)
    expect((await post(`/api/games/${id}/undo/${line?.id}`)).status).toBeLessThan(300)
    expect((await post(`/api/games/${id}/computer`)).status).toBe(200)
    const undo = (await repo.findGame(id))?.log.find((entry) => entry.id === line?.id)?.undo
    expect(undo?.votes).toHaveProperty(COMPUTER_PLAYER_ID)
  }, 30_000)

  it('mails nobody when it is ended or deleted either', async () => {
    const { mails, post, create } = await setUp()
    const ended = await create()
    expect((await post(`/api/games/${ended}/end`)).status).toBeLessThan(300)
    expect((await post(`/api/games/${await create()}/delete`)).status).toBe(204)
    expect(mails).toEqual([])
  })

  it('gives the computer another name when the person is called Computer', async () => {
    const { repo, create } = await setUp('Computer')
    const game = await repo.findGame(await create())
    expect(new Set(game?.players.map((player) => player.username)).size).toBe(2)
  })

  it('is moved only by the person who plays it, and only where the computer plays', async () => {
    const { post, create, berit } = await setUp()
    const id = await create()
    expect((await post(`/api/games/${id}/computer`, {}, berit)).status).toBe(403)
    const people = (await (await post('/api/games', { name: 'People', numOfPlayers: 2 })).json()) as { id: string }
    expect((await post(`/api/games/${people.id}/computer`)).status).toBe(409)
    expect((await post('/api/games/nowhere/computer')).status).toBe(404)
  })

  it('cannot be left to the computer, only ended or deleted', async () => {
    const { post, create } = await setUp()
    const id = await create()
    expect((await post(`/api/games/${id}/withdraw`)).status).toBeGreaterThanOrEqual(400)
    expect((await post(`/api/games/${id}/delete`)).status).toBe(204)
  })

  /**
   * A game in the person's Start of Turn, where they hold Counterfeiters and the computer two cancel cards (it keeps a single one
   * for more than a lost coin). `cardsLater` gives the computer its cards only after the event is played.
   */
  async function counterfeited(cardsLater = false) {
    const table = await setUp()
    const { repo, post, create } = table
    const id = await create()
    const started = (await repo.findGame(id))!
    const anna = started.players.find((player) => player.playerId !== COMPUTER_PLAYER_ID)!.playerId
    const position = playedUntil(started, (state) =>
      turnStatus(state).currentTurn >= 2 && turnHolder(state)?.playerId === anna && !computerToMove(state, COMPUTER_PLAYER_ID))
    const event = position.items.find((item) => 'name' in item && item.name === 'Counterfeiters')!
    const cancels = ['Bread and Circuses', 'Jousting Tourney'].map((name) => position.items.find((item) => 'name' in item && item.name === name)!)
    const give = (state: GameState, playerId: string, cards: typeof cancels): GameState => ({
      ...state,
      items: state.items.filter((item) => !cards.some((card) => card.id === item.id)),
      players: state.players.map((player) => player.playerId !== playerId ? player : {
        ...player,
        items: [...player.items, ...cards.map((card) => ({ ...card, hidden: true, ownerId: player.playerId }))],
        stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet: 1 } },
      }),
    })
    const ready = give(give(position, anna, [event]), COMPUTER_PLAYER_ID, cardsLater ? [] : cancels)
    // A revision of its own, so that the saved history has this position and not the new game under its number
    await repo.saveGame({ ...ready, rev: started.rev + 5 })
    const rev = (await repo.findGame(id))!.rev
    const played = await post(`/api/games/${id}/actions`, { action: 'playCard', requestId: 'target', rev, args: { itemId: event.id, targets: [COMPUTER_PLAYER_ID] } })
    expect(played.status).toBe(200)
    if (cardsLater) await repo.saveGame(give((await repo.findGame(id))!, COMPUTER_PLAYER_ID, cancels))
    return { ...table, id }
  }

  const publicLines = async (repo: Awaited<ReturnType<typeof setUp>>['repo'], id: string): Promise<string> =>
    JSON.stringify(await repo.listGameRevisionSummaries(id))

  it('cancels what the person aims at it, by going back to the saved game from before', async () => {
    const { repo, post, id } = await counterfeited()
    expect((await post(`/api/games/${id}/computer`)).status).toBe(200)

    const after = (await repo.findGame(id))!
    expect(after.cancellations?.events).toHaveLength(1)
    expect(after.players.find((player) => player.playerId === COMPUTER_PLAYER_ID)?.stats.coinSources.sheet).toBe(1)
    expect(await publicLines(repo, id)).toContain('Bread and Circuses')
  }, 60_000)

  it('notes a refused cancellation without saying that anything was cancelled', async () => {
    // The saved game from before the event does not have the cards, so each of them is refused
    const { repo, post, id } = await counterfeited(true)
    const before = await publicLines(repo, id)
    for (let ask = 0; ask < 2; ask++) expect((await post(`/api/games/${id}/computer`)).status).toBe(200)

    const after = (await repo.findGame(id))!
    expect(after.computerDeclined).toHaveLength(2)
    expect(after.cancellations?.events ?? []).toHaveLength(0)
    expect(await publicLines(repo, id)).toBe(before)
  }, 60_000)
})
