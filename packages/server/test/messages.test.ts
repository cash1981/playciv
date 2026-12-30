import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import type { App } from '../src/app.js'
import { TokenSigner } from '../src/auth.js'
import type { OutgoingEmail } from '../src/mail.js'
import { D1Repository } from '../src/store/d1.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import type { Repository } from '../src/store/types.js'
import { createD1Adapter } from './d1-sqlite-adapter.js'
import { bearer, inject } from './helpers.js'
import { readMigrations } from './migrations.js'

describe.each(['JSON', 'D1'])('Private messages (%s)', (store) => {
  let repo: Repository
  let app: App
  let close: () => void
  const sent = vi.fn(async (_mail: OutgoingEmail) => {})
  const signer = new TokenSigner('messages-test')
  let now: Date

  beforeEach(async () => {
    now = new Date('2026-09-10T12:00:00Z')
    sent.mockClear()
    const adapter = store === 'D1' ? await createD1Adapter(readMigrations()) : undefined
    close = () => adapter?.close()
    repo = adapter ? new D1Repository(adapter.db) : new JsonFileRepository({ filePath: null })
    app = createApp({ repo, tokenSecret: 'messages-test', now: () => now, appOrigin: 'https://playciv.app', mailer: { send: sent } })
    for (const username of ['Alice', 'Bob', 'Eve']) {
      await repo.createPlayer({ id: username + '-id', username, email: username + '@example.com', passwordHash: 'dummy',
        createdAt: now.toISOString(), role: username === 'Eve' ? 'admin' : 'user' })
    }
  })
  afterEach(() => close())

  const call = (user: string, suffix = '', payload?: unknown) => inject(app, {
    method: payload ? 'POST' : 'GET', url: '/api/messages' + suffix, headers: bearer(signer.sign(user + '-id')), payload,
  })
  const start = async () => {
    const response = await call('Alice', '', { username: 'Bob', body: '  Private invite  ', sender: 'Eve' })
    expect(response.status).toBe(201)
    return (await response.json<{ thread: string }>()).thread
  }

  it('keeps messages and read markers between participants even if an admin knows the link', async () => {
    const thread = await start()
    const path = '/thread/' + thread
    expect((await inject(app, { url: '/api/messages' + path })).status).toBe(401)
    expect((await call('Eve')).body).toBe('[]')
    expect((await call('Eve', path)).body).not.toContain('Private invite')
    expect((await call('Eve', '', { thread, body: 'intrusion' })).status).toBe(404)
    await call('Eve', path + '/read', { through: 99 })
    await call('Alice', path + '/read', { through: 99 })
    expect((await call('Bob', '/unread')).body).toBe('1')
    expect((await call('Bob')).body).not.toContain('Alice-id')
    expect((await call('Bob', path)).body).not.toContain('@example')
    expect((await call('Bob', path)).body).toContain('"body":"Private invite"')
    expect((await call('Alice', path)).body).toContain('"unread":false')
    expect(await repo.chatFor(null)).toEqual([])
    await repo.renamePlayer('Alice-id', 'Alicia')
    expect((await call('Bob')).body).toContain('Alicia')
    expect((await call('Bob', '', { thread, body: 'Yes!' })).body).toContain(thread)
    expect((await call('Alice', path)).body).toContain('Yes!')
    expect((await call('Alice', path + '?before=2')).body).not.toContain('Yes!')
  })

  it('links to the private thread once per unread burst, with no private text or address in the link', async () => {
    await repo.updatePlayer('Alice-id', { name: 'Alice Smith' })
    const [thread, other] = await Promise.all([start(), start()])
    expect(other).toBe(thread)
    expect(sent).toHaveBeenCalledTimes(1)
    const mail = sent.mock.calls[0]?.[0]
    expect(mail?.to).toBe('Bob@example.com')
    expect(mail?.subject).toContain('Alice Smith (@Alice)')
    expect(mail?.text).toContain('https://playciv.app/messages/' + thread)
    expect(mail?.text).not.toContain('Private invite')
    const read = '/thread/' + thread + '/read'
    await call('Bob', read, { through: 1 })
    expect((await call('Bob', '/unread')).body).toBe('1')
    await call('Bob', read, { through: 2 })
    await start()
    expect(sent).toHaveBeenCalledTimes(2)
    await repo.updatePlayer('Bob-id', { disableEmail: true })
    await call('Bob', read, { through: 3 })
    await start()
    expect(sent).toHaveBeenCalledTimes(2)
  })

  it('caps alerts without cutting off replies and drops private history with the account', async () => {
    const thread = await start()
    for (let i = 1; i <= 10; i++) {
      await call('Bob', '/thread/' + thread + '/read', { through: i })
      await start()
    }
    expect(sent).toHaveBeenCalledTimes(10)
    expect((await call('Alice', '', { username: 'Eve', body: 'Hi' })).status).toBe(429)
    now = new Date(now.getTime() + 3_600_001)
    expect((await call('Alice', '', { username: 'Eve', body: 'Hi' })).status).toBe(201)
    expect(await repo.deletePlayer('Alice-id')).toBe(true)
    expect((await call('Bob')).body).toBe('[]')
    expect((await call('Bob', '/thread/' + thread)).body).not.toContain('Private invite')
  })

  it('rejects invalid sends, throttles bursts and keeps a saved message when mail fails', async () => {
    for (const username of ['Alice', 'Nobody', 'bob']) {
      expect((await call('Alice', '', { username, body: 'Hello' })).status).toBe(404)
    }
    for (const body of ['', '   ', 'a'.repeat(2001)]) {
      expect((await call('Alice', '', { username: 'Bob', body })).status).toBe(400)
    }
    await repo.updatePlayer('Eve-id', { disabled: true })
    expect((await call('Alice', '', { username: 'Eve', body: 'Hi' })).status).toBe(404)
    sent.mockRejectedValueOnce(new Error('offline'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (let i = 0; i < 20; i++) await start()
      expect((await call('Alice', '', { username: 'Bob', body: 'more' })).status).toBe(429)
      expect((await call('Bob', '/unread')).body).toBe('20')
      now = new Date(now.getTime() + 60_001)
      await start()
    } finally {
      error.mockRestore()
    }
  })
})
