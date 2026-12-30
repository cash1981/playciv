// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import { download, downloaded } from './offline.js'

/** The cache and the site, as `download` sees them. */
function setUp(site: Record<string, string>, failing: string[] = []) {
  const stored = new Map<string, Response>()
  const fetched: string[] = []
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (path: string) => stored.get(path)?.clone(),
      put: async (path: string, response: Response) => void stored.set(path, response),
      keys: async () => [...stored.keys()].map((path) => ({ url: `https://playciv.test${path}` })),
      delete: async (request: { url: string }) => stored.delete(new URL(request.url).pathname),
    }),
  })
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/offline-files.json') return new Response(JSON.stringify({ bytes: 1, files: site }), { headers: { 'content-type': 'application/json' } })
    fetched.push(path)
    return new Response('x', { status: failing.includes(path) ? 500 : 200 })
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
    expect([...stored.keys()].sort()).toEqual(['/a.js', '/b.js', '/index.html', '/offline-files.json'])
  })

  it('does not count as downloaded, and keeps no page, when a file is missing', async () => {
    const { stored } = setUp({ '/index.html': '1', '/a.js': '1' }, ['/a.js'])
    await expect(download()).rejects.toThrow('/a.js')
    expect(stored.has('/index.html')).toBe(false)
    expect(await downloaded()).toBeNull()
  })
})
