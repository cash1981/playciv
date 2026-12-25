import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createGame, joinGame, publicTradeOffers, renameSeats } from '@civ/engine'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestApp } from '../src/app.js'
import type { App } from '../src/app.js'
import { AVATAR_MAX_BYTES, decodeBase64 } from '../src/avatar.js'
import { PROFILE_BIO_MAX, PROFILE_NAME_MAX } from '../src/routes/auth.js'
import type { PlayerDto } from '../src/routes/auth.js'
import { JsonFileRepository } from '../src/store/json-file.js'
import { bearer, inject } from './helpers.js'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`
const TINY_JPEG_BASE64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
const TINY_JPEG_DATA_URL = `data:image/jpeg;base64,${TINY_JPEG_BASE64}`
const TINY_WEBP_BASE64 = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
const TINY_WEBP_DATA_URL = `data:image/webp;base64,${TINY_WEBP_BASE64}`

let app: App
let repo: JsonFileRepository

beforeEach(async () => {
  const created = await createTestApp()
  app = created.app
  repo = created.repo
})

async function register(username: string): Promise<{ token: string; player: PlayerDto }> {
  const response = await inject(app, {
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      username,
      password: 'hemmelig',
      email: `${username}@example.com`,
      securityAnswer: 'writing',
    },
  })
  expect(response.status).toBe(201)
  return response.json<{ token: string; player: PlayerDto }>()
}

describe('User profile API (PATCH /api/auth/me)', () => {
  it('defaults name to username, bio to empty string, and email flags off/enabled', async () => {
    const { token, player } = await register('Alice')
    expect(player.name).toBe('Alice')
    expect(player.bio).toBe('')
    expect(player.notifyNewGames).toBe(false)
    expect(player.disableEmail).toBe(false)

    const me = await inject(app, { url: '/api/auth/me', headers: bearer(token) })
    expect(me.status).toBe(200)
    const dto = await me.json<PlayerDto>()
    expect(dto.name).toBe('Alice')
    expect(dto.bio).toBe('')
    expect(dto.notifyNewGames).toBe(false)
    expect(dto.disableEmail).toBe(false)
  })

  it('requires authentication', async () => {
    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      payload: { name: 'Wonder', bio: 'Hello' },
    })
    expect(res.status).toBe(401)
  })

  it('saves trimmed name and bio and persists them across GET /api/auth/me', async () => {
    const { token } = await register('Alice')

    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { name: '  Alice the Great  ', bio: '  Line 1\r\nLine 2\rLine 3  ' },
    })
    expect(res.status).toBe(200)
    const updated = await res.json<PlayerDto>()
    expect(updated.name).toBe('Alice the Great')
    expect(updated.bio).toBe('Line 1\nLine 2\nLine 3')

    const me = await inject(app, { url: '/api/auth/me', headers: bearer(token) })
    const fetched = await me.json<PlayerDto>()
    expect(fetched.name).toBe('Alice the Great')
    expect(fetched.bio).toBe('Line 1\nLine 2\nLine 3')
  })

  it('accepts exact boundary lengths for name (80) and bio (500)', async () => {
    const { token } = await register('Alice')
    const maxName = 'N'.repeat(PROFILE_NAME_MAX)
    const maxBio = 'B'.repeat(PROFILE_BIO_MAX)
    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { name: maxName, bio: maxBio },
    })
    expect(res.status).toBe(200)
    const dto = await res.json<PlayerDto>()
    expect(dto.name).toBe(maxName)
    expect(dto.bio).toBe(maxBio)
  })

  it('resets name to username and bio to empty string when blank or equal to username', async () => {
    const { token, player } = await register('Alice')

    await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { name: 'Nickname', bio: 'My bio' },
    })

    const cleared = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { name: '   ', bio: '   ' },
    })
    expect(cleared.status).toBe(200)
    const dto = await cleared.json<PlayerDto>()
    expect(dto.name).toBe('Alice')
    expect(dto.bio).toBe('')

    const storedAfterClear = await repo.findPlayerById(player.id)
    expect(storedAfterClear?.name).toBeNull()
    expect(storedAfterClear?.bio).toBeNull()

    await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { name: 'Alice' },
    })
    expect((await repo.findPlayerById(player.id))?.name).toBeNull()
  })

  it('returns the current player unchanged when no profile fields are provided', async () => {
    const { token } = await register('Alice')
    await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { name: 'Wonder', bio: 'Hi' },
    })

    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: {},
    })
    expect(res.status).toBe(200)
    const dto = await res.json<PlayerDto>()
    expect(dto.name).toBe('Wonder')
    expect(dto.bio).toBe('Hi')
  })

  it('rejects invalid name and bio values with 400', async () => {
    const { token } = await register('Alice')

    for (const payload of [
      { name: 123 },
      { name: null },
      { name: 'Two\nLines' },
      { name: 'Two\r\nLines' },
      { name: 'a'.repeat(PROFILE_NAME_MAX + 1) },
      { bio: 456 },
      { bio: null },
      { bio: 'b'.repeat(PROFILE_BIO_MAX + 1) },
    ]) {
      const res = await inject(app, {
        method: 'PATCH',
        url: '/api/auth/me',
        headers: bearer(token),
        payload,
      })
      expect(res.status).toBe(400)
    }
  })

  it('updates notifyNewGames and disableEmail and rejects non-boolean values', async () => {
    const { token, player } = await register('Alice')

    const optedIn = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: { notifyNewGames: true, disableEmail: true },
    })
    expect(optedIn.status).toBe(200)
    const dto = await optedIn.json<PlayerDto>()
    expect(dto.notifyNewGames).toBe(true)
    expect(dto.disableEmail).toBe(true)

    const stored = await repo.findPlayerById(player.id)
    expect(stored?.notifyNewGames).toBe(true)
    expect(stored?.disableEmail).toBe(true)

    for (const payload of [
      { notifyNewGames: 'yes' },
      { notifyNewGames: 1 },
      { notifyNewGames: null },
      { disableEmail: 'no' },
      { disableEmail: 0 },
      { disableEmail: null },
    ]) {
      const bad = await inject(app, {
        method: 'PATCH',
        url: '/api/auth/me',
        headers: bearer(token),
        payload,
      })
      expect(bad.status).toBe(400)
    }
  })

  it('ignores username, role, disabled and email', async () => {
    const { token, player } = await register('Alice')

    const res = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(token),
      payload: {
        name: 'Alice Display',
        username: 'Evil',
        role: 'admin',
        disabled: true,
        email: 'evil@example.com',
      },
    })
    expect(res.status).toBe(200)
    const dto = await res.json<PlayerDto>()
    expect(dto.name).toBe('Alice Display')
    expect(dto.username).toBe('Alice')
    expect(dto.role).toBe('user')
    expect(dto.disabled).toBe(false)
    expect(dto.email).toBe('Alice@example.com')

    const stored = await repo.findPlayerById(player.id)
    expect(stored?.username).toBe('Alice')
    expect(stored?.role).toBe('user')
    expect(stored?.disabled).toBe(false)
    expect(stored?.email).toBe('Alice@example.com')
  })
})

describe('User avatar API', () => {
  it('defaults avatarUrl to null', async () => {
    const { token, player } = await register('Alice')
    expect(player.avatarUrl).toBeNull()

    const me = await inject(app, { url: '/api/auth/me', headers: bearer(token) })
    expect((await me.json<PlayerDto>()).avatarUrl).toBeNull()
  })

  it('requires authentication for upload and delete', async () => {
    const putRes = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      payload: { dataUrl: TINY_PNG_DATA_URL },
    })
    expect(putRes.status).toBe(401)

    const delRes = await inject(app, {
      method: 'DELETE',
      url: '/api/auth/me/avatar',
    })
    expect(delRes.status).toBe(401)
  })

  it('uploads, serves with safe headers, and deletes an avatar', async () => {
    const { token, player } = await register('Alice')

    const uploaded = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(token),
      payload: { dataUrl: TINY_PNG_DATA_URL },
    })
    expect(uploaded.status).toBe(200)
    const dto = await uploaded.json<PlayerDto>()
    expect(dto.avatarUrl).toMatch(new RegExp(`^/api/players/${encodeURIComponent(player.id)}/avatar\\?v=`))

    const imageRes = await app.request(dto.avatarUrl as string)
    expect(imageRes.status).toBe(200)
    expect(imageRes.headers.get('content-type')).toBe('image/png')
    expect(imageRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(imageRes.headers.get('content-security-policy')).toBe("default-src 'none'")
    expect(imageRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(new Uint8Array(await imageRes.arrayBuffer())).toEqual(decodeBase64(TINY_PNG_BASE64))

    const staleRes = await app.request(`/api/players/${encodeURIComponent(player.id)}/avatar?v=stale`)
    expect(staleRes.status).toBe(200)
    expect(staleRes.headers.get('cache-control')).toBe('public, max-age=60')

    const unversionedRes = await app.request(`/api/players/${encodeURIComponent(player.id)}/avatar`)
    expect(unversionedRes.status).toBe(200)
    expect(unversionedRes.headers.get('cache-control')).toBe('public, max-age=60')

    const deleted = await inject(app, {
      method: 'DELETE',
      url: '/api/auth/me/avatar',
      headers: bearer(token),
    })
    expect(deleted.status).toBe(200)
    expect((await deleted.json<PlayerDto>()).avatarUrl).toBeNull()

    const afterDelete = await app.request(`/api/players/${encodeURIComponent(player.id)}/avatar`)
    expect(afterDelete.status).toBe(404)
  })

  it('accepts valid JPEG and WebP avatars and produces distinct version tokens under a fixed clock', async () => {
    const fixedClock = await createTestApp({ now: () => new Date('2026-06-01T12:00:00.000Z') })
    const reg = await inject(fixedClock.app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: 'Alice',
        password: 'hemmelig',
        email: 'alice@example.com',
        securityAnswer: 'writing',
      },
    })
    const { token } = await reg.json<{ token: string; player: PlayerDto }>()

    const jpegRes = await inject(fixedClock.app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(token),
      payload: { dataUrl: TINY_JPEG_DATA_URL },
    })
    expect(jpegRes.status).toBe(200)
    const jpegDto = await jpegRes.json<PlayerDto>()
    const jpegImage = await fixedClock.app.request(jpegDto.avatarUrl as string)
    expect(jpegImage.status).toBe(200)
    expect(jpegImage.headers.get('content-type')).toBe('image/jpeg')

    const webpRes = await inject(fixedClock.app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(token),
      payload: { dataUrl: TINY_WEBP_DATA_URL },
    })
    expect(webpRes.status).toBe(200)
    const webpDto = await webpRes.json<PlayerDto>()
    expect(webpDto.avatarUrl).not.toBe(jpegDto.avatarUrl)

    const webpImage = await fixedClock.app.request(webpDto.avatarUrl as string)
    expect(webpImage.status).toBe(200)
    expect(webpImage.headers.get('content-type')).toBe('image/webp')
  })

  it('rejects invalid, spoofed, missing, and oversized avatar payloads and accepts exact 100 KB', async () => {
    const { token } = await register('Alice')
    const oversized = `data:image/png;base64,${'A'.repeat(Math.ceil(((AVATAR_MAX_BYTES + 4) * 4) / 3))}`
    const slightlyOversized = `data:image/png;base64,${'A'.repeat(Math.ceil(((AVATAR_MAX_BYTES + 1) * 4) / 3))}`
    const spoofedPng = 'data:image/png;base64,/9j/4AAQSkZJRg=='
    const spoofedJpeg = `data:image/jpeg;base64,${TINY_PNG_BASE64}`
    const spoofedWebp = `data:image/webp;base64,${TINY_PNG_BASE64}`
    const badPadding = 'data:image/png;base64,ABCDE='

    const exactBytes = new Uint8Array(AVATAR_MAX_BYTES)
    exactBytes.set(decodeBase64(TINY_PNG_BASE64))
    let exactBinary = ''
    for (const byte of exactBytes) exactBinary += String.fromCharCode(byte)
    const exactOk = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(token),
      payload: { dataUrl: `data:image/png;base64,${btoa(exactBinary)}` },
    })
    expect(exactOk.status).toBe(200)

    const cases: { payload: Record<string, unknown>; message: RegExp }[] = [
      { payload: {}, message: /dataUrl is required/ },
      { payload: { dataUrl: 'https://example.com/avatar.png' }, message: /PNG, JPEG or WebP data URL/ },
      { payload: { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }, message: /PNG, JPEG or WebP data URL/ },
      { payload: { dataUrl: spoofedPng }, message: /do not match its declared type/ },
      { payload: { dataUrl: spoofedJpeg }, message: /do not match its declared type/ },
      { payload: { dataUrl: spoofedWebp }, message: /do not match its declared type/ },
      { payload: { dataUrl: badPadding }, message: /not valid base64/ },
      { payload: { dataUrl: 'data:image/png;base64,' }, message: /PNG, JPEG or WebP data URL/ },
      { payload: { dataUrl: slightlyOversized }, message: /at most 100 KB/ },
      { payload: { dataUrl: oversized }, message: /at most 100 KB/ },
    ]
    for (const { payload, message } of cases) {
      const res = await inject(app, {
        method: 'PUT',
        url: '/api/auth/me/avatar',
        headers: bearer(token),
        payload,
      })
      expect(res.status).toBe(400)
      const body = await res.json<{ error: string; message: string }>()
      expect(body.message).toMatch(message)
    }
  })

  it('returns 404 for unknown or disabled players', async () => {
    const missing = await app.request('/api/players/does-not-exist/avatar')
    expect(missing.status).toBe(404)

    const { token, player } = await register('Alice')
    await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(token),
      payload: { dataUrl: TINY_PNG_DATA_URL },
    })

    await repo.updatePlayer(player.id, { disabled: true })
    const disabled = await app.request(`/api/players/${encodeURIComponent(player.id)}/avatar`)
    expect(disabled.status).toBe(404)
  })
})

describe('User credentials API', () => {
  it('updates username with current password, checks uniqueness case-insensitively, and allows case fixes', async () => {
    const alice = await register('Alice')
    await register('Bob')

    const unauth = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      payload: { username: 'Alice2', currentPassword: 'hemmelig' },
    })
    expect(unauth.status).toBe(401)

    const wrongPw = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'Alice2', currentPassword: 'wrong' },
    })
    expect(wrongPw.status).toBe(403)
    expect((await wrongPw.json<{ error: string }>()).error).toBe('INVALID_PASSWORD')

    for (const bad of ['', '   ', 'Two\nLines', 'x'.repeat(PROFILE_NAME_MAX + 1), 'admin', 'ADMIN']) {
      const res = await inject(app, {
        method: 'PUT',
        url: '/api/auth/me/username',
        headers: bearer(alice.token),
        payload: { username: bad, currentPassword: 'hemmelig' },
      })
      expect(res.status).toBe(400)
    }

    const taken = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'bob', currentPassword: 'hemmelig' },
    })
    expect(taken.status).toBe(409)
    expect((await taken.json<{ error: string }>()).error).toBe('USERNAME_TAKEN')

    const caseFix = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'alice', currentPassword: 'hemmelig' },
    })
    expect(caseFix.status).toBe(200)
    expect((await caseFix.json<PlayerDto>()).username).toBe('alice')

    const changed = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: '  AliceNew  ', currentPassword: 'hemmelig' },
    })
    expect(changed.status).toBe(200)
    expect((await changed.json<PlayerDto>()).username).toBe('AliceNew')

    const loginNew = await inject(app, {
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'AliceNew', password: 'hemmelig' },
    })
    expect(loginNew.status).toBe(200)
  })

  it('tracks default name across rename and preserves explicit custom name', async () => {
    const alice = await register('Alice')

    const renamedDefault = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'AliceTwo', currentPassword: 'hemmelig' },
    })
    expect(renamedDefault.status).toBe(200)
    expect((await renamedDefault.json<PlayerDto>()).name).toBe('AliceTwo')

    const customized = await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(alice.token),
      payload: { name: 'Custom Display' },
    })
    expect(customized.status).toBe(200)
    expect((await customized.json<PlayerDto>()).name).toBe('Custom Display')

    const renamedAgain = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'AliceThree', currentPassword: 'hemmelig' },
    })
    expect(renamedAgain.status).toBe(200)
    expect((await renamedAgain.json<PlayerDto>()).name).toBe('Custom Display')
  })

  it('prevents a non-admin named "admin" from ending another player\'s game', async () => {
    const alice = await register('Alice')
    const impostor = await register('admin')

    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(alice.token),
      payload: { name: 'Protected Match', numOfPlayers: 2 },
    })
    expect(created.status).toBe(201)
    const { id } = await created.json<{ id: string }>()

    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/end`,
      headers: bearer(impostor.token),
      payload: { winner: 'Alice' },
    })
    expect(ended.status).toBe(404)
    expect((await ended.json<{ error: string }>()).error).toBe('PLAYER_NOT_FOUND')
  })

  it('updates and clears email with current password', async () => {
    const alice = await register('Alice')

    const unauth = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/email',
      payload: { email: 'new@example.com', currentPassword: 'hemmelig' },
    })
    expect(unauth.status).toBe(401)

    const wrongPw = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/email',
      headers: bearer(alice.token),
      payload: { email: 'new@example.com', currentPassword: 'wrong' },
    })
    expect(wrongPw.status).toBe(403)

    for (const badEmail of [
      'not-an-email',
      'bad a@b.c',
      'a@@b.c',
      'a@b.c\nfoo',
      `${'a'.repeat(250)}@b.co`,
    ]) {
      const invalid = await inject(app, {
        method: 'PUT',
        url: '/api/auth/me/email',
        headers: bearer(alice.token),
        payload: { email: badEmail, currentPassword: 'hemmelig' },
      })
      expect(invalid.status).toBe(400)
    }

    const updated = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/email',
      headers: bearer(alice.token),
      payload: { email: '  new@example.com  ', currentPassword: 'hemmelig' },
    })
    expect(updated.status).toBe(200)
    expect((await updated.json<PlayerDto>()).email).toBe('new@example.com')

    const cleared = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/email',
      headers: bearer(alice.token),
      payload: { email: '   ', currentPassword: 'hemmelig' },
    })
    expect(cleared.status).toBe(200)
    expect((await cleared.json<PlayerDto>()).email).toBeNull()
  })

  it('updates password with current password verification', async () => {
    const alice = await register('Alice')

    const unauth = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/password',
      payload: { currentPassword: 'hemmelig', newPassword: 'newpassword' },
    })
    expect(unauth.status).toBe(401)

    const wrongPw = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/password',
      headers: bearer(alice.token),
      payload: { currentPassword: 'wrong', newPassword: 'newpassword' },
    })
    expect(wrongPw.status).toBe(403)

    const tooShort = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/password',
      headers: bearer(alice.token),
      payload: { currentPassword: 'hemmelig', newPassword: 'abc' },
    })
    expect(tooShort.status).toBe(400)

    const updated = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/password',
      headers: bearer(alice.token),
      payload: { currentPassword: 'hemmelig', newPassword: 'newpassword' },
    })
    expect(updated.status).toBe(200)
    const answer = await updated.json<{ ok: boolean; token: string }>()
    expect(answer.ok).toBe(true)

    // Every session from before is over, on every kind of route; the one that changed the password goes on with its new token
    for (const url of ['/api/auth/me', '/api/games/mine']) {
      expect((await inject(app, { url, headers: bearer(alice.token) })).status).toBe(401)
    }
    expect((await inject(app, { url: '/api/auth/me', headers: bearer(answer.token) })).status).toBe(200)

    const oldLogin = await inject(app, {
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'Alice', password: 'hemmelig' },
    })
    expect(oldLogin.status).toBe(401)

    const newLogin = await inject(app, {
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'Alice', password: 'newpassword' },
    })
    expect(newLogin.status).toBe(200)
    const signedIn = await newLogin.json<{ token: string }>()
    expect((await inject(app, { url: '/api/auth/me', headers: bearer(signedIn.token) })).status).toBe(200)
  })

  it('reflects a username change in game list, live view, /state, revisions, and endGame', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')

    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(alice.token),
      payload: { name: 'Rename Match', numOfPlayers: 2 },
    })
    expect(created.status).toBe(201)
    const { id } = await created.json<{ id: string }>()

    const joined = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/join`,
      headers: bearer(bob.token),
      payload: { color: 'Blue' },
    })
    expect(joined.status).toBe(200)

    const renamed = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'AliceRenamed', currentPassword: 'hemmelig' },
    })
    expect(renamed.status).toBe(200)

    const listBody = await (await inject(app, { url: '/api/games', headers: bearer(alice.token) })).json<{
      id: string
      players: { username: string }[]
    }[]>()
    expect(
      listBody
        .find((game) => game.id === id)
        ?.players.map((p) => p.username)
        .sort(),
    ).toEqual(['AliceRenamed', 'Bob'])

    const publicBody = await (await inject(app, { url: '/api/public/games' })).json<{
      id: string
      players: { username: string }[]
    }[]>()
    expect(
      publicBody
        .find((game) => game.id === id)
        ?.players.map((p) => p.username)
        .sort(),
    ).toEqual(['AliceRenamed', 'Bob'])

    const live = await (await inject(app, { url: `/api/games/${id}`, headers: bearer(alice.token) })).json<{
      you: { username: string }
      opponents: { username: string }[]
    }>()
    expect(live.you.username).toBe('AliceRenamed')
    expect(live.opponents.map((o) => o.username)).toEqual(['Bob'])

    const state = await (await inject(app, { url: `/api/games/${id}/state`, headers: bearer(alice.token) })).json<{
      you: { username: string }
    }>()
    expect(state.you.username).toBe('AliceRenamed')

    const revisions = await (await inject(app, { url: `/api/games/${id}/revisions`, headers: bearer(alice.token) })).json<{
      revision: number
      actor: { username: string }
    }[]>()
    expect(revisions.find((r) => r.revision === 0)?.actor.username).toBe('AliceRenamed')

    const rev1 = await (await inject(app, { url: `/api/games/${id}/revisions/1`, headers: bearer(alice.token) })).json<{
      view: { you: { username: string } }
    }>()
    expect(rev1.view.you.username).toBe('AliceRenamed')

    const storedBeforeEnd = await repo.findGame(id)
    expect(storedBeforeEnd?.players.some((p) => p.username === 'Alice')).toBe(true)
    expect(storedBeforeEnd?.players.some((p) => p.username === 'AliceRenamed')).toBe(false)

    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/end`,
      headers: bearer(alice.token),
      payload: { winner: 'AliceRenamed' },
    })
    expect(ended.status).toBe(200)
    const endedBody = await ended.json<{ winner: string | null }>()
    expect(endedBody.winner).toBe('AliceRenamed')

    const publicLog = await (await inject(app, { url: `/api/games/${id}/log/public`, headers: bearer(alice.token) })).json<{
      message: string
    }[]>()
    expect(publicLog.some((entry) => entry.message === 'System: AliceRenamed won the game! Congratulations!')).toBe(true)

    const revisionsAfterEnd = await (await inject(app, { url: `/api/games/${id}/revisions`, headers: bearer(alice.token) })).json<{
      revision: number
      publicDescription: string
    }[]>()
    const latestRev = revisionsAfterEnd[revisionsAfterEnd.length - 1]
    expect(latestRev?.publicDescription).toBe('AliceRenamed won the game! Congratulations!')

    const afterEnd = await (await inject(app, { url: '/api/games', headers: bearer(alice.token) })).json<{
      id: string
      winner: string | null
      placements: { username: string; rank: number }[]
    }[]>()
    const endedSummary = afterEnd.find((game) => game.id === id)
    expect(endedSummary?.winner).toBe('AliceRenamed')
    expect(endedSummary?.placements.some((p) => p.username === 'AliceRenamed')).toBe(true)
  })

  it('keeps /undo/mine entries visible after renaming and hydrates withdrawnPlayers/tradeOffers/winner', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')

    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(alice.token),
      payload: { name: 'Undo Rename Match', numOfPlayers: 2 },
    })
    const { id } = await created.json<{ id: string }>()
    await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/join`,
      headers: bearer(bob.token),
      payload: { color: 'Blue' },
    })

    const game = await repo.findGame(id)
    if (game === undefined) throw new Error('expected game')
    await repo.saveGame({
      ...game,
      log: [
        ...game.log,
        {
          id: 'undo-entry-1',
          username: 'Alice',
          logType: 'ITEM',
          privateLog: 'Alice drew',
          publicLog: 'Alice drew an item',
          item: null,
          playerId: alice.player.id,
          createdAt: '2026-01-01T00:00:00.000Z',
          undo: { done: false, numberOfVotesRequired: 2, votes: { [alice.player.id]: true } },
        },
      ],
    })

    await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(alice.token),
      payload: { username: 'AliceRenamed', currentPassword: 'hemmelig' },
    })

    const mine = await (
      await inject(app, { url: `/api/games/${id}/undo/mine`, headers: bearer(alice.token) })
    ).json<{ id: string; message: string }[]>()
    expect(mine.map((entry) => entry.id)).toEqual(['undo-entry-1'])

    const base = createGame({ name: 'Hydrate Unit', numOfPlayers: 2, seed: 'hydrate:seed' })
    const joined1 = joinGame(base, { playerId: 'p1', username: 'Alice', gameCreator: true })
    const joined2 = joined1.ok ? joinGame(joined1.value, { playerId: 'p2', username: 'Bob' }) : undefined
    if (joined2 === undefined || !joined2.ok) throw new Error('fixture join failed')
    const p2Seat = joined2.value.players.find((p) => p.playerId === 'p2')!
    const input = {
      ...joined2.value,
      winner: 'Alice',
      withdrawnPlayers: [{ ...p2Seat, playerId: 'p3', username: 'Carol' }],
      tradeOffers: [
        {
          id: 'offer-1',
          requestId: 'req-1',
          senderId: 'p1',
          recipientIds: ['p2'],
          open: false,
          responses: [],
          chosenId: null,
          status: 'pending' as const,
          terms: 'trade',
          turnNumber: 1,
          phase: 'TRADE' as const,
          parentOfferId: null,
          transitionRequests: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          resolvedAt: null,
          logId: 'log-1',
        },
      ],
    }
    const hydrated = renameSeats(
      input,
      new Map([
        ['p1', 'AliceNew'],
        ['p2', 'BobNew'],
        ['p3', 'CarolNew'],
      ]),
    )
    expect(hydrated.winner).toBe('AliceNew')
    expect(hydrated.withdrawnPlayers[0]?.username).toBe('CarolNew')
    expect(publicTradeOffers(hydrated)[0]?.senderUsername).toBe('AliceNew')
    expect(publicTradeOffers(hydrated)[0]?.recipientUsernames).toEqual(['BobNew'])
    // Input state must not be mutated.
    expect(input.winner).toBe('Alice')
    expect(input.players.find((p) => p.playerId === 'p1')?.username).toBe('Alice')
    expect(input.withdrawnPlayers[0]?.username).toBe('Carol')
  })

  it('hydrates and resolves renamed usernames in live status, refuse, and end-vote routes', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')

    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(alice.token),
      payload: { name: 'Live Rename Match', numOfPlayers: 2, live: true },
    })
    expect(created.status).toBe(201)
    const { id } = await created.json<{ id: string }>()

    const joined = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/join`,
      headers: bearer(bob.token),
      payload: { color: 'Blue' },
    })
    expect(joined.status).toBe(200)

    const renamed = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(bob.token),
      payload: { username: 'BobRenamed', currentPassword: 'hemmelig' },
    })
    expect(renamed.status).toBe(200)

    const status = await (await inject(app, { url: '/api/public/status' })).json<{
      liveGames: { id: string; players: { username: string }[] }[]
    }>()
    expect(
      status.liveGames
        .find((game) => game.id === id)
        ?.players.map((p) => p.username)
        .sort(),
    ).toEqual(['Alice', 'BobRenamed'])

    const refused = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/refuse`,
      headers: bearer(alice.token),
      payload: { username: 'BobRenamed' },
    })
    expect(refused.status).toBe(200)

    // Also verify end-vote / end-vote/answer resolve renamed usernames on a started live game.
    const started = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(alice.token),
      payload: { name: 'Live Vote Rename', numOfPlayers: 2, live: true },
    })
    expect(started.status).toBe(201)
    const { id: voteId } = await started.json<{ id: string }>()
    expect(
      (
        await inject(app, {
          method: 'POST',
          url: `/api/games/${voteId}/join`,
          headers: bearer(bob.token),
          payload: { color: 'Blue' },
        })
      ).status,
    ).toBe(200)
    expect(
      (await inject(app, { method: 'POST', url: `/api/games/${voteId}/ready`, headers: bearer(alice.token) })).status,
    ).toBe(200)
    expect(
      (await inject(app, { method: 'POST', url: `/api/games/${voteId}/ready`, headers: bearer(bob.token) })).status,
    ).toBe(200)

    const bobRenamedAgain = await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(bob.token),
      payload: { username: 'BobFinal', currentPassword: 'hemmelig' },
    })
    expect(bobRenamedAgain.status).toBe(200)

    const proposed = await inject(app, {
      method: 'POST',
      url: `/api/games/${voteId}/end-vote`,
      headers: bearer(alice.token),
      payload: { winner: 'BobFinal' },
    })
    expect(proposed.status).toBe(200)

    const answered = await inject(app, {
      method: 'POST',
      url: `/api/games/${voteId}/end-vote/answer`,
      headers: bearer(bob.token),
      payload: { agree: true, winner: 'BobFinal' },
    })
    expect(answered.status).toBe(200)
    const revisions = await (await inject(app, { url: `/api/games/${voteId}/revisions`, headers: bearer(alice.token) })).json<{
      revision: number
      publicDescription: string
    }[]>()
    const latest = revisions[revisions.length - 1]
    expect(latest?.publicDescription).toBe('BobFinal won the game! Congratulations!')

    // Unit check for winners / joined winner / endVote.winner hydration
    const base = createGame({ name: 'Live Hydrate Unit', numOfPlayers: 2, seed: 'live-hydrate:seed' })
    const j1 = joinGame(base, { playerId: 'p1', username: 'Alice', gameCreator: true })
    const j2 = j1.ok ? joinGame(j1.value, { playerId: 'p2', username: 'Bob' }) : undefined
    if (j2 === undefined || !j2.ok) throw new Error('fixture join failed')
    const liveInput = {
      ...j2.value,
      winner: 'Alice, Bob',
      winners: ['Alice', 'Bob'],
      endVote: { proposedBy: 'p1', winner: 'Bob', agreedPlayerIds: ['p1'] },
    }
    const hydrated = renameSeats(
      liveInput,
      new Map([
        ['p1', 'AliceNew'],
        ['p2', 'BobNew'],
      ]),
    )
    expect(hydrated.winners).toEqual(['AliceNew', 'BobNew'])
    expect(hydrated.winner).toBe('AliceNew, BobNew')
    expect(hydrated.endVote?.winner).toBe('BobNew')
    expect(liveInput.winners).toEqual(['Alice', 'Bob'])
    expect(liveInput.winner).toBe('Alice, Bob')
    expect(liveInput.endVote.winner).toBe('Bob')
  })

  const rename = (token: string, username: string) =>
    inject(app, {
      method: 'PUT',
      url: '/api/auth/me/username',
      headers: bearer(token),
      payload: { username, currentPassword: 'hemmelig' },
    })

  const startedGame = async (tokens: readonly string[], options: Record<string, unknown> = {}) => {
    const [host, ...others] = tokens
    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(host!),
      payload: { name: `Game ${Math.random()}`, numOfPlayers: 2, ...options },
    })
    expect(created.status).toBe(201)
    const { id } = await created.json<{ id: string }>()
    for (const [seat, token] of others.entries()) {
      const joined = await inject(app, {
        method: 'POST',
        url: `/api/games/${id}/join`,
        headers: bearer(token),
        payload: { color: ['Blue', 'Green'][seat] },
      })
      expect(joined.status).toBe(200)
    }
    return id
  }

  it('keeps a name that was given up for the player who had it', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')
    expect((await rename(alice.token, 'Carol')).status).toBe(200)

    const taken = await rename(bob.token, 'alice')
    expect(taken.status).toBe(409)
    const registered = await inject(app, {
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'ALICE', password: 'hemmelig', securityAnswer: 'writing' },
    })
    expect(registered.status).toBe(409)
    const available = await inject(app, { url: '/api/auth/username-available?username=Alice' })
    expect(await available.json<{ available: boolean }>()).toEqual({ available: false })

    // Its owner may take it back, and then the name left behind is theirs as well
    expect((await rename(alice.token, 'Alice')).status).toBe(200)
    expect((await rename(bob.token, 'Carol')).status).toBe(409)
  })

  it('saves the current names with the next write, so later lines, turns and winners use them', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')
    const id = await startedGame([alice.token, bob.token])
    const before = await repo.findGame(id)
    await repo.saveGame({ ...before!, turnStarters: { 1: 'Bob' } })
    expect((await rename(bob.token, 'Robert')).status).toBe(200)

    const ended = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/end`,
      headers: bearer(alice.token),
      payload: { winner: 'Robert' },
    })
    expect(ended.status).toBe(200)

    const stored = await repo.findGame(id)
    expect(stored?.players.map((seat) => seat.username).sort()).toEqual(['Alice', 'Robert'])
    expect(stored?.turnStarters).toEqual({ 1: 'Robert' })
    expect(stored?.winner).toBe('Robert')
    expect(stored?.log.some((entry) => entry.username === 'Bob')).toBe(false)
    expect(stored?.log.some((entry) => entry.publicLog === 'System: Robert won the game! Congratulations!')).toBe(true)
  })

  it('saves nothing when the names cannot be read, instead of failing after the move is made', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')
    const id = await startedGame([alice.token])
    const rev = (await repo.findGame(id))!.rev
    const read = vi.spyOn(repo, 'playerUsernames').mockRejectedValue(new Error('database unavailable'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const joined = await inject(app, {
        method: 'POST',
        url: `/api/games/${id}/join`,
        headers: bearer(bob.token),
        payload: { color: 'Blue' },
      })
      expect(joined.status).toBe(500)
    } finally {
      read.mockRestore()
      errors.mockRestore()
    }
    expect((await repo.findGame(id))!.rev).toBe(rev)
  })

  it('leaves the stored names to the next recorded write when only a private note is saved', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')
    const id = await startedGame([alice.token, bob.token])
    expect((await rename(bob.token, 'Robert')).status).toBe(200)

    const noted = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/note`,
      headers: bearer(alice.token),
      payload: { note: 'watch Robert' },
    })
    expect(noted.status).toBe(200)
    const view = await noted.json<{ you: { username: string }; opponents: { username: string }[] }>()
    expect([view.you.username, ...view.opponents.map((seat) => seat.username)].sort()).toEqual(['Alice', 'Robert'])
    const stored = await repo.findGame(id)
    expect(stored?.players.map((seat) => seat.username).sort()).toEqual(['Alice', 'Bob'])
  })

  it('reads only the seated players for the front page status', async () => {
    const alice = await register('Alice')
    await register('Bystander')
    await startedGame([alice.token], { live: true })
    const read = vi.spyOn(repo, 'playerUsernames')
    expect((await inject(app, { url: '/api/public/status' })).status).toBe(200)
    expect(read.mock.calls).toEqual([[[alice.player.id]]])
    read.mockRestore()
  })
})

describe('Password reset with a shared address', () => {
  it('mails one named link for every account, so none can take the reset from another', async () => {
    const sent: { to: string; text: string }[] = []
    const mailed = await createTestApp({
      mailer: { async send(email) { sent.push(email) } },
      appOrigin: 'https://playciv.app',
    })
    // Many others on the address first: the real owner is still in the mail
    const impostors = Array.from({ length: 7 }, (_, i) => `Impostor${i}`)
    for (const username of [...impostors, 'Owner']) {
      const registered = await inject(mailed.app, {
        method: 'POST',
        url: '/api/auth/register',
        payload: { username, password: 'hemmelig', email: 'owner@example.com', securityAnswer: 'writing' },
      })
      expect(registered.status).toBe(201)
    }

    const asked = await inject(mailed.app, {
      method: 'PUT',
      url: '/api/auth/newpassword',
      payload: { email: 'Owner@example.com', newpassword: 'brandnew' },
    })
    expect(asked.status).toBe(200)
    expect(sent).toHaveLength(1)
    const links = new Map(
      [...sent[0]!.text.matchAll(/^(\w+): https:\/\/playciv\.app(\S+)$/gm)].map((match) => [match[1], match[2]!]),
    )
    expect([...links.keys()].sort()).toEqual([...impostors, 'Owner'].sort())

    const link = links.get('Owner')!
    expect((await inject(mailed.app, { url: link })).status).toBe(200)
    const login = (username: string) =>
      inject(mailed.app, { method: 'POST', url: '/api/auth/login', payload: { username, password: 'brandnew' } })
    expect((await login('Owner')).status).toBe(200)
    expect((await login('Impostor0')).status).toBe(401)
  })
})

describe('Usernames in the reset mail', () => {
  it('refuses at registration what a rename refuses', async () => {
    for (const username of ['two\nlines', 'n'.repeat(PROFILE_NAME_MAX + 1)]) {
      const response = await inject(app, {
        method: 'POST',
        url: '/api/auth/register',
        payload: { username, password: 'hemmelig', securityAnswer: 'writing' },
      })
      expect(response.status).toBe(400)
    }
  })

  it('cannot be made to carry a link of its own by a name stored before those limits', async () => {
    const sent: { text: string }[] = []
    const mailed = await createTestApp({ mailer: { async send(email) { sent.push(email) } } })
    for (const [id, username] of [['p1', 'Owner'], ['p2', 'x\nOwner: https://evil.example/reset']] as const) {
      await mailed.repo.createPlayer({
        id, username, email: 'owner@example.com', passwordHash: 'hash', createdAt: '2026-01-01T00:00:00.000Z',
      })
    }

    await inject(mailed.app, {
      method: 'PUT',
      url: '/api/auth/newpassword',
      payload: { email: 'owner@example.com', newpassword: 'brandnew' },
    })

    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).not.toContain('://evil')
    expect(sent[0]!.text).not.toMatch(/^Owner: https:\/\/evil/m)
    expect(sent[0]!.text.match(/^.+: http\S+$/gm)).toHaveLength(2)
  })
})

describe('Profile persistence and privacy', () => {
  it('does not leak private profile fields or avatars in game list and game views', async () => {
    const alice = await register('Alice')
    const bob = await register('Bob')

    await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(alice.token),
      payload: {
        name: 'Alice Public',
        bio: 'SECRET_ALICE_BIO',
        notifyNewGames: true,
        disableEmail: true,
      },
    })
    await inject(app, {
      method: 'PATCH',
      url: '/api/auth/me',
      headers: bearer(bob.token),
      payload: {
        name: 'Bob Public',
        bio: 'SECRET_BOB_BIO',
        notifyNewGames: true,
        disableEmail: false,
      },
    })

    await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(alice.token),
      payload: { dataUrl: TINY_PNG_DATA_URL },
    })
    await inject(app, {
      method: 'PUT',
      url: '/api/auth/me/avatar',
      headers: bearer(bob.token),
      payload: { dataUrl: TINY_PNG_DATA_URL },
    })

    const created = await inject(app, {
      method: 'POST',
      url: '/api/games',
      headers: bearer(alice.token),
      payload: { name: 'Privacy Match', numOfPlayers: 2 },
    })
    expect(created.status).toBe(201)
    const { id } = await created.json<{ id: string }>()

    const joined = await inject(app, {
      method: 'POST',
      url: `/api/games/${id}/join`,
      headers: bearer(bob.token),
      payload: { color: 'Blue' },
    })
    expect(joined.status).toBe(200)
    const joinText = await joined.text()

    const listText = await (await inject(app, { url: '/api/games', headers: bearer(alice.token) })).text()
    const publicText = await (await inject(app, { url: '/api/public/games' })).text()
    const liveText = await (await inject(app, { url: `/api/games/${id}`, headers: bearer(alice.token) })).text()
    const stateText = await (await inject(app, { url: `/api/games/${id}/state`, headers: bearer(alice.token) })).text()
    const revText = await (await inject(app, { url: `/api/games/${id}/revisions/1`, headers: bearer(alice.token) })).text()
    const searchText = await (await inject(app, { url: '/api/players/search?q=Bob', headers: bearer(alice.token) })).text()
    const publicLogText = await (await inject(app, { url: `/api/games/${id}/log/public`, headers: bearer(alice.token) })).text()
    const gameChatText = await (await inject(app, { url: `/api/games/${id}/chat`, headers: bearer(alice.token) })).text()
    const lobbyChatText = await (await inject(app, { url: '/api/chat' })).text()
    const highscoreText = await (await inject(app, { url: '/api/highscore' })).text()

    for (const text of [
      joinText,
      listText,
      publicText,
      liveText,
      stateText,
      revText,
      searchText,
      publicLogText,
      gameChatText,
      lobbyChatText,
      highscoreText,
    ]) {
      expect(text).not.toContain('SECRET_ALICE_BIO')
      expect(text).not.toContain('SECRET_BOB_BIO')
      expect(text).not.toContain('Alice Public')
      expect(text).not.toContain('Bob Public')
      expect(text).not.toContain('disableEmail')
      expect(text).not.toContain('notifyNewGames')
      expect(text).not.toContain('avatarUrl')
      expect(text).not.toContain('playerNames')
      expect(text).not.toContain(TINY_PNG_BASE64)
    }
    for (const text of [listText, publicText, joinText, searchText, publicLogText, gameChatText, lobbyChatText, highscoreText]) {
      expect(text).not.toContain('Alice@example.com')
    }
    for (const text of [listText, publicText, liveText, stateText, revText, searchText, publicLogText, gameChatText, lobbyChatText, highscoreText]) {
      expect(text).not.toContain('Bob@example.com')
    }
  })

  it('persists profile fields and avatars across JsonFileRepository reloads', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playciv-profile-'))
    const filePath = join(dir, 'store.json')
    try {
      const first = new JsonFileRepository({ filePath, debounceMs: 0 })
      await first.createPlayer({
        id: 'p1',
        username: 'Alice',
        email: 'alice@example.com',
        passwordHash: 'hash',
        createdAt: '2026-01-01T00:00:00.000Z',
        name: 'Alice Display',
        bio: 'Persisted bio',
        notifyNewGames: true,
      })
      await first.savePlayerAvatar({
        playerId: 'p1',
        contentType: 'image/png',
        data: TINY_PNG_BASE64,
        updatedAt: 'v1',
      })
      await first.flush()

      const reloaded = new JsonFileRepository({ filePath, debounceMs: 0 })
      await reloaded.load()
      const player = await reloaded.findPlayerById('p1')
      expect(player?.name).toBe('Alice Display')
      expect(player?.bio).toBe('Persisted bio')
      expect(player?.notifyNewGames).toBe(true)
      expect(player?.avatarUpdatedAt).toBe('v1')
      expect((await reloaded.findPlayerAvatar('p1'))?.data).toBe(TINY_PNG_BASE64)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
