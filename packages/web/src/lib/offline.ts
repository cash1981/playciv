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

/**
 * Fetches what is missing or changed since the last download, then drops what the build no longer has. The page is written
 * last, so a download that is cut off never leaves a page whose files are not there.
 */
export async function download(onProgress: (done: number, total: number) => void = () => undefined): Promise<void> {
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
    const response = await fetch(source(path), { cache: 'no-cache' })
    if (!response.ok) throw new Error(`Could not download ${path}`)
    await cache.put(path, response)
    onProgress(++done, wanted.length)
  }
  const workers = Array.from({ length: AT_ONCE }, async () => {
    for (let path = rest.pop(); path !== undefined; path = rest.pop()) await get(path)
  })
  await Promise.all(workers)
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
