/**
 * Storage of the mail settings and the daily counter (issue #384), run against
 * both repositories. The counter and the choice must survive a restart, so each
 * implementation is also reopened from what it persisted.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { D1Repository } from '../src/store/d1.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import type { Repository } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { readMigrations } from './migrations.js'

const schema = readMigrations()
const DAY = '2026-11-02'
const NEXT_DAY = '2026-11-03'

interface Fixture {
  readonly repo: Repository
  /** A new repository over what the first one stored, as after a restart. */
  reopen(): Promise<Repository>
  close(): Promise<void>
}

const implementations: readonly [string, () => Promise<Fixture>][] = [
  [
    'JsonFileRepository',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'civ-mail-'))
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

describe.each(implementations)('mail settings and counter: %s', (_name, create) => {
  let fixture: Fixture
  let repo: Repository

  beforeEach(async () => {
    fixture = await create()
    repo = fixture.repo
  })

  afterEach(async () => {
    await fixture.close()
  })

  it('starts as Resend with a limit of 100 and nothing sent', async () => {
    expect(await repo.mailState(DAY)).toEqual({
      settings: { defaultProvider: 'resend', dailyLimit: 100 },
      usage: { resend: 0, mailjet: 0 },
    })
  })

  it('keeps the settings and the counts through a restart', async () => {
    await repo.saveMailSettings({ defaultProvider: 'mailjet', dailyLimit: 200 })
    await repo.reserveMailSlots(DAY, 'mailjet', 7, 200)
    await repo.addMailUsage(DAY, 'resend', 3)

    const reopened = await fixture.reopen()

    expect(await reopened.mailState(DAY)).toEqual({
      settings: { defaultProvider: 'mailjet', dailyLimit: 200 },
      usage: { resend: 3, mailjet: 7 },
    })
  })

  it('counts per UTC day, so a new day starts at zero', async () => {
    await repo.reserveMailSlots(DAY, 'resend', 5, 100)

    expect((await repo.mailState(NEXT_DAY)).usage).toEqual({ resend: 0, mailjet: 0 })
    expect(await repo.reserveMailSlots(NEXT_DAY, 'resend', 5, 5)).toBe(5)
    expect((await repo.mailState(DAY)).usage.resend).toBe(5)
  })

  it('overwrites the settings on a second save', async () => {
    await repo.saveMailSettings({ defaultProvider: 'mailjet', dailyLimit: 200 })
    await repo.saveMailSettings({ defaultProvider: 'resend', dailyLimit: 50 })

    expect((await repo.mailState(DAY)).settings).toEqual({ defaultProvider: 'resend', dailyLimit: 50 })
  })

  describe('reserveMailSlots', () => {
    it('grants what is asked while there is room', async () => {
      expect(await repo.reserveMailSlots(DAY, 'resend', 4, 10)).toBe(4)
      expect(await repo.reserveMailSlots(DAY, 'resend', 6, 10)).toBe(6)
      expect((await repo.mailState(DAY)).usage.resend).toBe(10)
    })

    it('grants only the room that is left, then nothing', async () => {
      await repo.reserveMailSlots(DAY, 'resend', 8, 10)

      expect(await repo.reserveMailSlots(DAY, 'resend', 5, 10)).toBe(2)
      expect(await repo.reserveMailSlots(DAY, 'resend', 1, 10)).toBe(0)
      expect((await repo.mailState(DAY)).usage.resend).toBe(10)
    })

    it('grants no more than the limit on the very first reservation of the day', async () => {
      expect(await repo.reserveMailSlots(DAY, 'mailjet', 500, 200)).toBe(200)
    })

    it('grants nothing, and never a negative number, when the limit is below the count', async () => {
      await repo.reserveMailSlots(DAY, 'resend', 30, 100)

      expect(await repo.reserveMailSlots(DAY, 'resend', 5, 10)).toBe(0)
      expect((await repo.mailState(DAY)).usage.resend).toBe(30)
    })

    it('keeps the two providers apart', async () => {
      await repo.reserveMailSlots(DAY, 'resend', 10, 10)

      expect(await repo.reserveMailSlots(DAY, 'mailjet', 3, 10)).toBe(3)
    })

    it('never grants more than the limit to concurrent callers', async () => {
      const grants = await Promise.all(
        Array.from({ length: 10 }, () => repo.reserveMailSlots(DAY, 'resend', 3, 20)),
      )

      expect(grants.reduce((total, grant) => total + grant, 0)).toBe(20)
      expect((await repo.mailState(DAY)).usage.resend).toBe(20)
    })
  })

  it('gives slots back without going below zero', async () => {
    await repo.reserveMailSlots(DAY, 'resend', 5, 100)

    await repo.releaseMailSlots(DAY, 'resend', 2)
    expect((await repo.mailState(DAY)).usage.resend).toBe(3)
    await repo.releaseMailSlots(DAY, 'resend', 50)
    expect((await repo.mailState(DAY)).usage.resend).toBe(0)
    // Releasing on a day with no row is harmless.
    await repo.releaseMailSlots(NEXT_DAY, 'mailjet', 1)
    expect((await repo.mailState(NEXT_DAY)).usage.mailjet).toBe(0)
  })

  it('adds mails sent without a limit', async () => {
    await repo.addMailUsage(DAY, 'mailjet', 4)
    await repo.addMailUsage(DAY, 'mailjet', 2)

    expect((await repo.mailState(DAY)).usage.mailjet).toBe(6)
  })

  it('raises the count to the limit when the provider says it is used up, never lowers it', async () => {
    await repo.reserveMailSlots(DAY, 'resend', 3, 100)

    await repo.exhaustMailProvider(DAY, 'resend', 100)
    expect((await repo.mailState(DAY)).usage.resend).toBe(100)
    expect(await repo.reserveMailSlots(DAY, 'resend', 1, 100)).toBe(0)

    await repo.exhaustMailProvider(DAY, 'resend', 50)
    expect((await repo.mailState(DAY)).usage.resend).toBe(100)
  })
})

describe('the D1 schema', () => {
  it('refuses a provider or a limit the app would never write', async () => {
    const adapter = await createD1Adapter(schema)
    const repo = new D1Repository(adapter.db)

    await expect(
      repo.saveMailSettings({ defaultProvider: 'sendgrid' as never, dailyLimit: 100 }),
    ).rejects.toThrow()
    await expect(repo.saveMailSettings({ defaultProvider: 'resend', dailyLimit: 0 })).rejects.toThrow()
    await expect(repo.saveMailSettings({ defaultProvider: 'resend', dailyLimit: 10_001 })).rejects.toThrow()
    adapter.close()
  })
})
