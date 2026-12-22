// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PING_MS, PONG_WAIT_MS, followLiveSocket } from './liveSocket.js'

class FakeSocket extends EventTarget {
  static readonly OPEN = 1
  static made: FakeSocket[] = []
  readyState = 0
  readonly sent: string[] = []
  closed = false

  constructor(readonly url: string) {
    super()
    FakeSocket.made.push(this)
  }

  send(data: string): void { this.sent.push(data) }
  close(): void { this.closed = true }
  opens(): void {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }

  hears(data: string): void { this.dispatchEvent(new MessageEvent('message', { data })) }
  drops(): void { this.dispatchEvent(new Event('close')) }
}

const latest = (): FakeSocket => FakeSocket.made.at(-1) as FakeSocket

const setHidden = (hidden: boolean): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
}

const listener = () => ({ changed: vi.fn(), chat: vi.fn(), connected: vi.fn() })

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.made = []
  vi.stubGlobal('WebSocket', FakeSocket)
})

afterEach(() => {
  setHidden(false)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('followLiveSocket', () => {
  it('passes on each change, and nothing else that arrives', () => {
    const heard = listener()
    const stop = followLiveSocket('g1', heard)
    expect(latest().url).toBe(`ws://${window.location.host}/api/games/g1/socket`)
    latest().opens()
    expect(heard.connected).toHaveBeenLastCalledWith(true)

    for (const data of ['pong', 'nonsense', '{"type":"other","rev":1}', 'null', '{"type":"changed","rev":4}']) latest().hears(data)
    expect(heard.changed.mock.calls).toEqual([[4]])
    expect(heard.chat).not.toHaveBeenCalled()
    latest().hears('{"type":"chat"}')
    expect(heard.chat).toHaveBeenCalledTimes(1)
    expect(heard.changed).toHaveBeenCalledTimes(1)
    stop()
  })

  it('tries again ever later after failing, and says it lost only a socket it had', async () => {
    const heard = listener()
    const stop = followLiveSocket('g1', heard)

    latest().drops()
    expect(heard.connected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(FakeSocket.made).toHaveLength(2)

    // It opens and is closed at once: that is still a failure
    latest().opens()
    latest().drops()
    expect(heard.connected.mock.calls).toEqual([[true], [false]])
    await vi.advanceTimersByTimeAsync(1_999)
    expect(FakeSocket.made).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeSocket.made).toHaveLength(3)

    // One that has answered starts over
    latest().opens()
    latest().hears('pong')
    latest().drops()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(FakeSocket.made).toHaveLength(4)
    stop()
  })

  it('gives up on a socket that stops answering', async () => {
    const heard = listener()
    const stop = followLiveSocket('g1', heard)
    latest().opens()

    await vi.advanceTimersByTimeAsync(PING_MS)
    expect(latest().sent).toEqual(['ping'])
    latest().hears('pong')
    await vi.advanceTimersByTimeAsync(PONG_WAIT_MS)
    expect(heard.connected).toHaveBeenLastCalledWith(true)

    const first = latest()
    await vi.advanceTimersByTimeAsync(PING_MS)
    expect(heard.connected).toHaveBeenLastCalledWith(false)
    expect(first.closed).toBe(true)
    stop()
  })

  it('reconnects at once when the page is shown again, and closes for good when stopped', async () => {
    const stop = followLiveSocket('g1', listener())
    latest().drops()
    setHidden(false)
    expect(FakeSocket.made).toHaveLength(2)

    latest().opens()
    stop()
    expect(latest().closed).toBe(true)
    setHidden(false)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(FakeSocket.made).toHaveLength(2)
  })
})
