/**
 * Playing a card through `POST /api/games/:gameId/actions` with `args`. The rules are
 * in `packages/engine/test/assisted-play-card.test.ts`; this checks the route's own
 * work: the strict shape of `args`, the 409 on a stale revision, and that nothing
 * about a hand reaches another player.
 */

import type { App } from '../src/app.js'
import { beforeEach, describe, expect, it } from 'vitest'

import { SQUARE_SIZE, cultureCellCenter, findBoardAsset, leaderAssetId, mapCellOf, mapTop, markPhasesDone, placePiece, unwrap } from '@civ/engine'
import type { CivItem } from '@civ/engine'

import { createTestApp } from '../src/app.js'
import { parseActionArgs } from '../src/routes/assisted-args.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { inject } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

interface View {
  readonly rev: number
  readonly you: {
    readonly playerId: string
    readonly playableCards: readonly { itemId: string; name: string; status: string; reason: string }[]
  } | null
  readonly assistedActions: readonly { id: string; kind: string; label: string; status: string; text: string }[]
}

async function register(username: string): Promise<string> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'secret', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  return (await response.json() as { token: string }).token
}

const view = async (gameId: string, token: string): Promise<View> =>
  (await inject(app, { url: `/api/games/${gameId}`, headers: bearer(token) })).json<View>()

const post = (token: string, url: string, payload: unknown) =>
  inject(app, { method: 'POST', url, headers: bearer(token), payload })

/** A started two-player game; the starter holds the named card, and Start of Turn is open. */
async function table(cardName: string) {
  const creator = await register(`card-a-${cardName.length}`)
  const created = await inject(app, {
    method: 'POST', url: '/api/games', headers: bearer(creator), payload: { name: 'Cards', numOfPlayers: 2 },
  })
  const gameId = (await created.json() as { id: string }).id
  const joiner = await register(`card-b-${cardName.length}`)
  await post(joiner, `/api/games/${gameId}/join`, {})

  const state = await repo.findGame(gameId)
  if (state === undefined) throw new Error('game missing')
  const starterName = state.players.find((player) => player.yourTurn)?.username
  const starter = starterName === `card-a-${cardName.length}` ? creator : joiner
  const other = starter === creator ? joiner : creator
  const starterId = (await view(gameId, starter)).you?.playerId as string
  const otherId = (await view(gameId, other)).you?.playerId as string

  const card = state.items.find(
    (item) => (item.kind === 'greatperson' || item.kind.startsWith('culture')) && 'name' in item && item.name === cardName,
  )
  if (card === undefined) throw new Error(`no ${cardName} card in the deck`)
  await repo.saveGame({
    ...state,
    items: state.items.filter((item) => item.id !== card.id),
    players: state.players.map((player) =>
      player.playerId === starterId
        ? { ...player, items: [...player.items, { ...card, hidden: true, ownerId: starterId }] }
        // One coin on the Sheet of the others: Counterfeiters has nothing to take without it
        : { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet: 1 } } },
    ),
  })
  return { gameId, starter, other, starterId, otherId, itemId: card.id }
}

const actions = (gameId: string) => `/api/games/${gameId}/actions`

describe('playing a card through the actions route', () => {
  it('lists the card as playable for its owner only', async () => {
    const t = await table('Counterfeiters')
    const mine = await view(t.gameId, t.starter)
    expect(mine.you?.playableCards).toMatchObject([{ itemId: t.itemId, name: 'Counterfeiters', status: 'ready' }])

    const theirs = await view(t.gameId, t.other)
    expect(theirs.you?.playableCards).toEqual([])
    expect(JSON.stringify(theirs)).not.toContain(t.itemId)
    expect(JSON.stringify(theirs)).not.toContain('Counterfeiters')
  })

  it('plays it, names the target in the public line and returns the projection', async () => {
    const t = await table('Counterfeiters')
    const before = await view(t.gameId, t.starter)
    const response = await post(t.starter, actions(t.gameId), {
      action: 'playCard',
      requestId: 'req-1',
      rev: before.rev,
      args: { itemId: t.itemId, targets: [t.otherId] },
    })

    expect(response.status).toBe(200)
    const after = await response.json<View>()
    expect(after.you?.playableCards).toEqual([])
    expect(after.assistedActions[0]).toMatchObject({ id: 'req-1', kind: 'playCard', label: 'Counterfeiters', status: 'applied' })
    expect(after.assistedActions[0]?.text).toMatch(/^card-[ab]-\d+ played Counterfeiters item number #\d+ \(start of turn\), targeting card-[ab]-\d+, so card-[ab]-\d+ discards a coin from Sheet \(0 left\)$/)

    // The other player sees the public line and the discarded card, never an effect
    const theirs = await view(t.gameId, t.other)
    expect(theirs.assistedActions[0]?.text).toBe(after.assistedActions[0]?.text)
    expect(JSON.stringify(theirs)).not.toContain('"effect"')
    const stored = await repo.findGame(t.gameId)
    expect(stored?.discardedItems.some((item) => item.id === t.itemId)).toBe(true)
  })

  it('does it once for the same request id', async () => {
    const t = await table('Counterfeiters')
    const rev = (await view(t.gameId, t.starter)).rev
    const body = { action: 'playCard', requestId: 'req-1', rev, args: { itemId: t.itemId, targets: [t.otherId] } }
    expect((await post(t.starter, actions(t.gameId), body)).status).toBe(200)
    const retry = await post(t.starter, actions(t.gameId), { ...body, rev: rev + 1 })
    expect(retry.status).toBe(200)
    expect((await repo.findGame(t.gameId))?.assistedActions).toHaveLength(1)
  })

  it('gives 409 and changes nothing on a stale revision', async () => {
    const t = await table('Counterfeiters')
    const rev = (await view(t.gameId, t.starter)).rev
    const response = await post(t.starter, actions(t.gameId), {
      action: 'playCard',
      requestId: 'req-1',
      rev: rev - 1,
      args: { itemId: t.itemId, targets: [t.otherId] },
    })
    expect(response.status).toBe(409)
    expect((await repo.findGame(t.gameId))?.discardedItems).toHaveLength(0)
  })

  it('refuses a card the game does not allow, with the engine reason', async () => {
    const t = await table('Counterfeiters')
    const rev = (await view(t.gameId, t.starter)).rev
    const noTarget = await post(t.starter, actions(t.gameId), {
      action: 'playCard', requestId: 'req-1', rev, args: { itemId: t.itemId, targets: [] },
    })
    expect(noTarget.status).toBe(400)
    expect(await noTarget.json()).toMatchObject({ error: 'ASSISTED_ACTION_REJECTED' })

    const outsiderCard = await post(t.other, actions(t.gameId), {
      action: 'playCard', requestId: 'req-2', rev, args: { itemId: t.itemId, targets: [t.starterId] },
    })
    expect(outsiderCard.status).toBe(400)
  })

  it('refuses a malformed args object before it reaches the engine', async () => {
    const t = await table('Counterfeiters')
    const rev = (await view(t.gameId, t.starter)).rev
    const send = (args: unknown, extra: Record<string, unknown> = {}) =>
      post(t.starter, actions(t.gameId), { action: 'playCard', requestId: `req-${Math.random()}`, rev, args, ...extra })

    expect((await send(undefined)).status).toBe(400) // no itemId
    expect((await send('x')).status).toBe(400)
    expect((await send([])).status).toBe(400)
    expect((await send({ itemId: 'bad id!', targets: [] })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: 'nobody' })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: ['a', 'b', 'c', 'd', 'e'] })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [], resource: '' })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [], from: { column: 0 } })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [], to: { column: -1, row: 0 } })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [], to: { column: 0, row: 0, extra: 1 } })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [], from: { column: 0, row: 0 }, to: 'A1' })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [], figureId: 'bad id!' })).status).toBe(400)
    // A movement card's route: one to 12 squares, each a whole column and row, nothing else
    const step = { column: 1, row: 1 }
    for (const route of ['A1', {}, [], [step, 'B2'], [step, null], [step, [1, 2]], [{ column: 1 }], [{ column: -1, row: 0 }], [{ column: 0, row: 0.5 }], [{ ...step, extra: 1 }], [{ column: '1', row: 1 }], Array.from({ length: 13 }, () => step)]) {
      expect((await send({ itemId: t.itemId, targets: [], route })).status).toBe(400)
    }
    // The route is passed on to the engine as sent, in order
    expect(
      parseActionArgs('playCard', { itemId: 'c1', targets: [], from: { column: 2, row: 2 }, to: { column: 3, row: 3 }, route: [{ column: 3, row: 2 }, { column: 3, row: 3 }] }),
    ).toMatchObject({ route: [{ column: 3, row: 2 }, { column: 3, row: 3 }] })
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: [], route: Array.from({ length: 12 }, () => step) })).toMatchObject({
      route: Array.from({ length: 12 }, () => step),
    })
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: [] })).not.toHaveProperty('route')
    for (const convert of [
      'trade',
      { from: 'gold', amount: 1 },
      { from: 'trade', amount: 0 },
      { from: 'trade', amount: 1.5 },
      { from: 'trade', amount: 1000 },
      { from: 'trade', amount: 1, extra: true },
    ]) {
      expect((await send({ itemId: t.itemId, targets: [], convert })).status).toBe(400)
    }
    const spot = { cityPieceId: 'city-1', column: 1, row: 1 }
    for (const harbors of [
      'C1',
      [spot, spot, spot, spot],
      [{ ...spot, extra: 1 }],
      [{ column: 1, row: 1 }],
      [{ ...spot, column: -1 }],
      [{ ...spot, row: 1.5 }],
      [null],
    ]) {
      expect((await send({ itemId: t.itemId, targets: [], harbors })).status).toBe(400)
    }
    for (const discard of ['card-1', [1], [null], ['bad id!'], Array.from({ length: 21 }, (_, index) => `card-${index}`), { 0: 'card-1' }]) {
      expect((await send({ itemId: t.itemId, targets: [], discard })).status).toBe(400)
    }
    for (const units of ['INFANTRY', [1], [''], [null], Array.from({ length: 13 }, () => 'INFANTRY'), { 0: 'INFANTRY' }]) {
      expect((await send({ itemId: t.itemId, targets: [], units })).status).toBe(400)
    }
    for (const coinPicks of ['sheet', [null], [{ targetId: 'x' }], [{ targetId: 'bad id!', source: 'sheet' }], [{ targetId: 'x', source: '' }], [{ targetId: 'x', source: 'sheet', extra: 1 }], [1, 2, 3, 4, 5].map(() => ({ targetId: 'x', source: 'sheet' }))]) {
      expect((await send({ itemId: t.itemId, targets: [], coinPicks })).status).toBe(400)
    }
    for (const disasterSquare of ['C1', { column: 0 }, { column: -1, row: 0 }, { column: 0, row: 0.5 }, { column: 0, row: 0, extra: 1 }]) {
      expect((await send({ itemId: t.itemId, targets: [], disasterSquare })).status).toBe(400)
    }
    for (const defection of ['a', { column: 0, row: 0 }, { column: 0, row: 0, pieceIds: [] }, { column: 0, row: 0, pieceIds: ['bad id!'] }, { column: 0, row: 0, pieceIds: ['a', 'b', 'c'] }, { column: -1, row: 0, pieceIds: ['a'] }, { column: 0, row: 0, pieceIds: ['a'], extra: 1 }, { logId: 'x', column: 0, row: 0 }, [1]]) {
      expect((await send({ itemId: t.itemId, targets: [], defection })).status).toBe(400)
    }
    // A square with one or two figures is passed on to the engine as sent
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: ['bob'], defection: { column: 3, row: 2, pieceIds: ['a', 'b'] } })).toMatchObject({
      defection: { column: 3, row: 2, pieceIds: ['a', 'b'] },
    })
    for (const sabotage of ['a', {}, { pieceIds: [] }, { pieceIds: ['bad id!'] }, { pieceIds: ['a', 'b', 'c'] }, { pieceIds: ['a'], column: 0 }, [1]]) {
      expect((await send({ itemId: t.itemId, targets: [], sabotage })).status).toBe(400)
    }
    // One or two buildings are passed on to the engine as sent
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: ['bob'], sabotage: { pieceIds: ['a', 'b'] } })).toMatchObject({
      sabotage: { pieceIds: ['a', 'b'] },
    })
    for (const horde of ['a', {}, { column: 0, row: 0 }, { column: 0, row: 0, ownerId: 'bob' }, { column: 0, row: 0, ownerId: 'bob', kind: 'scout' }, { column: 0, row: 0, ownerId: 'bad id!', kind: 'army' }, { column: -1, row: 0, ownerId: 'bob', kind: 'army' }, { column: 0, row: 0.5, ownerId: 'bob', kind: 'army' }, { column: 1000, row: 0, ownerId: 'bob', kind: 'city' }, { column: 0, row: 0, ownerId: 'bob', kind: 'army', extra: 1 }, { column: 0, row: 0, ownerId: 1, kind: 'army' }, [1]]) {
      expect((await send({ itemId: t.itemId, targets: [], horde })).status).toBe(400)
    }
    // The square, the owner and the kind are passed on to the engine as sent
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: [], horde: { column: 3, row: 2, ownerId: 'bob', kind: 'city' } })).toMatchObject({
      horde: { column: 3, row: 2, ownerId: 'bob', kind: 'city' },
    })
    for (const policySwitches of ['a', [], [{ from: 'Rationalism' }], [{ from: 'a', to: '' }], [{ from: 1, to: 'b' }], [{ from: 'a', to: 'b', extra: 1 }], [null], { from: 'a', to: 'b' }, ['a'], Array.from({ length: 4 }, () => ({ from: 'a', to: 'b' })), [{ from: 'x'.repeat(41), to: 'b' }]]) {
      expect((await send({ itemId: t.itemId, targets: [], policySwitches })).status).toBe(400)
    }
    // One to three policy switches are passed on to the engine as sent
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: [], policySwitches: [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Pacifism', to: 'Urban Development' }] })).toMatchObject({
      policySwitches: [{ from: 'Rationalism', to: 'Patronage' }, { from: 'Pacifism', to: 'Urban Development' }],
    })
    // Unit decks for Duty and Honor, Nationalism and Patriotism are passed on as sent
    expect(parseActionArgs('playCard', { itemId: 'c1', targets: [], units: ['INFANTRY', 'ARTILLERY'] })).toMatchObject({
      units: ['INFANTRY', 'ARTILLERY'],
    })
    expect((await send({ itemId: t.itemId, targets: [], extra: 1 })).status).toBe(400)
    expect((await send({ itemId: t.itemId, targets: [] }, { family: 'x' })).status).toBe(400)
    // A field of the body that no action reads is refused too, not ignored
    const stray = await send({ itemId: t.itemId, targets: [] }, { foo: 1 })
    expect(stray.status).toBe(400)
    expect(await stray.json()).toMatchObject({ message: 'playCard takes only args, not foo' })
    // An args that is null is not an object, and says so
    const empty = await send(null)
    expect(empty.status).toBe(400)
    expect(await empty.json()).toMatchObject({ message: 'args must be an object' })
    expect((await repo.findGame(t.gameId))?.assistedActions).toHaveLength(0)
  })

  it('carries Frida Kahlo’s discard through the route, and shows the culture hand to its owner only', async () => {
    const t = await table('Frida Kahlo')
    const saved = await repo.findGame(t.gameId)
    if (saved === undefined) throw new Error('missing game')
    const opened = unwrap(markPhasesDone(saved, { playerId: t.starterId, turnNumber: 1, upToPhase: 'TRADE' }))
    // A Japanese leader marker on space 8 (the level II culture deck) and two level I culture cards in the hand
    const assetId = leaderAssetId('Japanese', 'Red')
    const asset = assetId === undefined ? undefined : findBoardAsset(assetId)
    if (assetId === undefined || asset === undefined) throw new Error('missing leader')
    const colored = {
      ...opened,
      players: opened.players.map((candidate) =>
        candidate.playerId === t.starterId
          ? { ...candidate, color: 'Red', civilization: { kind: 'civ', name: 'Japanese' } as unknown as CivItem }
          : candidate,
      ),
    }
    const centre = cultureCellCenter(colored.board, 8)
    const marked = unwrap(placePiece(colored, { playerId: t.starterId, assetId, x: Math.round(centre.x - asset.width / 2), y: 10 }))
    const cards = marked.items.filter((item) => item.sheetName === 'CULTURE_1').slice(0, 2)
    const held = new Set(cards.map((card) => card.id))
    await repo.saveGame({
      ...marked,
      items: marked.items.filter((item) => !held.has(item.id)),
      players: marked.players.map((candidate) =>
        candidate.playerId === t.starterId
          ? { ...candidate, items: [...candidate.items, ...cards.map((card) => ({ ...card, hidden: true, ownerId: t.starterId }))] }
          : candidate,
      ),
    })

    const mine = await view(t.gameId, t.starter)
    const listed = mine.you?.playableCards.find((card) => card.itemId === t.itemId) as unknown as { cultureHand: { itemId: string }[] }
    expect(listed.cultureHand.map((card) => card.itemId).sort()).toEqual([...held].sort())
    expect(JSON.stringify(await view(t.gameId, t.other))).not.toContain('"cultureHand"')

    const [first] = cards
    const response = await post(t.starter, actions(t.gameId), {
      action: 'playCard',
      requestId: 'req-1',
      rev: mine.rev,
      args: { itemId: t.itemId, targets: [], discard: [first?.id] },
    })
    expect(response.status).toBe(200)
    const after = await repo.findGame(t.gameId)
    const hand = after?.players.find((candidate) => candidate.playerId === t.starterId)?.items ?? []
    expect(hand.filter((item) => item.kind.startsWith('culture'))).toHaveLength(2)
    expect(hand.some((item) => item.id === first?.id)).toBe(false)
    expect(after?.discardedItems.some((item) => item.id === first?.id)).toBe(true)
    // The other player's view carries no card name or id of it
    expect(JSON.stringify(await view(t.gameId, t.other))).not.toContain(first?.id as string)
  })

  it('carries Zheng He’s look through the route, and keeps what was seen out of every other view', async () => {
    const t = await table('Zheng He')
    const saved = await repo.findGame(t.gameId)
    if (saved === undefined) throw new Error('missing game')
    const opened = unwrap(markPhasesDone(saved, { playerId: t.starterId, turnNumber: 1, upToPhase: 'TRADE' }))
    const asset = findBoardAsset('resources/hut')
    if (asset === undefined) throw new Error('missing hut asset')
    const withHut = unwrap(
      placePiece(opened, {
        playerId: t.starterId,
        assetId: 'resources/hut',
        x: Math.round(2 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
        y: Math.round(mapTop(opened.board) + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
      }),
    )
    await repo.saveGame(withHut)
    const hut = withHut.items.find((item) => item.sheetName === 'HUTS')
    if (hut === undefined || !('name' in hut)) throw new Error('no hut in the deck')

    const rev = (await view(t.gameId, t.starter)).rev
    const response = await post(t.starter, actions(t.gameId), { action: 'playCard', requestId: 'req-1', rev, args: { itemId: t.itemId, targets: [] } })
    expect(response.status).toBe(200)
    expect(JSON.stringify(await response.json())).toContain(`Zheng He: the hut on C2 is ${hut.name}`)

    const stored = await repo.findGame(t.gameId)
    expect(stored?.underTokens?.map((token) => token.item.id)).toEqual([hut.id])
    const theirs = JSON.stringify(await view(t.gameId, t.other))
    expect(theirs).not.toContain('Zheng He:')
    expect(theirs).not.toContain('underTokens')
    expect(theirs).not.toContain(hut.id)
  })

  it('carries Albert Einstein’s conversion through the route', async () => {
    const t = await table('Albert Einstein')
    const saved = await repo.findGame(t.gameId)
    if (saved === undefined) throw new Error('missing game')
    const opened = unwrap(markPhasesDone(saved, { playerId: t.starterId, turnNumber: 1, upToPhase: 'TRADE' }))
    await repo.saveGame({
      ...opened,
      players: opened.players.map((candidate) =>
        candidate.playerId === t.starterId ? { ...candidate, stats: { ...candidate.stats, trade: 6, culture: 1 } } : candidate,
      ),
    })
    const rev = (await view(t.gameId, t.starter)).rev
    const response = await post(t.starter, actions(t.gameId), {
      action: 'playCard',
      requestId: 'req-1',
      rev,
      args: { itemId: t.itemId, targets: [], convert: { from: 'trade', amount: 4 } },
    })
    expect(response.status).toBe(200)
    const after = await repo.findGame(t.gameId)
    const stats = after?.players.find((candidate) => candidate.playerId === t.starterId)?.stats
    expect(stats).toMatchObject({ trade: 2, culture: 5 })
  })

  it('carries Galileo’s two squares through the route and moves the figures', async () => {
    const t = await table('Galileo Galilei')
    const saved = await repo.findGame(t.gameId)
    if (saved === undefined) throw new Error('missing game')
    const player = saved.players.find((candidate) => candidate.playerId === t.starterId)
    if (player?.color == null) throw new Error('starter has no colour')
    const army = findBoardAsset(`figures/${player.color.toLowerCase()}army`)
    if (army === undefined) throw new Error('missing army')
    const square = saved.board.squareSize
    const opened = unwrap(markPhasesDone(saved, { playerId: t.starterId, turnNumber: 1, upToPhase: 'TRADE' }))
    // The first slot is explored (a tile back has no terrain): Galileo may not land in fog
    const explored = unwrap(
      placePiece(opened, { playerId: t.starterId, assetId: 'tiles/tileback', x: 0, y: mapTop(opened.board) }),
    )
    const placed = unwrap(
      placePiece(explored, {
        playerId: t.starterId,
        assetId: army.id,
        x: Math.round((square - army.width) / 2),
        y: Math.round(mapTop(opened.board) + (square - army.height) / 2),
      }),
    )
    await repo.saveGame(placed)

    const rev = (await view(t.gameId, t.starter)).rev
    const response = await post(t.starter, actions(t.gameId), {
      action: 'playCard',
      requestId: 'req-galileo',
      rev,
      args: {
        itemId: t.itemId,
        targets: [],
        from: { column: 0, row: 0 },
        to: { column: 0, row: 2 },
      },
    })
    expect(response.status).toBe(200)
    const stored = await repo.findGame(t.gameId)
    if (stored === undefined) throw new Error('missing stored game')
    const moved = stored.board.pieces.find((piece) => piece.category === 'figure')
    expect(moved?.movement).toMatchObject({ turn: 1, locked: true })
    expect(moved === undefined ? null : mapCellOf(stored.board, moved)).toEqual({ column: 0, row: 2 })
  })

  it('validates the squares of Steam Power', async () => {
    const t = await table('Counterfeiters')
    const rev = (await view(t.gameId, t.starter)).rev
    const extra = await post(t.starter, actions(t.gameId), {
      action: 'steamPower', requestId: 'req-steam-1', rev, args: { from: { column: 0, row: 0 }, to: { column: 1, row: 1 }, figureId: 'x' },
    })
    expect(extra.status).toBe(400)
    expect(await extra.json()).toMatchObject({ message: 'steamPower takes only from and to, not figureId' })

    const missing = await post(t.starter, actions(t.gameId), {
      action: 'steamPower', requestId: 'req-steam-2', rev, args: { from: { column: 0, row: 0 } },
    })
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ message: 'to is required' })

    const fractional = await post(t.starter, actions(t.gameId), {
      action: 'steamPower', requestId: 'req-steam-3', rev, args: { from: { column: 0.5, row: 0 }, to: { column: 1, row: 1 } },
    })
    expect(fractional.status).toBe(400)
    expect(await fractional.json()).toMatchObject({ message: 'from needs whole column and row numbers' })
  })

  it('carries the coin picks of Counterfeiters through the route, and takes the coin from the counter picked', async () => {
    const t = await table('Counterfeiters')
    const saved = await repo.findGame(t.gameId)
    if (saved === undefined) throw new Error('missing game')
    await repo.saveGame({
      ...saved,
      players: saved.players.map((player) =>
        player.playerId === t.otherId
          ? { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet: 2, pottery: 1 } } }
          : player,
      ),
    })
    const rev = (await view(t.gameId, t.starter)).rev
    const listed = (await view(t.gameId, t.starter)).you?.playableCards.find((card) => card.itemId === t.itemId) as unknown as {
      coinTargets: { playerId: string; counters: { key: string; coins: number }[] }[]
    }
    expect(listed.coinTargets).toMatchObject([{ playerId: t.otherId, counters: [{ key: 'sheet', coins: 2 }, { key: 'pottery', coins: 1 }] }])
    // The counters are the status board's, which every player sees; nothing of the hand goes with them to the other player
    expect(JSON.stringify(await view(t.gameId, t.other))).not.toContain('"coinTargets"')

    const unchosen = await post(t.starter, actions(t.gameId), {
      action: 'playCard', requestId: 'req-1', rev, args: { itemId: t.itemId, targets: [t.otherId] },
    })
    expect(unchosen.status).toBeGreaterThanOrEqual(400)
    const response = await post(t.starter, actions(t.gameId), {
      action: 'playCard', requestId: 'req-2', rev, args: { itemId: t.itemId, targets: [t.otherId], coinPicks: [{ targetId: t.otherId, source: 'pottery' }] },
    })
    expect(response.status).toBe(200)
    const stored = await repo.findGame(t.gameId)
    expect(stored?.players.find((player) => player.playerId === t.otherId)?.stats.coinSources).toMatchObject({ sheet: 2, pottery: 0 })
  })

  it('refuses args for an action that takes none', async () => {
    const t = await table('Counterfeiters')
    const rev = (await view(t.gameId, t.starter)).rev
    const response = await post(t.starter, actions(t.gameId), {
      action: 'chivalry', requestId: 'req-1', rev, args: { itemId: t.itemId },
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ message: 'args does not belong to this action' })
  })
})
