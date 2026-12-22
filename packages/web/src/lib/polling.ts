/**
 * How often a live game is asked for changes (issue #473). Every request counts against the Workers Free plan, so a
 * quiet or hidden page asks less often.
 */

/** A live game that has just changed, or that cannot wait. */
export const LIVE_REFRESH_MS = 3_000
export const LIVE_SLOWER_MS = 5_000
export const LIVE_IDLE_MS = 10_000
/** Not stopped: a hidden page must still find a ready check in time. */
export const LIVE_HIDDEN_MS = 15_000
/** How long without a change before the page slows down, and slows down again. */
export const SLOWER_AFTER_MS = 30_000
export const IDLE_AFTER_MS = 120_000
/** The player whose own clock has this little left is followed closely, so a kick is seen in time. */
export const LOW_CLOCK_MS = 60_000

export function liveDelayMs(quietMs: number, hidden: boolean, urgent: boolean): number {
  if (urgent) return LIVE_REFRESH_MS
  if (hidden) return LIVE_HIDDEN_MS
  if (quietMs >= IDLE_AFTER_MS) return LIVE_IDLE_MS
  return quietMs >= SLOWER_AFTER_MS ? LIVE_SLOWER_MS : LIVE_REFRESH_MS
}

interface UrgencyView {
  readonly you: { readonly username: string } | null
  readonly readyCheck?: object | null
  readonly kick?: object | null
  readonly clock?: {
    readonly bankSeconds: number
    readonly leftMs: Readonly<Record<string, number>>
    readonly running: string | null
    readonly since: string | null
  } | null
}

/** A countdown is running, or the viewer's own clock is nearly or wholly used up. `serverNow` is the server's time. */
export function isUrgent(view: UrgencyView, serverNow: number): boolean {
  if (view.readyCheck != null || view.kick != null) return true
  const clock = view.clock
  const me = view.you?.username
  if (clock == null || me === undefined || clock.running !== me || clock.since === null) return false
  const left = (clock.leftMs[me] ?? clock.bankSeconds * 1000) - (serverNow - Date.parse(clock.since))
  return left <= LOW_CLOCK_MS
}

const isHidden = (): boolean => document.visibilityState === 'hidden'

/** Runs `onVisible` each time the page is shown again. Returns the unsubscribe. */
export function whenVisible(onVisible: () => void): () => void {
  const listener = (): void => {
    if (!isHidden()) onVisible()
  }
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

/**
 * Calls `poll` at the pace of `liveDelayMs` until stopped. `poll` answers whether anything had changed, and must not
 * throw.
 */
export function followLiveGame(poll: () => Promise<boolean>, urgent: () => boolean): () => void {
  let quietSince = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let polling = false
  let stopped = false

  const schedule = (): void => {
    clearTimeout(timer)
    if (stopped) return
    timer = setTimeout(() => { void run() }, liveDelayMs(Date.now() - quietSince, isHidden(), urgent()))
  }
  const run = async (): Promise<void> => {
    if (polling) return
    polling = true
    clearTimeout(timer)
    try {
      if (await poll()) quietSince = Date.now()
    } finally {
      polling = false
      schedule()
    }
  }
  const onVisibility = (): void => {
    if (isHidden()) return schedule()
    quietSince = Date.now()
    void run()
  }

  document.addEventListener('visibilitychange', onVisibility)
  schedule()
  return () => {
    stopped = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
