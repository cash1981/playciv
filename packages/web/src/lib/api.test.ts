// @vitest-environment jsdom

/**
 * `request()` has two jobs worth testing here: a body that is not JSON must
 * never surface as a raw `SyntaxError` (Cloudflare answers a Worker that
 * exceeded its limits with `503` and a plain-text `error code: 1102`), and a
 * transient gateway failure of a safe request gets a bounded retry while a
 * write does not.
 */

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useIsBusy } from './activity.js'
import { ApiError, NetworkError, api, storeToken } from './api.js'
import { setLocalPlayer, setLocalTransport } from './localGames.js'

/** A response stub with only the surface `request()` touches. */
interface StubResponse {
  readonly status: number
  readonly statusText: string
  readonly ok: boolean
  readonly text: () => Promise<string>
}

function stubResponse(status: number, body: string, statusText = ''): StubResponse {
  return { status, statusText, ok: status >= 200 && status < 300, text: async () => body }
}

/** Stubs `fetch` with one fixed response; returns the mock for call counts. */
function respondWith(status: number, body: string, statusText = ''): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async () => stubResponse(status, body, statusText))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Stubs `fetch` with one response per call, repeating the last one. */
function respondInSequence(responses: readonly StubResponse[]): ReturnType<typeof vi.fn> {
  let call = 0
  const fetchMock = vi.fn(async () => {
    const response = responses[Math.min(call, responses.length - 1)]
    call += 1
    return response ?? stubResponse(500, '')
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Resolves to the rejection value, avoiding `.catch` swallowing the type. */
const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(() => undefined, (caught: unknown) => caught)

beforeEach(() => {
  // Only the retry back-off uses timers, and driving it explicitly keeps the
  // suite fast. The promise chain is untouched.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  storeToken(null)
})

describe('api request error handling', () => {
  it('reports a non-JSON error body instead of throwing a SyntaxError', async () => {
    const fetchMock = respondWith(503, 'error code: 1102')

    const caught = rejectionOf(api.game('b87c44725c869148'))
    await vi.advanceTimersByTimeAsync(2_000)
    const error = await caught

    expect(error).toBeInstanceOf(ApiError)
    expect(error).not.toBeInstanceOf(SyntaxError)
    expect((error as ApiError).status).toBe(503)
    expect((error as ApiError).message).toContain('503')
    expect((error as ApiError).message).toContain('error code: 1102')
    // The initial attempt plus the two retries, then give up.
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('says the server is unavailable instead of printing an HTML error page (issue #479)', async () => {
    respondWith(503, '<!DOCTYPE html>\n<!--[if lt IE 7]> <html class="no-js ie6 oldie"> <![endif]-->')

    const caught = rejectionOf(api.game('some-game'))
    await vi.advanceTimersByTimeAsync(2_000)

    expect(((await caught) as ApiError).message).toBe(
      'The server is temporarily unavailable (503). Try again in a moment.',
    )
  })

  it('tells the player to check a write before repeating it', async () => {
    respondWith(524, '<html><body>A timeout occurred</body></html>')

    const caught = await rejectionOf(api.draw('some-game', 'CIV'))

    expect((caught as ApiError).message).toBe(
      'The server is temporarily unavailable (524). Check whether your action went through before trying again.',
    )
  })

  it('leaves HTML out of the message for any other status', async () => {
    respondWith(500, '<html><body>Worker threw exception</body></html>', 'Internal Server Error')

    const caught = await rejectionOf(api.game('some-game'))

    expect((caught as ApiError).message).toBe('GET /api/games/some-game failed with 500 Internal Server Error')
  })

  it('keeps the server error code and message when the body is JSON', async () => {
    respondWith(
      500,
      JSON.stringify({ error: 'INTERNAL_ERROR', message: 'Something went wrong' }),
      'Internal Server Error',
    )

    const caught = await rejectionOf(api.game('some-game'))

    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).code).toBe('INTERNAL_ERROR')
    expect((caught as ApiError).message).toBe('Something went wrong')
  })

  it('rejects a 2xx body that is not JSON', async () => {
    respondWith(200, '<!doctype html>')

    const caught = await rejectionOf(api.game('some-game'))

    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).code).toBe('INVALID_RESPONSE')
  })

  it('returns the parsed payload for a normal JSON response', async () => {
    respondWith(200, JSON.stringify({ id: 'some-game', rev: 3 }), 'OK')

    await expect(api.game('some-game')).resolves.toEqual({ id: 'some-game', rev: 3 })
  })
})

describe('api retry on a transient gateway failure', () => {
  it('retries a GET 250 ms after a 503, then succeeds', async () => {
    const fetchMock = respondInSequence([
      stubResponse(503, 'error code: 1102'),
      stubResponse(200, JSON.stringify({ id: 'some-game', rev: 4 }), 'OK'),
    ])

    const pending = api.game('some-game')
    // The retry is not made before the 250 ms back-off elapses.
    await vi.advanceTimersByTimeAsync(249)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)

    await expect(pending).resolves.toEqual({ id: 'some-game', rev: 4 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries a GET twice, waiting 250 ms and then 1 s', async () => {
    const fetchMock = respondInSequence([
      stubResponse(503, ''),
      stubResponse(502, ''),
      stubResponse(200, JSON.stringify({ status: 'ok' }), 'OK'),
    ])

    const pending = api.game('some-game')
    await vi.advanceTimersByTimeAsync(250)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // The second wait is 1 s, so the third attempt is not made at 999 ms.
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)

    await expect(pending).resolves.toEqual({ status: 'ok' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not retry a write, because the game actions are not idempotent', async () => {
    const fetchMock = respondWith(503, 'error code: 1102')

    const caught = await rejectionOf(api.draw('some-game', 'CIV'))

    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).status).toBe(503)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not retry a 500 from our own server', async () => {
    const fetchMock = respondWith(
      500,
      JSON.stringify({ error: 'INTERNAL_ERROR', message: 'Something went wrong' }),
    )

    const caught = await rejectionOf(api.game('some-game'))

    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).code).toBe('INTERNAL_ERROR')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('api timeline and admin calls (issue #215)', () => {
  /** The path and the parsed JSON body of the one call the stub received. */
  const lastCall = (fetchMock: ReturnType<typeof vi.fn>): { path: unknown; body: unknown } => {
    const [path, init] = fetchMock.mock.calls[0] as [unknown, { body?: string } | undefined]
    return { path, body: init?.body === undefined ? undefined : JSON.parse(init.body) }
  }

  it('asks for the current page, then for the turn before a message', async () => {
    const fetchMock = respondWith(200, JSON.stringify({ messages: [], hasMore: false }))
    await api.chatPage('g1')
    expect(lastCall(fetchMock).path).toBe('/api/games/g1/chat')

    const second = respondWith(200, JSON.stringify({ messages: [], hasMore: false }))
    await api.chatPage('g1', 'm 1')
    expect(lastCall(second).path).toBe('/api/games/g1/chat?before=m%201')
  })

  it('sends a setup step with its request id and revision, and an undo with the step and nothing else', async () => {
    const placed = respondWith(200, '{}')
    await api.setup('g1', { step: 'capital', column: 4, row: 3, direction: 'east' }, 'req-1', 7)
    expect(lastCall(placed)).toEqual({
      path: '/api/games/g1/setup',
      body: { step: 'capital', column: 4, row: 3, direction: 'east', requestId: 'req-1', rev: 7 },
    })

    const figure = respondWith(200, '{}')
    await api.setup('g1', { step: 'figure', figure: 'white', column: 5, row: 2 }, 'req-2', 8)
    expect(lastCall(figure).body).toEqual({ step: 'figure', figure: 'white', column: 5, row: 2, requestId: 'req-2', rev: 8 })

    const trade = respondWith(200, '{}')
    await api.setup('g1', { step: 'trade' }, 'req-3', 9)
    expect(lastCall(trade).body).toEqual({ step: 'trade', requestId: 'req-3', rev: 9 })

    const undone = respondWith(200, '{}')
    await api.setup('g1', { undo: true, step: 'figure', figure: 'army' }, 'req-4', 10)
    expect(lastCall(undone).body).toEqual({ undo: true, step: 'figure', figure: 'army', requestId: 'req-4', rev: 10 })
  })

  it('sends Finish setup and the pass with the step, request id and revision only', async () => {
    const finish = respondWith(200, '{}')
    await api.setupFinish('g1', 'req-5', 11)
    expect(lastCall(finish)).toEqual({ path: '/api/games/g1/setup', body: { step: 'finish', requestId: 'req-5', rev: 11 } })

    const pass = respondWith(200, '{}')
    await api.setupPass('g1', 'req-6', 12)
    expect(lastCall(pass)).toEqual({ path: '/api/games/g1/setup', body: { step: 'pass', requestId: 'req-6', rev: 12 } })
  })

  it('sends the turn of a done mark, and the revision of an undo only when it is given', async () => {
    const first = respondWith(200, '{}')
    await api.markDone('g1', 'CM', 4)
    expect(lastCall(first)).toEqual({
      path: '/api/games/g1/turns/done',
      body: { phase: 'CM', turnNumber: 4 },
    })

    const second = respondWith(200, '{}')
    await api.unmarkDone('g1', 'CM', 4)
    expect(lastCall(second).path).toBe('/api/games/g1/turns/undone')

    const third = respondWith(200, '{}')
    await api.unmarkDone('g1', 'CM', 4, 17)
    expect(lastCall(third)).toEqual({
      path: '/api/games/g1/turns/undone',
      body: { phase: 'CM', turnNumber: 4, rev: 17 },
    })
  })

  it('posts an assisted action with its request id and the revision the client saw', async () => {
    const fetchMock = respondWith(200, '{}')

    await api.performAction('g1', 'chivalry', 'req-1', 9)

    expect(lastCall(fetchMock)).toEqual({
      path: '/api/games/g1/actions',
      body: { action: 'chivalry', requestId: 'req-1', rev: 9 },
    })
  })

  it('adds confirmedRepeat to an assisted action only when it is true', async () => {
    const plain = respondWith(200, '{}')
    await api.performAction('g1', 'chivalry', 'req-1', 9)
    expect(lastCall(plain).body).toEqual({ action: 'chivalry', requestId: 'req-1', rev: 9 })

    const declined = respondWith(200, '{}')
    await api.performAction('g1', 'chivalry', 'req-1', 9, false)
    expect(lastCall(declined).body).toEqual({ action: 'chivalry', requestId: 'req-1', rev: 9 })

    const confirmed = respondWith(200, '{}')
    await api.performAction('g1', 'chivalry', 'req-2', 10, true)
    expect(lastCall(confirmed)).toEqual({
      path: '/api/games/g1/actions',
      body: { action: 'chivalry', requestId: 'req-2', rev: 10, confirmedRepeat: true },
    })
  })

  it('posts a build with the city, the item, the square and rush only when it is set', async () => {
    const plain = respondWith(200, '{}')
    await api.build('g1', 'req-1', 9, {
      cityPieceId: 'city-1',
      item: { kind: 'building', assetId: 'buildings/library' },
      target: { column: 3, row: 4 },
    })
    expect(lastCall(plain)).toEqual({
      path: '/api/games/g1/actions',
      body: {
        action: 'build',
        requestId: 'req-1',
        rev: 9,
        cityPieceId: 'city-1',
        item: { kind: 'building', assetId: 'buildings/library' },
        target: { column: 3, row: 4 },
      },
    })

    const rushed = respondWith(200, '{}')
    await api.build('g1', 'req-2', 9, {
      cityPieceId: 'city-1',
      item: { kind: 'building', assetId: 'buildings/library' },
      target: { column: 3, row: 4 },
      rush: true,
    })
    expect(lastCall(rushed).body).toMatchObject({ action: 'build', requestId: 'req-2', rush: true })
  })

  it('posts a figure with its square and a unit with no target field at all', async () => {
    const army = respondWith(200, '{}')
    await api.build('g1', 'req-3', 9, { cityPieceId: 'city-1', item: { kind: 'army' }, target: { column: 3, row: 4 } })
    expect(lastCall(army).body).toEqual({
      action: 'build',
      requestId: 'req-3',
      rev: 9,
      cityPieceId: 'city-1',
      item: { kind: 'army' },
      target: { column: 3, row: 4 },
    })

    // The server refuses a target on a unit, so the key must be absent, not null
    const unit = respondWith(200, '{}')
    await api.build('g1', 'req-4', 9, {
      cityPieceId: 'city-1',
      item: { kind: 'unit', unitType: 'mounted' },
      rush: true,
    })
    const body = lastCall(unit).body as Record<string, unknown>
    expect(body).toEqual({
      action: 'build',
      requestId: 'req-4',
      rev: 9,
      cityPieceId: 'city-1',
      item: { kind: 'unit', unitType: 'mounted' },
      rush: true,
    })
    expect('target' in body).toBe(false)
  })

  it('adds confirmedOutOfTurn to a draw only when it is true', async () => {
    const plain = respondWith(200, '{}')
    await api.draw('g1', 'CIV')
    expect(lastCall(plain).body).toEqual({})

    const declined = respondWith(200, '{}')
    await api.draw('g1', 'CIV', false)
    expect(lastCall(declined).body).toEqual({})

    const confirmed = respondWith(200, '{}')
    await api.draw('g1', 'ANCIENT_WONDERS', true)
    expect(lastCall(confirmed)).toEqual({
      path: '/api/games/g1/draw/ANCIENT_WONDERS',
      body: { confirmedOutOfTurn: true },
    })
  })
})

describe('api house rule calls (issue #402)', () => {
  const lastCall = (fetchMock: ReturnType<typeof vi.fn>): { path: unknown; method: unknown; body: unknown } => {
    const [path, init] = fetchMock.mock.calls[0] as [unknown, { method?: string; body?: string } | undefined]
    return { path, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(init.body) }
  }

  it('sends house rules with a new game, and nothing extra when there are none', async () => {
    const withRules = respondWith(200, '{}')
    await api.createGame('G', 3, 'Red', undefined, [{ catalogId: 'c1' }, { title: 'T', description: 'D' }])
    expect(lastCall(withRules).body).toEqual({
      name: 'G',
      numOfPlayers: 3,
      color: 'Red',
      houseRules: [{ catalogId: 'c1' }, { title: 'T', description: 'D' }],
    })

    const none = respondWith(200, '{}')
    await api.createGame('G', 3, 'Red', ['bob'], [])
    expect(lastCall(none).body).toEqual({ name: 'G', numOfPlayers: 3, color: 'Red', invitedUsernames: ['bob'] })

    const plain = respondWith(200, '{}')
    await api.createGame('G', 3)
    expect(lastCall(plain).body).toEqual({ name: 'G', numOfPlayers: 3 })
  })

  it('sends pace with a new game and omits it when null or undefined (issue #448)', async () => {
    const withPace = respondWith(200, '{}')
    await api.createGame('Fast game', 2, 'Blue', undefined, undefined, 'fast')
    expect(lastCall(withPace).body).toEqual({
      name: 'Fast game',
      numOfPlayers: 2,
      color: 'Blue',
      pace: 'fast',
    })

    const withNull = respondWith(200, '{}')
    await api.createGame('Unset pace', 2, 'Blue', undefined, undefined, null)
    expect(lastCall(withNull).body).toEqual({
      name: 'Unset pace',
      numOfPlayers: 2,
      color: 'Blue',
    })

    const withOmitted = respondWith(200, '{}')
    await api.createGame('Omitted pace', 2)
    expect(lastCall(withOmitted).body).toEqual({
      name: 'Omitted pace',
      numOfPlayers: 2,
    })
  })

  it('reads the catalog and the admin catalog, and writes through POST and PATCH', async () => {
    const catalog = respondWith(200, '[]')
    await api.houseRuleCatalog()
    expect(lastCall(catalog)).toEqual({ path: '/api/house-rules/catalog', method: 'GET', body: undefined })

    const list = respondWith(200, '[]')
    await api.adminHouseRules()
    expect(lastCall(list).path).toBe('/api/admin/house-rules')

    const created = respondWith(201, '{}')
    await api.createAdminHouseRule({ title: 'T', description: 'D' })
    expect(lastCall(created)).toEqual({
      path: '/api/admin/house-rules',
      method: 'POST',
      body: { title: 'T', description: 'D' },
    })

    const updated = respondWith(200, '{}')
    await api.updateAdminHouseRule('hr 1', { enabled: false })
    expect(lastCall(updated)).toEqual({ path: '/api/admin/house-rules/hr%201', method: 'PATCH', body: { enabled: false } })

    const usage = respondWith(200, '[]')
    await api.houseRuleUsage()
    expect(lastCall(usage).path).toBe('/api/admin/house-rules/usage')
  })
})

describe('api requests and the global spinner', () => {
  /** A fetch that answers only when the test says so. */
  function heldFetch(): { release: (status: number, body: string) => void } {
    let release: (response: StubResponse) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<StubResponse>((resolve) => { release = resolve })),
    )
    return { release: (status, body) => release(stubResponse(status, body)) }
  }

  it('reports a write as busy until it has finished', async () => {
    const busy = renderHook(() => useIsBusy())
    const held = heldFetch()

    let pending: Promise<unknown> = Promise.resolve()
    act(() => { pending = api.draw('g1', 'CIV') })
    expect(busy.result.current).toBe(true)

    await act(async () => {
      held.release(200, '{}')
      await pending
    })
    expect(busy.result.current).toBe(false)
  })

  it('stops reporting a write that failed', async () => {
    const busy = renderHook(() => useIsBusy())
    const held = heldFetch()

    let pending: Promise<unknown> = Promise.resolve()
    act(() => { pending = rejectionOf(api.draw('g1', 'CIV')) })
    expect(busy.result.current).toBe(true)

    await act(async () => {
      held.release(409, '{"error":"CONFLICT","message":"stale"}')
      await pending
    })
    expect(busy.result.current).toBe(false)
  })

  it('does not report a read, because most reads are background polls', async () => {
    const busy = renderHook(() => useIsBusy())
    const held = heldFetch()

    let pending: Promise<unknown> = Promise.resolve()
    act(() => { pending = api.gameRev('g1') })
    expect(busy.result.current).toBe(false)

    await act(async () => {
      held.release(200, '{"rev":1}')
      await pending
    })
    expect(busy.result.current).toBe(false)
  })
})

describe('profile and credential endpoints', () => {
  const lastCall = (fetchMock: ReturnType<typeof vi.fn>): { path: unknown; method: unknown; body: unknown } => {
    const [path, init] = fetchMock.mock.calls[0] as [unknown, { method?: string; body?: string } | undefined]
    return { path, method: init?.method, body: init?.body === undefined ? undefined : JSON.parse(init.body) }
  }

  it('sends the right methods, paths, and bodies and keeps the token on 403 INVALID_PASSWORD', async () => {
    const profile = respondWith(200, '{"id":"p1","username":"Alice"}')
    await api.updateProfile({ name: 'Cash', bio: 'Hello', disableEmail: true, notifyNewGames: false })
    expect(lastCall(profile)).toEqual({
      path: '/api/auth/me',
      method: 'PATCH',
      body: { name: 'Cash', bio: 'Hello', disableEmail: true, notifyNewGames: false },
    })

    const upload = respondWith(200, '{"id":"p1","username":"Alice"}')
    await api.uploadAvatar('data:image/png;base64,AAAA')
    expect(lastCall(upload)).toEqual({
      path: '/api/auth/me/avatar',
      method: 'PUT',
      body: { dataUrl: 'data:image/png;base64,AAAA' },
    })

    const remove = respondWith(200, '{"id":"p1","username":"Alice"}')
    await api.deleteAvatar()
    expect(lastCall(remove)).toEqual({
      path: '/api/auth/me/avatar',
      method: 'DELETE',
      body: undefined,
    })

    const rename = respondWith(200, '{"id":"p1","username":"AliceNew"}')
    await api.updateUsername('AliceNew', 'secret')
    expect(lastCall(rename)).toEqual({
      path: '/api/auth/me/username',
      method: 'PUT',
      body: { username: 'AliceNew', currentPassword: 'secret' },
    })

    const email = respondWith(200, '{"id":"p1","username":"AliceNew"}')
    await api.updateEmail('new@example.com', 'secret')
    expect(lastCall(email)).toEqual({
      path: '/api/auth/me/email',
      method: 'PUT',
      body: { email: 'new@example.com', currentPassword: 'secret' },
    })

    const password = respondWith(200, '{"ok":true}')
    await api.updatePassword('oldpass', 'newpass')
    expect(lastCall(password)).toEqual({
      path: '/api/auth/me/password',
      method: 'PUT',
      body: { currentPassword: 'oldpass', newPassword: 'newpass' },
    })

    localStorage.setItem('civ.token', 'keep-me')
    respondWith(403, '{"error":"INVALID_PASSWORD","message":"Current password is incorrect"}')
    const err = await rejectionOf(api.updatePassword('wrong', 'newpass'))
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(403)
    expect((err as ApiError).code).toBe('INVALID_PASSWORD')
    expect(localStorage.getItem('civ.token')).toBe('keep-me')
  })

  it('stores the token a password change answers with, and resends a request it overtook', async () => {
    storeToken('before')
    const sent: (string | undefined)[] = []
    let answerPoll: (() => void) | undefined
    vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
      const token = (init?.headers as Record<string, string> | undefined)?.['authorization']
      if (path === '/api/auth/me/password') return stubResponse(200, '{"ok":true,"token":"after"}')
      sent.push(token)
      if (token !== 'Bearer before') return stubResponse(200, '{"id":"p1"}')
      // Left with the old token; the server answers only after the password has changed
      await new Promise<void>((resolve) => { answerPoll = resolve })
      return stubResponse(401, '{"error":"UNAUTHORIZED","message":"Invalid or expired token"}')
    }))

    const poll = api.me()
    await api.updatePassword('oldpass', 'newpass')
    expect(localStorage.getItem('civ.token')).toBe('after')
    answerPoll?.()

    await expect(poll).resolves.toEqual({ id: 'p1' })
    expect(sent).toEqual(['Bearer before', 'Bearer after'])
  })
})

describe('without a connection', () => {
  afterEach(() => {
    setLocalTransport(undefined)
    window.localStorage.clear()
  })

  it('tells the failed request apart, and starts a device game with the catalog rules picked while online', async () => {
    const catalog = [{ id: 'c1', title: 'No Relics', description: 'None.' }]
    respondWith(200, JSON.stringify(catalog))
    await api.houseRuleCatalog()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(api.houseRuleCatalog()).rejects.toBeInstanceOf(NetworkError)

    const asked: unknown[] = []
    setLocalPlayer({ id: 'p', username: 'Ada' })
    setLocalTransport(async (request) => {
      asked.push(request.body)
      return { status: 201, text: JSON.stringify({ id: 'here' }) }
    })
    await expect(api.createLocalGame('', 'Red', [{ catalogId: 'c1' }])).resolves.toMatchObject({ id: 'here' })
    expect(asked[0]).toMatchObject({ catalog, houseRules: [{ catalogId: 'c1' }], askCivilizations: true })
  })
})
