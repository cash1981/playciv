// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { isLocalPath, localSend, setLocalPlayer, setLocalTransport } from './localGames.js'

afterEach(() => {
  setLocalTransport(undefined)
  window.localStorage.clear()
})

describe('which requests stay in the browser', () => {
  it('keeps those of a saved game, and finds one whose id was lost when the games are listed', async () => {
    setLocalPlayer({ id: 'p', username: 'Ada' })
    setLocalTransport(async () => ({ status: 200, text: JSON.stringify([{ id: 'abc' }]) }))
    expect(isLocalPath('/api/games/abc')).toBe(false)
    await localSend('GET', '/api/games')
    expect(isLocalPath('/api/games/abc/computer')).toBe(true)
    expect(isLocalPath('/api/games/hosted')).toBe(false)
    expect(isLocalPath('/api/games')).toBe(false)
  })

  it('answers 401 when nobody is signed in', async () => {
    expect((await localSend('GET', '/api/games/abc')).status).toBe(401)
  })
})
