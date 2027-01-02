/** Pages are read at one address, `www.playciv.app`. */

import { describe, expect, it, vi } from 'vitest'

import worker from '../src/index.js'

const assets = vi.fn(async () => new Response('the page'))
const env = { ASSETS: { fetch: assets }, DB: {} } as never

const ask = (address: string, headers: Record<string, string> = { 'sec-fetch-mode': 'navigate' }, method = 'GET') =>
  worker.fetch(new Request(address, { headers, method }), env, {} as ExecutionContext)

describe('the one address', () => {
  it.each([
    ['https://playciv.app/', 'https://www.playciv.app/'],
    ['https://playciv.app/game/246961a9b2a9f942', 'https://www.playciv.app/game/246961a9b2a9f942'],
    ['https://playciv.app/reset?token=abc', 'https://www.playciv.app/reset?token=abc'],
    ['http://playciv.app/turn-based', 'https://www.playciv.app/turn-based'],
    ['http://www.playciv.app/faq', 'https://www.playciv.app/faq'],
  ])('sends %s on', async (from, to) => {
    const response = await ask(from)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(to)
  })

  it('knows a page by what it accepts, from a browser that does not say it is navigating', async () => {
    expect((await ask('https://playciv.app/', { accept: 'text/html,application/xhtml+xml' })).status).toBe(302)
  })

  it.each([
    ['the address itself', 'https://www.playciv.app/turn-based', { 'sec-fetch-mode': 'navigate' }],
    ['a local run', 'http://localhost:8787/turn-based', { 'sec-fetch-mode': 'navigate' }],
    ['another host', 'https://playciv.example.workers.dev/', { 'sec-fetch-mode': 'navigate' }],
    ['a file of a page already open', 'https://playciv.app/assets/index.js', { 'sec-fetch-mode': 'cors', accept: '*/*' }],
    ['the offline download', 'https://playciv.app/offline-files.json', { accept: '*/*' }],
  ])('answers %s', async (_name, address, headers) => {
    const response = await ask(address, headers as Record<string, string>)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('the page')
  })

  it('leaves the API where it is asked', async () => {
    const response = await ask('https://playciv.app/api/games', { accept: 'text/html' })
    // No secret here, so the API says so, which it can only do without being sent on
    expect(response.status).toBe(503)
  })
})
