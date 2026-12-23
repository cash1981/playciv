/**
 * A Great Person killed by Mass Defection over HTTP (issue #470): the question, what each client can read while it is
 * open, and the answer that carries out the kill. The rules are in `packages/engine/test/great-person-kill.test.ts`.
 */

import type { App } from '../src/app.js'
import { beforeEach, describe, expect, it } from 'vitest'

import { findBoardAsset, mapTop, placePiece, slotOrigin, SQUARE_SIZE, unwrap } from '@civ/engine'
import type { GameState } from '@civ/engine'

import { createTestApp } from '../src/app.js'
import type { OutgoingEmail } from '../src/mail.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { inject } from './helpers.js'

let app: App
let repo: JsonFileRepository
let sent: OutgoingEmail[]
let now: Date

beforeEach(async () => {
  sent = []
  now = new Date('2026-12-23T12:00:00.000Z')
  const created = await createTestApp({
    mailer: { send: async (email) => { sent.push(email) } },
    appOrigin: 'https://playciv.app',
    now: () => now,
  })
  app = created.app
  repo = created.repo
})

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

async function register(username: string): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'secret', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { token: string }).token
}

const post = (token: string, url: string, payload: unknown) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

interface View {
  readonly rev: number
  readonly pendingKills: readonly { readonly recordId: string; readonly yours: boolean }[]
}

const view = async (gameId: string, token: string): Promise<View> =>
  (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(token) })).json<View>()

const put = (state: GameState, playerId: string, assetId: string, column: number, row: number): GameState => {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId,
    assetId,
    x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
}

describe('a Great Person kill over HTTP', () => {
  it.each([
    { table: 'turn-based', live: false },
    { table: 'live', live: true },
  ])('$table: asks the owner, hides the card until they answer, then kills the marker and discards it', async ({ live }) => {
    const tokens = [await register('kill-a'), await register('kill-b')]
    const created = await inject(app, { method: 'POST', url: '/api/games', headers: bearer(tokens[0] as string), payload: { name: 'kill', numOfPlayers: 2 } })
    const gameId = (await created.json() as { id: string }).id
    await post(tokens[1] as string, `/api/games/${gameId}/join`, {})

    let state = (await repo.findGame(gameId)) as GameState
    const attacker = state.players.find((player) => player.yourTurn)!
    const owner = state.players.find((player) => player.playerId !== attacker.playerId)!
    const attackerToken = (attacker.username === 'kill-a' ? tokens[0] : tokens[1]) as string
    const ownerToken = (attackerToken === tokens[0] ? tokens[1] : tokens[0]) as string
    const [x, y] = slotOrigin(state.board, state.board.slots[0]!)
    state = unwrap(placePiece(state, { playerId: owner.playerId, assetId: 'tiles/america', x, y }))
    state = put(state, owner.playerId, 'great people/artist', 1, 1)
    state = put(state, attacker.playerId, `figures/${attacker.color!.toLowerCase()}army`, 1, 2)
    const marker = state.board.pieces.find((piece) => piece.assetId === 'great people/artist')!
    const twain = state.items.find((item) => item.kind === 'greatperson' && item.name === 'Mark Twain')!
    const defection = state.items.find((item) => item.kind !== 'greatperson' && 'name' in item && item.name === 'Mass Defection')!
    state = {
      ...state,
      live,
      items: state.items.filter((item) => item.id !== twain.id && item.id !== defection.id),
      players: state.players.map((player) => ({
        ...player,
        items: [...player.items, { ...(player.playerId === owner.playerId ? twain : defection), hidden: true, ownerId: player.playerId }],
      })),
    }
    await repo.saveGame(state)
    for (const phase of ['TRADE', 'CM']) await post(attackerToken, `/api/games/${gameId}/turns/done`, { phase })

    // Joining used the held game mail; opening the game re-arms it
    now = new Date(now.getTime() + 1000)
    for (const token of tokens) await view(gameId, token)
    sent.length = 0

    const played = await post(attackerToken, `/api/games/${gameId}/actions`, {
      action: 'playCard',
      requestId: 'strike',
      rev: (await view(gameId, attackerToken)).rev,
      args: { itemId: defection.id, targets: [owner.playerId], defection: { column: 1, row: 1, pieceIds: [marker.id] } },
    })
    expect([played.status, played.status === 200 ? '' : JSON.stringify(await played.json())]).toStrictEqual([200, ''])

    const open = await view(gameId, attackerToken)
    expect(open.pendingKills).toMatchObject([{ recordId: 'strike', yours: false }])
    expect(JSON.stringify(open)).not.toContain('Mark Twain')
    expect((await view(gameId, ownerToken)).pendingKills[0]?.yours).toBe(true)

    // A live table gets no game mail: the page asks
    expect(sent.map((mail) => [mail.to, mail.subject])).toEqual(live ? [] : [[`${owner.username}@example.com`, 'Your vote is needed']])
    // Only the player who must vote is mailed, with nothing the table does not already see
    for (const mail of sent) {
      expect(mail.text).toContain(`${attacker.username} played Mass Defection against ${owner.username}'s artist great person`)
      expect(mail.text).toContain(`https://playciv.app/game/${gameId}`)
      expect(mail.text).not.toContain('Mark Twain')
    }

    const url = `/api/games/${gameId}/kills/strike/pass`
    expect((await post(attackerToken, url, { rev: open.rev })).status).not.toBe(200)
    expect((await post(ownerToken, url, { rev: open.rev - 1 })).status).toBe(409)
    expect((await post(ownerToken, url, { rev: open.rev })).status).toBe(200)

    const after = (await repo.findGame(gameId)) as GameState
    expect(after.board.pieces.some((piece) => piece.id === marker.id)).toBe(false)
    expect(after.items.at(-1)?.id).toBe(twain.id)
    expect((await view(gameId, attackerToken)).pendingKills).toEqual([])
    expect(sent).toHaveLength(live ? 0 : 1)
  })
})
