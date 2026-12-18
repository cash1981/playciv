/**
 * House rules storage (issue #402), run against both repositories: the seeded catalog, edits, and the use record a
 * created game leaves. D1 runs on the `node:sqlite` adapter over the real migrations.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createGame } from '@civ/engine'
import type { GameState, HouseRule } from '@civ/engine'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createGameRevision } from '../src/context.js'
import { D1Repository } from '../src/store/d1.js'
import { SEED_HOUSE_RULE_CATALOG, normalizedRuleKey } from '../src/store/house-rules.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import type { Repository } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { readMigrations } from './migrations.js'

const schema = readMigrations()
const ACTOR = { id: 'p1', username: 'Alice' }

interface Fixture {
  readonly repo: Repository
  reopen(): Promise<Repository>
  close(): Promise<void>
}

const implementations: readonly [string, () => Promise<Fixture>][] = [
  [
    'JsonFileRepository',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'civ-house-rules-'))
      const filePath = join(directory, 'state.json')
      const repo = new JsonFileRepository({ filePath, debounceMs: 0 })
      return {
        repo,
        reopen: async () => {
          await repo.flush()
          const reopened = new JsonFileRepository({ filePath })
          await reopened.load()
          return reopened
        },
        close: async () => {
          await repo.flush()
          await rm(directory, { recursive: true, force: true })
        },
      }
    },
  ],
  [
    'D1Repository',
    async () => {
      const adapter = await createD1Adapter(schema)
      return {
        repo: new D1Repository(adapter.db),
        reopen: async () => new D1Repository(adapter.db),
        close: async () => adapter.close(),
      }
    },
  ],
]

const gameWith = (name: string, createdAt: string, houseRules: readonly HouseRule[]): GameState =>
  createGame({ name, numOfPlayers: 2, seed: `${name}:seed`, createdAt, houseRules })

async function create(repo: Repository, game: GameState): Promise<boolean> {
  return repo.saveGameWithRevision(game, createGameRevision(undefined, game, ACTOR, game.createdAt ?? '', 'Game created'), null)
}

describe('normalizedRuleKey', () => {
  it('ignores case, outer whitespace and runs of whitespace, in title and description alike', () => {
    expect(normalizedRuleKey('  No  Tile\t13 ', 'Tile 13\n is   banned. ')).toBe('no tile 13\ntile 13 is banned.')
  })

  it('keeps different wording apart', () => {
    expect(normalizedRuleKey('No Tile 13', 'Banned.')).not.toBe(normalizedRuleKey('No Tile 13', 'Banned!'))
  })
})

describe.each(implementations)('house rule storage: %s', (_name, make) => {
  let fixture: Fixture
  let repo: Repository

  beforeEach(async () => {
    fixture = await make()
    repo = fixture.repo
  })

  afterEach(async () => {
    await fixture.close()
  })

  it('starts with the eleven seeded rules in order, all enabled and unused', async () => {
    const catalog = await repo.listHouseRuleCatalog()
    expect(catalog.map((entry) => entry.title)).toEqual([
      'No Tile 13',
      'No Relics',
      'City next to city state',
      'Advanced Variant',
      'Egypt Wonder',
      'Nerf Spain',
      'No Marie Curie',
      'Free building',
      'Boost economic victory',
      'Nerf Arabs',
      'Indian starting tech',
    ])
    expect(catalog.map((entry) => entry.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(catalog.every((entry) => entry.enabled && entry.useCount === 0)).toBe(true)
    expect(catalog[0]?.id).toBe('hr-no-tile-13')
  })

  it('the seed is the same text in the migration and in the JSON-file repository', async () => {
    expect(await repo.listHouseRuleCatalog({ includeDisabled: true })).toEqual(SEED_HOUSE_RULE_CATALOG)
  })

  it('edits, disables and reorders a rule; disabled ones leave the creators list only', async () => {
    const edited = await repo.updateHouseRuleCatalogEntry('hr-no-relics', { title: 'Relic-free', position: 20 })
    expect(edited).toMatchObject({ id: 'hr-no-relics', title: 'Relic-free', position: 20, enabled: true, description: 'Map tiles with relics are not used.' })

    await repo.updateHouseRuleCatalogEntry('hr-nerf-spain', { enabled: false })
    const forCreators = await repo.listHouseRuleCatalog()
    expect(forCreators.map((entry) => entry.id)).not.toContain('hr-nerf-spain')
    expect(forCreators.at(-1)?.id).toBe('hr-no-relics')
    const forAdmin = await repo.listHouseRuleCatalog({ includeDisabled: true })
    expect(forAdmin.find((entry) => entry.id === 'hr-nerf-spain')?.enabled).toBe(false)

    expect(await repo.updateHouseRuleCatalogEntry('hr-nope', { title: 'x' })).toBeUndefined()
  })

  it('numbers the whole catalog 1..n in the order given, in one step', async () => {
    const ids = (await repo.listHouseRuleCatalog({ includeDisabled: true })).map((entry) => entry.id)
    const reversed = [...ids].reverse()
    await repo.reorderHouseRuleCatalog(reversed)
    const after = await repo.listHouseRuleCatalog({ includeDisabled: true })
    expect(after.map((entry) => entry.id)).toEqual(reversed)
    expect(after.map((entry) => entry.position)).toEqual(ids.map((_id, index) => index + 1))
  })

  it('adds a rule, and refuses a taken id', async () => {
    const entry = {
      id: 'hr-new', title: 'New', description: 'Text.', enabled: true, position: 12, useCount: 0,
      createdAt: '2026-12-18T00:00:00.000Z',
    }
    expect(await repo.createHouseRuleCatalogEntry(entry)).toBe('created')
    expect(await repo.createHouseRuleCatalogEntry({ ...entry, title: 'Other' })).toBe('id-taken')
    expect(await repo.findHouseRuleCatalogEntry('hr-new')).toEqual(entry)
  })

  it('refuses a rule whose normalised text is already in the catalog, also when the requests race', async () => {
    // Every seed text, so the key the migration computes in SQL is the one `normalizedRuleKey` computes.
    for (const seeded of SEED_HOUSE_RULE_CATALOG) {
      const copy = { ...seeded, id: `${seeded.id}-copy`, title: ` ${seeded.title.toUpperCase()} `, description: seeded.description.replace(/ /g, '  ') }
      expect(await repo.createHouseRuleCatalogEntry(copy)).toBe('text-taken')
    }
    const entry = { id: 'hr-a', title: 'Race', description: 'Same text.', enabled: true, position: 12, useCount: 0, createdAt: '2026-12-18T00:00:00.000Z' }
    const results = await Promise.all([
      repo.createHouseRuleCatalogEntry(entry),
      repo.createHouseRuleCatalogEntry({ ...entry, id: 'hr-b', title: 'race' }),
    ])
    expect([...results].sort()).toEqual(['created', 'text-taken'])
  })

  it('refuses an edit that makes a rule the same text as another, and still edits its own text', async () => {
    expect(await repo.updateHouseRuleCatalogEntry('hr-no-relics', { title: 'no tile 13', description: 'Tile 13 is banned and is not used on the map.' })).toBe('text-taken')
    expect(await repo.updateHouseRuleCatalogEntry('hr-no-relics', { title: 'NO RELICS' })).toMatchObject({ title: 'NO RELICS' })
    // The freed text can be used again
    expect(await repo.updateHouseRuleCatalogEntry('hr-no-relics', { title: 'Relic-free' })).toMatchObject({ title: 'Relic-free' })
    expect(await repo.createHouseRuleCatalogEntry({
      id: 'hr-again', title: 'No Relics', description: 'Map tiles with relics are not used.', enabled: true, position: 12,
      useCount: 0, createdAt: '2026-12-18T00:00:00.000Z',
    })).toBe('created')
  })

  it('creating a game records one use row per rule and bumps the catalog count', async () => {
    const game = gameWith('Counted', '2026-12-18T10:00:00.000Z', [
      { id: 'r1', title: 'No Tile 13', description: 'Tile 13 is banned and is not used on the map.', catalogId: 'hr-no-tile-13' },
      { id: 'r2', title: 'Own rule', description: 'No early attacks.', catalogId: null },
    ])
    expect(await create(repo, game)).toBe(true)

    expect((await repo.findHouseRuleCatalogEntry('hr-no-tile-13'))?.useCount).toBe(1)
    const usage = await repo.houseRuleUsage()
    expect(usage.map((group) => [group.title, group.count, group.catalogId])).toEqual(
      expect.arrayContaining([
        ['No Tile 13', 1, 'hr-no-tile-13'],
        ['Own rule', 1, null],
      ]),
    )
    expect(usage).toHaveLength(2)
  })

  it('a game without rules leaves no record', async () => {
    expect(await create(repo, gameWith('Plain', '2026-12-18T10:00:00.000Z', []))).toBe(true)
    expect(await repo.houseRuleUsage()).toEqual([])
  })

  it('groups the same wording across games, keeps the raw text of the newest, and orders newest first', async () => {
    await create(repo, gameWith('First', '2026-12-18T10:00:00.000Z', [
      { id: 'a', title: 'No  rush', description: 'No attacks before turn 5.', catalogId: null },
    ]))
    await create(repo, gameWith('Second', '2026-12-19T10:00:00.000Z', [
      { id: 'b', title: 'no rush', description: 'no attacks before  turn 5.', catalogId: null },
      { id: 'c', title: 'Fresh', description: 'Newest rule.', catalogId: null },
    ]))
    const usage = await repo.houseRuleUsage()
    const rush = usage.find((group) => group.normalizedKey === normalizedRuleKey('No rush', 'No attacks before turn 5.'))
    expect(rush).toMatchObject({
      count: 2,
      title: 'no rush',
      description: 'no attacks before  turn 5.',
      firstUsedAt: '2026-12-18T10:00:00.000Z',
      lastUsedAt: '2026-12-19T10:00:00.000Z',
      clusterId: null,
    })
    // Both are newest at the 19th; the tie breaks on the key, so the order is stable.
    expect(usage.map((group) => group.title)).toEqual(['Fresh', 'no rush'])
  })

  it('keeps the most used texts when there are more than the list holds, not the newest', async () => {
    const popular = { title: 'Popular', description: 'Used in two games.', catalogId: null }
    await create(repo, gameWith('Old A', '2026-12-01T10:00:00.000Z', [{ id: 'p1', ...popular }]))
    await create(repo, gameWith('Old B', '2026-12-02T10:00:00.000Z', [{ id: 'p2', ...popular }]))
    const oneOffs = Array.from({ length: 1000 }, (_unused, index): HouseRule => ({
      id: `o${index}`, title: `One-off ${index}`, description: 'Used once.', catalogId: null,
    }))
    await create(repo, gameWith('Many', '2026-12-18T10:00:00.000Z', oneOffs))
    const usage = await repo.houseRuleUsage()
    expect(usage).toHaveLength(1000)
    expect(usage.some((group) => group.title === 'Popular' && group.count === 2)).toBe(true)
    // Listed newest first still: the one-offs share the newest time, so the popular text comes last.
    expect(usage[usage.length - 1]?.title).toBe('Popular')
  })

  it('a duplicate game id counts nothing', async () => {
    const game = gameWith('Twice', '2026-12-18T10:00:00.000Z', [
      { id: 'r1', title: 'No Relics', description: 'x', catalogId: 'hr-no-relics' },
    ])
    expect(await create(repo, game)).toBe(true)
    expect(await create(repo, game)).toBe(false)
    expect((await repo.findHouseRuleCatalogEntry('hr-no-relics'))?.useCount).toBe(1)
    expect((await repo.houseRuleUsage())[0]?.count).toBe(1)
  })

  it('re-creating a deleted game id does not count its rules a second time', async () => {
    const game = gameWith('Recreated', '2026-12-18T10:00:00.000Z', [
      { id: 'r1', title: 'No Relics', description: 'x', catalogId: 'hr-no-relics' },
    ])
    expect(await create(repo, game)).toBe(true)
    expect(await repo.deleteGame(game.id)).toBe(true)
    // The use record outlives the game, so the same (game, position) row already exists
    expect(await create(repo, game)).toBe(true)
    expect((await repo.findHouseRuleCatalogEntry('hr-no-relics'))?.useCount).toBe(1)
    expect((await repo.houseRuleUsage())[0]?.count).toBe(1)
  })

  it('keeps catalog edits, counts and usage through a restart', async () => {
    await repo.updateHouseRuleCatalogEntry('hr-no-relics', { enabled: false })
    await create(repo, gameWith('Persisted', '2026-12-18T10:00:00.000Z', [
      { id: 'r1', title: 'No Tile 13', description: 'x', catalogId: 'hr-no-tile-13' },
    ]))
    const reopened = await fixture.reopen()
    expect((await reopened.findHouseRuleCatalogEntry('hr-no-relics'))?.enabled).toBe(false)
    expect((await reopened.findHouseRuleCatalogEntry('hr-no-tile-13'))?.useCount).toBe(1)
    expect(await reopened.houseRuleUsage()).toHaveLength(1)
    expect((await reopened.findGame((await reopened.allGames())[0]?.id ?? ''))?.houseRules).toHaveLength(1)
  })
})
