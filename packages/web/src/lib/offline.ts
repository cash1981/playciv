/**
 * Offline play (issue #506). The build writes `offline-files.json`, every file of the site with a hash of its content;
 * downloading puts them in the cache `public/sw.js` serves from, and a newer build fetches only what changed. The games
 * themselves are in IndexedDB (`local/storage.ts`).
 */

const CACHE = 'playciv-offline'
const LIST = '/offline-files.json'
/** Files fetched at the same time. */
const AT_ONCE = 6

export interface OfflineFiles {
  readonly bytes: number
  /** A hash of its content for each path. */
  readonly files: Readonly<Record<string, string>>
}

export const offlineSupported = (): boolean => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof caches !== 'undefined'

export async function offlineList(): Promise<OfflineFiles> {
  const response = await fetch(LIST, { cache: 'no-store' })
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) throw new Error('This build cannot be downloaded')
  return (await response.json()) as OfflineFiles
}

/** What has been downloaded, or `null` when nothing has, or not all of it. */
export async function downloaded(): Promise<OfflineFiles | null> {
  const stored = await (await caches.open(CACHE)).match(LIST)
  return stored === undefined ? null : ((await stored.json()) as OfflineFiles)
}

/** The page is asked for at `/`: a host may redirect `/index.html`, and a redirected answer cannot open a page. */
const source = (path: string): string => (path === '/index.html' ? '/' : path)

/** The same short hash the build writes for each file (`vite.config.ts`). */
async function hashOf(content: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', content))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 12)
}

/**
 * Whether the answer is the file the list is about. A host answers a file it no longer has with the page and status 200. The
 * page itself may be changed on the way (a host can add to it), so for it the check is that its own files are in the list.
 */
async function isListed(path: string, response: Response, content: ArrayBuffer, files: OfflineFiles['files']): Promise<boolean> {
  if (path !== '/index.html') return (await hashOf(content)) === files[path]
  if (!(response.headers.get('content-type') ?? '').includes('html')) return false
  const assets = new TextDecoder().decode(content).match(/\/assets\/[^"'\s?#)]+/g) ?? []
  return assets.length > 0 && assets.every((asset) => files[asset] !== undefined)
}

let running: Promise<void> | null = null
const watchers = new Set<(done: number, total: number) => void>()

export const downloading = (): boolean => running !== null

/**
 * Fetches what is missing or changed since the last download, then drops what the build no longer has. The page is written
 * last, so a download that is cut off never leaves a page whose files are not there. A second call joins the one running.
 */
export function download(onProgress: (done: number, total: number) => void = () => undefined): Promise<void> {
  watchers.add(onProgress)
  running ??= run((done, total) => watchers.forEach((watcher) => watcher(done, total))).finally(() => {
    running = null
    watchers.clear()
  })
  return running
}

async function run(onProgress: (done: number, total: number) => void): Promise<void> {
  const list = await offlineList()
  const cache = await caches.open(CACHE)
  const before = (await downloaded())?.files ?? {}
  const wanted: string[] = []
  for (const [path, hash] of Object.entries(list.files)) {
    if (before[path] !== hash || (await cache.match(path)) === undefined) wanted.push(path)
  }
  const page = wanted.filter((path) => path === '/index.html')
  const rest = wanted.filter((path) => path !== '/index.html')
  let done = 0
  const get = async (path: string): Promise<void> => {
    // The header takes it past the service worker, which would answer with the copy it has
    const response = await fetch(source(path), { cache: 'no-cache', headers: { 'x-playciv-download': '1' } })
    if (!response.ok) throw new Error(`Could not download ${path}`)
    const content = await response.arrayBuffer()
    if (!(await isListed(path, response, content, list.files))) throw new Error(`The site changed while downloading ${path}`)
    await cache.put(path, new Response(content, { headers: { 'content-type': response.headers.get('content-type') ?? 'application/octet-stream' } }))
    onProgress(++done, wanted.length)
  }
  let failure: unknown
  const workers = Array.from({ length: AT_ONCE }, async () => {
    for (let path = rest.pop(); path !== undefined && failure === undefined; path = rest.pop()) {
      await get(path).catch((error: unknown) => {
        failure ??= error
      })
    }
  })
  await Promise.all(workers)
  if (failure !== undefined) throw failure
  for (const path of page) await get(path)
  for (const request of await cache.keys()) {
    const path = decodeURIComponent(new URL(request.url).pathname)
    if (path !== LIST && list.files[path] === undefined) await cache.delete(request)
  }
  await cache.put(LIST, new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json' } }))
}

export async function removeDownload(): Promise<void> {
  await caches.delete(CACHE)
}

/** Registers the service worker, which also makes the site installable, and brings a download up to date. */
export function startOffline(): void {
  if (!offlineSupported()) return
  void navigator.serviceWorker
    .register('/sw.js')
    .then(async () => {
      if ((await downloaded()) !== null) await download()
    })
    // No network, or a browser that will not: the download stays as it is
    .catch(() => undefined)
}

/** The browser's offer to install, which comes once and early: kept until a button asks for it. */
export interface InstallPrompt extends Event {
  readonly prompt: () => Promise<void>
}

let offer: InstallPrompt | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    offer = event as InstallPrompt
    listeners.forEach((listener) => listener())
  })
  window.addEventListener('appinstalled', () => {
    offer = null
    listeners.forEach((listener) => listener())
  })
}

export const installOffer = (): InstallPrompt | null => offer

export function onInstallOffer(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
