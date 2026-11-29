/**
 * The admin mail provider settings (issue #384): `GET`/`PUT /api/admin/mail-settings`.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import type { App } from '../src/app.js'
import { createApp } from '../src/app.js'
import { buildMail } from '../src/mail-failover.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { bearer, inject } from './helpers.js'

// Fake values. They exist to prove that nothing of them reaches the response.
const SECRETS = {
  RESEND_API_KEY: 're_secret_value_1',
  MAILJET_API_KEY: 'mj_public_value_2',
  MAILJET_SECRET_KEY: 'mj_private_value_3',
}

const NOW = new Date('2026-11-02T12:00:00.000Z')

let app: App
let repo: JsonFileRepository
let adminToken: string
let userToken: string

async function register(username: string): Promise<{ id: string; token: string }> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password: 'secret', email: `${username}@example.com`, securityAnswer: 'writing' },
  })
  expect(response.status).toBe(201)
  const body = await response.json<{ token: string; player: { id: string } }>()
  return { id: body.player.id, token: body.token }
}

async function setUp(env: Record<string, string>): Promise<void> {
  repo = new JsonFileRepository({ filePath: null })
  const mail = buildMail(env, repo)
  app = createApp({
    repo,
    tokenSecret: 'test-secret',
    mailer: mail.mailer,
    mailProviders: mail.providers,
    now: () => NOW,
  })
  const admin = await register('boss')
  await repo.updatePlayer(admin.id, { role: 'admin' })
  adminToken = admin.token
  userToken = (await register('player')).token
}

const get = (token?: string) =>
  inject(app, {
    url: '/api/admin/mail-settings',
    ...(token === undefined ? {} : { headers: bearer(token) }),
  })
const put = (payload: unknown, token = adminToken) =>
  inject(app, { method: 'PUT', url: '/api/admin/mail-settings', headers: bearer(token), payload })

describe('admin mail settings', () => {
  beforeEach(async () => {
    await setUp(SECRETS)
  })

  it('reads the defaults, today\'s UTC day and counts, and which providers are configured', async () => {
    await repo.addMailUsage('2026-11-02', 'resend', 4)
    // Yesterday's mails are not today's.
    await repo.addMailUsage('2026-11-01', 'mailjet', 9)

    const response = await get(adminToken)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      defaultProvider: 'resend',
      dailyLimit: 100,
      day: '2026-11-02',
      usage: { resend: 4, mailjet: 0 },
      configured: { resend: true, mailjet: true },
    })
  })

  it('changes the provider and the limit, and the next read shows them', async () => {
    const response = await put({ defaultProvider: 'mailjet', dailyLimit: 200 })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ defaultProvider: 'mailjet', dailyLimit: 200 })
    expect((await repo.mailState('2026-11-02')).settings).toEqual({
      defaultProvider: 'mailjet',
      dailyLimit: 200,
    })
    expect(await (await get(adminToken)).json()).toMatchObject({ defaultProvider: 'mailjet', dailyLimit: 200 })
  })

  it('changes one field and keeps the other', async () => {
    await put({ defaultProvider: 'mailjet', dailyLimit: 200 })

    await put({ dailyLimit: 50 })
    expect((await repo.mailState('2026-11-02')).settings).toEqual({ defaultProvider: 'mailjet', dailyLimit: 50 })
    await put({ defaultProvider: 'resend' })
    expect((await repo.mailState('2026-11-02')).settings).toEqual({ defaultProvider: 'resend', dailyLimit: 50 })
  })

  it('accepts the limits at both ends of the range', async () => {
    expect((await put({ dailyLimit: 1 })).status).toBe(200)
    expect((await put({ dailyLimit: 10_000 })).status).toBe(200)
  })

  it.each([
    ['an unknown provider', { defaultProvider: 'sendgrid', dailyLimit: 100 }],
    ['a provider that is not a string', { defaultProvider: 1 }],
    ['a limit of 0', { dailyLimit: 0 }],
    ['a negative limit', { dailyLimit: -5 }],
    ['a limit above 10000', { dailyLimit: 10_001 }],
    ['a fractional limit', { dailyLimit: 10.5 }],
    ['a limit that is a string', { dailyLimit: '100' }],
    ['a null limit', { dailyLimit: null }],
    ['a boolean limit', { dailyLimit: true }],
    ['an empty body', {}],
  ])('rejects %s with 400 and changes nothing', async (_label, payload) => {
    const response = await put(payload)

    expect(response.status).toBe(400)
    expect((await repo.mailState('2026-11-02')).settings).toEqual({ defaultProvider: 'resend', dailyLimit: 100 })
  })

  it('rejects a body that is not an object', async () => {
    expect((await put([])).status).toBe(400)
  })

  it('answers non-admins with 403 for both routes, and changes nothing', async () => {
    expect((await get(userToken)).status).toBe(403)
    expect((await put({ dailyLimit: 5 }, userToken)).status).toBe(403)
    expect((await repo.mailState('2026-11-02')).settings.dailyLimit).toBe(100)
  })

  it('answers a request without a token with 401', async () => {
    expect((await get()).status).toBe(401)
    expect(
      (await inject(app, { method: 'PUT', url: '/api/admin/mail-settings', payload: { dailyLimit: 5 } })).status,
    ).toBe(401)
  })

  it('exposes no key or secret, only whether each provider is configured', async () => {
    const responses = [await get(adminToken), await put({ defaultProvider: 'mailjet', dailyLimit: 150 })]

    for (const response of responses) {
      for (const secret of Object.values(SECRETS)) {
        expect(response.body).not.toContain(secret)
      }
      expect(Object.keys(await response.json<Record<string, unknown>>()).sort()).toEqual([
        'configured',
        'dailyLimit',
        'day',
        'defaultProvider',
        'usage',
      ])
    }
  })
})

describe('admin mail settings with one provider', () => {
  it('reports the other provider as not configured', async () => {
    await setUp({ MAILJET_API_KEY: 'mj_public_value_2', MAILJET_SECRET_KEY: 'mj_private_value_3' })

    expect(await (await get(adminToken)).json()).toMatchObject({
      configured: { resend: false, mailjet: true },
    })
  })

  it('reports nothing as configured when no key is set', async () => {
    await setUp({})

    expect(await (await get(adminToken)).json()).toMatchObject({
      configured: { resend: false, mailjet: false },
    })
  })
})
