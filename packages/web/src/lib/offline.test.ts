// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { download, downloaded } from './offline.js'

const hash = (content: string): string => createHash('sha1').update(content).digest('hex').slice(0, 12)

/** The cache and the site, as `download` sees them. The content of a file is its version in `site`. */
function setUp(site: Record<string, string>, failing: string[] = [], gone: string[] = []) {
  const stored = new Map<string, Response>()
  const fetched: string[] = []
  // Every page has a script of its own
  site['/assets/app.js'] ??= '1'
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (path: string) => stored.get(path)?.clone(),
      put: async (path: string, response: Response) => void stored.set(path, response),
      keys: async () => [...stored.keys()].map((path) => ({ url: `https://playciv.test${path}` })),
      delete: async (request: { url: string }) => stored.delete(new URL(request.url).pathname),
    }),
  })
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/offline-files.json') return new Response(JSON.stringify({ bytes: 1, files: Object.fromEntries(Object.entries(site).map(([file, content]) => [file, hash(content)])) }), { headers: { 'content-type': 'application/json' } })
    fetched.push(path)
    const content = path === '/' ? `<script src="/assets/app.js"></script>${site['/index.html']}` : site[path]!
    // A host that no longer has a file answers with the page
    if (gone.includes(path)) return new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
    return new Response(content, { status: failing.includes(path) ? 500 : 200, headers: { 'content-type': path === '/' ? 'text/html' : 'text/javascript' } })
  })
  return { stored, fetched }
}

afterEach(() => vi.unstubAllGlobals())

describe('the download for offline play', () => {
  it('fetches only what changed and drops what the build no longer has', async () => {
    const site: Record<string, string> = { '/index.html': '1', '/a.js': '1', '/old.js': '1' }
    const { stored, fetched } = setUp(site)
    await download()
    fetched.length = 0
    delete site['/old.js']
    site['/index.html'] = '2'
    site['/b.js'] = '1'
    await download()
    expect(fetched).toEqual(['/b.js', '/'])
    expect([...stored.keys()].sort()).toEqual(['/a.js', '/assets/app.js', '/b.js', '/index.html', '/offline-files.json'])
  })

  it('does not count as downloaded, and keeps no page, when a file is missing', async () => {
    const { stored } = setUp({ '/index.html': '1', '/a.js': '1' }, ['/a.js'])
    await expect(download()).rejects.toThrow('/a.js')
    expect(stored.has('/index.html')).toBe(false)
    expect(await downloaded()).toBeNull()
  })

  it('refuses the page a host gives for a file it no longer has', async () => {
    const { stored } = setUp({ '/index.html': '1', '/a.js': '1' }, [], ['/a.js'])
    await expect(download()).rejects.toThrow('/a.js')
    expect(stored.has('/a.js')).toBe(false)
  })
})

describe('the service worker', () => {
  /** Runs `sw.js` and says whether it answers a request itself. */
  function answers(headers: Record<string, string>): boolean {
    const listeners = new Map<string, (event: unknown) => void>()
    const self = { addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener), location: { origin: 'https://playciv.test' } }
    const source = readFileSync(fileURLToPath(new URL('../../public/sw.js', import.meta.url)), 'utf8')
    new Function('self', 'caches', 'fetch', source)(self, { open: async () => ({ match: async () => new Response('old') }) }, async () => new Response('new'))
    let answered = false
    listeners.get('fetch')!({ request: new Request('https://playciv.test/board/a.png', { headers }), respondWith: () => (answered = true) })
    return answered
  }

  it('lets the download through to the network, and answers everything else from it', () => {
    expect(answers({ 'x-playciv-download': '1' })).toBe(false)
    expect(answers({})).toBe(true)
  })
})
