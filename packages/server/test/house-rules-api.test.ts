/**
 * House rules over HTTP (issue #402): creating a game with catalog and own rules, validation, snapshot isolation,
 * public visibility, counters, the catalog endpoint and the admin routes.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import type { App } from '../src/app.js'
import { createTestApp } from '../src/app.js'
import type { JsonFileRepository } from '../src/store/json-file.js'
import { bearer, inject } from './helpers.js'

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

async function register(username: string): Promise<{ id: string; token: string }> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'hemmelig', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  const body = (await response.json()) as { token: string; player: { id: string } }
  return { id: body.player.id, token: body.token }
}

async function admin(username = 'rules-admin'): Promise<string> {
  const account = await register(username)
  await repo.updatePlayer(account.id, { role: 'admin' })
  return account.token
}

interface Rule { id: string; title: string; description: string; catalogId: string | null }
interface Summary { id: string; name: string; houseRules: Rule[] }

const create = (token: string, payload: Record<string, unknown>) =>
  inject(app, { method: 'POST', url: '/api/games', headers: bearer(token), payload })

const withRules = (name: string, houseRules: unknown) => ({ name, numOfPlayers: 2, houseRules })

describe('creating a game with house rules', () => {
  it('copies catalog rules and keeps own rules, with fresh ids', async () => {
    const { token } = await register('rules-owner')
    const response = await create(
      token,
      withRules('With rules', [
        { catalogId: 'hr-no-tile-13' },
        { title: '  Slow start ', description: ' No attacks before turn 5. ' },
      ]),
    )
    expect(response.status).toBe(201)
    const summary = (await response.json()) as Summary
    expect(summary.houseRules).toEqual([
      {
        id: expect.any(String),
        title: 'No Tile 13',
        description: 'Tile 13 is banned and is not used on the map.',
        catalogId: 'hr-no-tile-13',
        automation: 'noTile13',
      },
      { id: expect.any(String), title: 'Slow start', description: 'No attacks before turn 5.', catalogId: null },
    ])
    expect(new Set(summary.houseRules.map((rule) => rule.id)).size).toBe(2)
    expect((await repo.findGame(summary.id))?.houseRules).toEqual(summary.houseRules)
  })

  it('a game without house rules has an empty list', async () => {
    const { token } = await register('rules-plain')
    const summary = (await (await create(token, { name: 'Plain', numOfPlayers: 2 })).json()) as Summary
    expect(summary.houseRules).toEqual([])
  })

  it.each([
    ['not a list', 'No Tile 13'],
    ['an entry that is not an object', ['hr-no-tile-13']],
    ['an empty title', [{ title: '   ', description: 'Text.' }]],
    ['a title over 60 characters', [{ title: 'x'.repeat(61), description: 'Text.' }]],
    ['no description', [{ title: 'Title' }]],
    ['a blank description', [{ title: 'Title', description: ' ' }]],
    ['a description over 500 characters', [{ title: 'Title', description: 'x'.repeat(501) }]],
    ['a non-string title', [{ title: 5, description: 'Text.' }]],
    ['an unknown catalog id', [{ catalogId: 'hr-nope' }]],
    ['a catalog id that is not a string', [{ catalogId: 7 }]],
    ['the same catalog rule twice', [{ catalogId: 'hr-no-relics' }, { catalogId: 'hr-no-relics' }]],
    [
      'the same own rule twice, whatever the case or spacing',
      [{ title: 'Slow', description: 'No rush.' }, { title: 'slow ', description: 'no  rush.' }],
    ],
    [
      'an own rule that repeats the text of a catalog rule picked in the same request',
      [
        { catalogId: 'hr-no-tile-13' },
        { title: ' NO tile 13', description: 'Tile 13 is banned  and is not used on the map.' },
      ],
    ],
    [
      'a catalog rule picked after an own rule with the same text',
      [
        { title: 'No Tile 13', description: 'Tile 13 is banned and is not used on the map.' },
        { catalogId: 'hr-no-tile-13' },
      ],
    ],
    ['a catalog id with text beside it', [{ catalogId: 'hr-no-relics', title: 'Mine', description: 'Edited.' }]],
  ])('rejects %s and creates no game', async (_label, houseRules) => {
    const { token } = await register('rules-validate')
    const response = await create(token, withRules('Invalid rules', houseRules))
    expect(response.status).toBe(400)
    expect(((await response.json()) as { error: string }).error).toBe('BAD_REQUEST')
    expect(await repo.allGames()).toHaveLength(0)
  })

  it('has no limit on the number of rules, and accepts the boundary lengths', async () => {
    const { token } = await register('rules-limits')
    const rules = Array.from({ length: 60 }, (_, i) => ({
      title: i === 0 ? 'x'.repeat(60) : `Rule ${i}`,
      description: i === 0 ? 'y'.repeat(500) : 'Text.',
    }))
    expect((await create(token, withRules('Many rules', rules))).status).toBe(201)
  })

  it('allows an own rule equal to a catalog rule that was not picked', async () => {
    const { token } = await register('rules-unpicked')
    const response = await create(
      token,
      withRules('Own copy', [
        { catalogId: 'hr-no-relics' },
        { title: 'No Tile 13', description: 'Tile 13 is banned and is not used on the map.' },
      ]),
    )
    expect(response.status).toBe(201)
    const summary = (await response.json()) as Summary
    expect(summary.houseRules.map((rule) => rule.catalogId)).toEqual(['hr-no-relics', null])
  })

  it('refuses a disabled catalog rule', async () => {
    const adminToken = await admin()
    const patch = await inject(app, {
      method: 'PATCH', url: '/api/admin/house-rules/hr-no-relics', headers: bearer(adminToken), payload: { enabled: false },
    })
    expect(patch.status).toBe(200)
    const response = await create(adminToken, withRules('Disabled rule', [{ catalogId: 'hr-no-relics' }]))
    expect(response.status).toBe(400)
  })

  it('a later catalog edit does not change a game that copied the rule', async () => {
    const adminToken = await admin()
    const created = (await (await create(adminToken, withRules('Snapshot', [{ catalogId: 'hr-egypt-wonder' }]))).json()) as Summary
    await inject(app, {
      method: 'PATCH',
      url: '/api/admin/house-rules/hr-egypt-wonder',
      headers: bearer(adminToken),
      payload: { title: 'Changed', description: 'Changed text.', enabled: false },
    })
    const listing = (await (await inject(app, { url: '/api/public/games' })).json()) as Summary[]
    expect(listing.find((game) => game.id === created.id)?.houseRules[0]).toMatchObject({
      title: 'Egypt Wonder',
      description: "Egypt's starting wonder cannot be made obsolete by Monarchy.",
      catalogId: 'hr-egypt-wonder',
    })
  })
})

describe('where house rules show', () => {
  it('the public list, the signed-in list and the game view all carry them', async () => {
    const { token } = await register('rules-show')
    const created = (await (await create(token, withRules('Visible', [{ catalogId: 'hr-no-tile-13' }]))).json()) as Summary

    const publicList = (await (await inject(app, { url: '/api/public/games' })).json()) as Summary[]
    expect(publicList.find((game) => game.id === created.id)?.houseRules).toEqual(created.houseRules)
    const ownList = (await (await inject(app, { url: '/api/games', headers: bearer(token) })).json()) as Summary[]
    expect(ownList.find((game) => game.id === created.id)?.houseRules).toEqual(created.houseRules)
    const view = (await (await inject(app, { url: `/api/games/${created.id}`, headers: bearer(token) })).json()) as Summary
    expect(view.houseRules).toEqual(created.houseRules)
    // A spectator without an account reads them too: rules are public by design.
    const spectator = (await (await inject(app, { url: `/api/games/${created.id}` })).json()) as Summary
    expect(spectator.houseRules).toEqual(created.houseRules)
  })

  it('a private game still lists its rules to a viewer who is not invited', async () => {
    const owner = await register('rules-private-owner')
    await register('rules-private-friend')
    const stranger = await register('rules-private-stranger')
    const created = await create(owner.token, {
      name: 'Private with rules',
      numOfPlayers: 2,
      invitedUsernames: ['rules-private-friend'],
      houseRules: [{ title: 'Secret handshake', description: 'Say hello first.' }],
    })
    expect(created.status).toBe(201)
    const id = ((await created.json()) as Summary).id

    const asStranger = (await (await inject(app, { url: '/api/public/games', headers: bearer(stranger.token) })).json()) as
      (Summary & { mayJoin: boolean })[]
    const listed = asStranger.find((game) => game.id === id)
    expect(listed?.mayJoin).toBe(false)
    expect(listed?.houseRules.map((rule) => rule.title)).toEqual(['Secret handshake'])
    const anonymous = (await (await inject(app, { url: '/api/public/games' })).json()) as Summary[]
    expect(anonymous.find((game) => game.id === id)?.houseRules).toHaveLength(1)
  })
})

describe('GET /api/house-rules/catalog', () => {
  it('needs a signed-in player', async () => {
    expect((await inject(app, { url: '/api/house-rules/catalog' })).status).toBe(401)
  })

  it('lists enabled rules in order, without counters or flags, and hides disabled ones', async () => {
    const adminToken = await admin()
    await inject(app, {
      method: 'PATCH', url: '/api/admin/house-rules/hr-no-relics', headers: bearer(adminToken), payload: { enabled: false },
    })
    const { token } = await register('rules-reader')
    const response = await inject(app, { url: '/api/house-rules/catalog', headers: bearer(token) })
    expect(response.status).toBe(200)
    const catalog = (await response.json()) as Record<string, unknown>[]
    expect(catalog).toHaveLength(10)
    expect(catalog.map((entry) => entry['id'])).not.toContain('hr-no-relics')
    expect(catalog[0]).toEqual({
      id: 'hr-no-tile-13',
      title: 'No Tile 13',
      description: 'Tile 13 is banned and is not used on the map.',
      automation: 'noTile13',
    })
  })
})

describe('rules the game enforces (issue #477)', () => {
  interface Entry { id: string; title: string; description: string; automation?: string }
  const ENFORCED = [
    ['hr-no-tile-13', 'noTile13'],
    ['hr-no-relics', 'noRelics'],
    ['hr-city-next-to-city-state', 'cityNextToCityState'],
    ['hr-nerf-spain', 'nerfSpain'],
    ['hr-no-marie-curie', 'noMarieCurie'],
    ['hr-free-building', 'freeBuilding'],
    ['hr-nerf-arabs', 'nerfArabs'],
    ['hr-indian-starting-tech', 'indiaMysticism'],
  ] as const

  it('stamps each on a new game with the wording of the catalog list', async () => {
    const { token } = await register('rules-enforced')
    const catalog = (await (await inject(app, { url: '/api/house-rules/catalog', headers: bearer(token) })).json()) as Entry[]
    expect(catalog.filter((entry) => entry.automation !== undefined).map((entry) => [entry.id, entry.automation])).toEqual(ENFORCED)
    const response = await create(token, withRules('Enforced', ENFORCED.map(([catalogId]) => ({ catalogId }))))
    expect(response.status).toBe(201)
    const rules = ((await response.json()) as { houseRules: (Entry & { catalogId: string })[] }).houseRules
    expect(rules.map((rule) => [rule.catalogId, rule.automation])).toEqual(ENFORCED)
    for (const rule of rules) {
      expect(catalog.find((entry) => entry.id === rule.catalogId)).toMatchObject({ title: rule.title, description: rule.description })
    }
  })

  it('cannot be asked for by automation name, only picked from the list', async () => {
    const { token } = await register('rules-by-name')
    expect((await create(token, withRules('By name', [{ automation: 'nerfSpain' }]))).status).toBe(400)
  })

  // The stored row of Nerf Arabs still has its older wording; what creators see is the engine's
  const SHOWN = { title: 'Nerf Arabs', description: 'The Arabs start with 2 random resources from the market instead of 4.' }

  it('lets no other rule be created with, or edited into, the wording it is shown under', async () => {
    const adminToken = await admin()
    const headers = bearer(adminToken)
    const post = (payload: unknown) => inject(app, { method: 'POST', url: '/api/admin/house-rules', headers, payload })
    const patch = (payload: unknown) =>
      inject(app, { method: 'PATCH', url: '/api/admin/house-rules/hr-egypt-wonder', headers, payload })
    expect((await post(SHOWN)).status).toBe(409)
    expect((await post({ title: 'nerf  arabs', description: SHOWN.description.toUpperCase() })).status).toBe(409)
    expect((await patch(SHOWN)).status).toBe(409)
    // Half at a time: the second edit is the one that would make them alike
    expect((await patch({ title: SHOWN.title })).status).toBe(200)
    expect((await patch({ description: SHOWN.description })).status).toBe(409)
  })

  it('offers only the enforced one when a stored rule already has that wording', async () => {
    await repo.createHouseRuleCatalogEntry({
      id: 'hr-copy', ...SHOWN, enabled: true, position: 99, useCount: 0, createdAt: '2026-12-20T00:00:00.000Z',
    })
    const adminToken = await admin()
    const headers = bearer(adminToken)
    const offered = async () => {
      const response = await inject(app, { url: '/api/house-rules/catalog', headers })
      return ((await response.json()) as Entry[]).filter((entry) => entry.title === SHOWN.title).map((entry) => entry.id)
    }
    expect(await offered()).toEqual(['hr-nerf-arabs'])
    // The admin still sees both, and with the enforced one hidden the other is an ordinary text rule again
    const listed = (await (await inject(app, { url: '/api/admin/house-rules', headers })).json()) as Entry[]
    expect(listed.map((entry) => entry.id)).toContain('hr-copy')
    await inject(app, { method: 'PATCH', url: '/api/admin/house-rules/hr-nerf-arabs', headers, payload: { enabled: false } })
    expect(await offered()).toEqual(['hr-copy'])
  })

  it('refuses an admin edit of its text, and still lets it be hidden', async () => {
    const adminToken = await admin()
    const patch = (payload: Record<string, unknown>) =>
      inject(app, { method: 'PATCH', url: '/api/admin/house-rules/hr-nerf-arabs', headers: bearer(adminToken), payload })
    expect((await patch({ description: 'The Arabs start with nothing.' })).status).toBe(400)
    expect((await patch({ title: 'Changed' })).status).toBe(400)
    const hidden = await patch({ enabled: false })
    expect(hidden.status).toBe(200)
    expect(await hidden.json()).toMatchObject({ automation: 'nerfArabs', enabled: false })
    const listed = (await (await inject(app, { url: '/api/admin/house-rules', headers: bearer(adminToken) })).json()) as Entry[]
    expect(listed.find((entry) => entry.id === 'hr-nerf-arabs')).toMatchObject({
      title: 'Nerf Arabs',
      description: 'The Arabs start with 2 random resources from the market instead of 4.',
      automation: 'nerfArabs',
    })
  })
})

describe('admin house rule routes', () => {
  it('turn away a player who is not an admin, and an anonymous caller', async () => {
    const { token } = await register('rules-user')
    const calls: [string, string, unknown?][] = [
      ['GET', '/api/admin/house-rules'],
      ['POST', '/api/admin/house-rules', { title: 'T', description: 'D' }],
      ['PATCH', '/api/admin/house-rules/hr-no-relics', { enabled: false }],
      ['GET', '/api/admin/house-rules/usage'],
    ]
    for (const [method, url, payload] of calls) {
      const forbidden = await inject(app, { method, url, headers: bearer(token), ...(payload === undefined ? {} : { payload }) })
      expect(forbidden.status, `${method} ${url}`).toBe(403)
      const anonymous = await inject(app, { method, url, ...(payload === undefined ? {} : { payload }) })
      expect(anonymous.status, `${method} ${url}`).toBe(401)
    }
    // And nothing was changed by the refused PATCH
    expect((await repo.findHouseRuleCatalogEntry('hr-no-relics'))?.enabled).toBe(true)
  })

  it('list the whole catalog, disabled rules and use counts included', async () => {
    const adminToken = await admin()
    await inject(app, {
      method: 'PATCH', url: '/api/admin/house-rules/hr-no-relics', headers: bearer(adminToken), payload: { enabled: false },
    })
    const response = await inject(app, { url: '/api/admin/house-rules', headers: bearer(adminToken) })
    const catalog = (await response.json()) as { id: string; enabled: boolean; useCount: number; position: number }[]
    expect(catalog).toHaveLength(11)
    expect(catalog.find((entry) => entry.id === 'hr-no-relics')).toMatchObject({ enabled: false, useCount: 0, position: 2 })
  })

  it('add a rule that creators can then use, at the end by default', async () => {
    const adminToken = await admin()
    const added = await inject(app, {
      method: 'POST',
      url: '/api/admin/house-rules',
      headers: bearer(adminToken),
      payload: { title: ' Fast game ', description: ' Play at speed. ' },
    })
    expect(added.status).toBe(201)
    const entry = (await added.json()) as { id: string; title: string; description: string; position: number; enabled: boolean; useCount: number }
    expect(entry).toMatchObject({ title: 'Fast game', description: 'Play at speed.', position: 12, enabled: true, useCount: 0 })
    const game = await create(adminToken, withRules('Uses new rule', [{ catalogId: entry.id }]))
    expect(game.status).toBe(201)
    expect((await repo.findHouseRuleCatalogEntry(entry.id))?.useCount).toBe(1)
  })

  it('edit title, description and order, and refuse bad input', async () => {
    const adminToken = await admin()
    const patch = (payload: unknown, id = 'hr-boost-economic-victory') =>
      inject(app, { method: 'PATCH', url: `/api/admin/house-rules/${id}`, headers: bearer(adminToken), payload })
    const ok = await patch({ title: 'More loot', description: 'Two loot per coin.', position: 1 })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ id: 'hr-boost-economic-victory', title: 'More loot', position: 1 })
    const catalog = (await (await inject(app, { url: '/api/house-rules/catalog', headers: bearer(adminToken) })).json()) as { id: string }[]
    expect(catalog[0]?.id).toBe('hr-boost-economic-victory')

    expect((await patch({ title: '' })).status).toBe(400)
    expect((await patch({ description: 'x'.repeat(501) })).status).toBe(400)
    expect((await patch({ enabled: 'no' })).status).toBe(400)
    expect((await patch({ position: 1.5 })).status).toBe(400)
    expect((await patch({})).status).toBe(400)
    expect((await patch({ title: 'x' }, 'hr-unknown')).status).toBe(404)
    const bad = await inject(app, {
      method: 'POST', url: '/api/admin/house-rules', headers: bearer(adminToken), payload: { title: 'Only title' },
    })
    expect(bad.status).toBe(400)
  })

  it('count every use, catalog or typed, and list the raw text newest first', async () => {
    const adminToken = await admin()
    const { token } = await register('rules-counter')
    await create(token, withRules('Count one', [{ catalogId: 'hr-no-tile-13' }, { title: 'No  rush', description: 'No early attacks.' }]))
    await create(adminToken, withRules('Count two', [{ catalogId: 'hr-no-tile-13' }, { title: 'no rush', description: 'No  early attacks.' }]))

    const catalog = (await (await inject(app, { url: '/api/admin/house-rules', headers: bearer(adminToken) })).json()) as
      { id: string; useCount: number }[]
    expect(catalog.find((entry) => entry.id === 'hr-no-tile-13')?.useCount).toBe(2)
    expect(catalog.find((entry) => entry.id === 'hr-no-relics')?.useCount).toBe(0)

    const response = await inject(app, { url: '/api/admin/house-rules/usage', headers: bearer(adminToken) })
    expect(response.status).toBe(200)
    const usage = (await response.json()) as { title: string; description: string; count: number; catalogId: string | null; clusterId: string | null }[]
    expect(usage).toHaveLength(2)
    const tile = usage.find((group) => group.catalogId === 'hr-no-tile-13')
    expect(tile).toMatchObject({ count: 2, clusterId: null })
    const rush = usage.find((group) => group.catalogId === null)
    // Raw text, as typed: one of the two spellings (which is the newest depends on the clock, so either).
    expect(rush?.count).toBe(2)
    expect(['No  rush', 'no rush']).toContain(rush?.title)
    expect(['No early attacks.', 'No  early attacks.']).toContain(rush?.description)
  })

  it('refuse a catalog rule whose text another entry already has, on create and on edit', async () => {
    const adminToken = await admin()
    const post = (payload: Record<string, unknown>) =>
      inject(app, { method: 'POST', url: '/api/admin/house-rules', headers: bearer(adminToken), payload })
    // Same text as the seeded 'No Relics', other case and spacing
    const duplicate = await post({ title: 'no  RELICS', description: 'Map tiles with relics are  not used.' })
    expect(duplicate.status).toBe(409)

    const fresh = (await (await post({ title: 'Fresh', description: 'Fresh text.' })).json()) as { id: string }
    const edit = await inject(app, {
      method: 'PATCH',
      url: `/api/admin/house-rules/${fresh.id}`,
      headers: bearer(adminToken),
      payload: { title: 'No Relics', description: 'Map tiles with relics are not used.' },
    })
    expect(edit.status).toBe(409)
    // Editing a rule to its own text is not a clash
    const same = await inject(app, {
      method: 'PATCH', url: `/api/admin/house-rules/${fresh.id}`, headers: bearer(adminToken), payload: { title: 'Fresh' },
    })
    expect(same.status).toBe(200)
  })

  it('set the whole catalog order in one request, and refuse a list that is not every rule once', async () => {
    const adminToken = await admin()
    const list = async () =>
      (await (await inject(app, { url: '/api/admin/house-rules', headers: bearer(adminToken) })).json()) as { id: string }[]
    const ids = (await list()).map((entry) => entry.id)
    const put = (payload: unknown) =>
      inject(app, { method: 'PUT', url: '/api/admin/house-rules/order', headers: bearer(adminToken), payload })

    const reversed = [...ids].reverse()
    const ok = await put({ ids: reversed })
    expect(ok.status).toBe(200)
    expect((await list()).map((entry) => entry.id)).toEqual(reversed)

    for (const bad of [ids.slice(1), [...ids, ids[0]], [...ids.slice(1), 'hr-unknown']]) {
      expect((await put({ ids: bad })).status).toBe(409)
    }
    expect((await put({ ids: 'nope' })).status).toBe(400)
    expect((await put({ ids: [1, 2] })).status).toBe(400)
    // Nothing changed after the refusals
    expect((await list()).map((entry) => entry.id)).toEqual(reversed)

    const player = await register('not-an-admin')
    const forbidden = await inject(app, {
      method: 'PUT', url: '/api/admin/house-rules/order', headers: bearer(player.token), payload: { ids: reversed },
    })
    expect(forbidden.status).toBe(403)
  })
})

describe('invisible characters in rule text', () => {
  it('are removed, so a rule that differs only by them is a duplicate', async () => {
    const { token } = await register('rules-invisible')
    const response = await create(
      token,
      withRules('Invisible', [{ catalogId: 'hr-no-relics' }, { title: 'No Relics\u202E', description: 'Map tiles with relics\u200B are not used.' }]),
    )
    expect(response.status).toBe(400)

    const stored = await create(token, withRules('Invisible clean', [{ title: 'No\u202E rush\u200B', description: 'Cafe\u0301' }]))
    expect(stored.status).toBe(201)
    const rules = ((await stored.json()) as Summary).houseRules
    expect(rules.map((rule) => [rule.title, rule.description])).toEqual([['No rush', 'Caf\u00E9']])
  })
})
