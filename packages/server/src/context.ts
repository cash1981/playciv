/**
 * The bits every route builds on: the signed-in player, loading and saving a
 * game, and wrapping the engine `Result` in an HTTP response.
 */

import type { EngineError, GameState, PlayerView, Playerhand } from '@civ/engine'
import { completeKick, expireTradeOffers, kickIsOverdue, reconcileGreatPersonBlockades, reconcileHenryFordMovement, reconcilePyramidsBlockade, tickClock, toPlayerView } from '@civ/engine'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'

import type { ResetTokenSigner, TokenSigner } from './auth.js'
import { newId } from './auth.js'
import { sendEngineError, sendError } from './errors.js'
import type { LiveChanges } from './live-changes.js'
import { recordReputation } from './reputation.js'
import type { Notifications } from './notifications.js'
import { sameJson } from './revision-delta.js'
import type { GameRevision, MailProvider, Repository, StoredPlayer } from './store/types.js'

export interface AppContext {
  readonly repo: Repository
  readonly tokens: TokenSigner
  /** Signs the password-reset links (issue #37); a key separate from `tokens`. */
  readonly resetTokens: ResetTokenSigner
  readonly notifications: Notifications
  /** Absolute base URL of the web app, used in email links. */
  readonly appOrigin: string
  /** The mail providers whose keys are set; the admin mail settings report it, never the keys. */
  readonly mailProviders: readonly MailProvider[]
  readonly now: () => Date
  /** Tells open pages of a live game that it changed. */
  readonly liveChanges: LiveChanges
}

/** The Hono context variables set once `authenticate` has run. */
export type Variables = { player: StoredPlayer }

/** Requires a valid bearer token and puts the player on the context. */
export function authenticateWith(context: AppContext) {
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const header = c.req.header('authorization')
    if (header === undefined || !header.startsWith('Bearer ')) {
      return sendError(c, 401, 'UNAUTHORIZED', 'Missing bearer token')
    }

    const payload = context.tokens.verify(header.slice('Bearer '.length))
    if (payload === undefined) {
      return sendError(c, 401, 'UNAUTHORIZED', 'Invalid or expired token')
    }

    const player = await context.repo.findPlayerById(payload.playerId)
    if (player === undefined) {
      return sendError(c, 401, 'UNAUTHORIZED', 'Unknown player')
    }

    if (player.disabled === true) {
      return sendError(c, 403, 'ACCOUNT_DISABLED', 'This account is disabled')
    }

    c.set('player', player)
    await next()
  })
}

/**
 * Like `authenticateWith`, but a request with no bearer token at all is not
 * an error — the route runs anyway, with `currentPlayer` unavailable. For
 * routes that project a `PlayerView`-shaped response, an absent viewer works
 * the same way a non-member viewer already does: `toPlayerView` returns
 * `you: null` and only public data (issue #81 — read-only viewing).
 *
 * A token that *is* present but invalid, expired or disabled still answers
 * 401/403 exactly like `authenticateWith` — silently downgrading it to
 * "spectator" would hide a real player's expired session behind what looks
 * like their own game turning read-only.
 */
export function authenticateOptionallyWith(context: AppContext) {
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const header = c.req.header('authorization')
    if (header === undefined || !header.startsWith('Bearer ')) {
      await next()
      return
    }

    const payload = context.tokens.verify(header.slice('Bearer '.length))
    if (payload === undefined) {
      return sendError(c, 401, 'UNAUTHORIZED', 'Invalid or expired token')
    }

    const player = await context.repo.findPlayerById(payload.playerId)
    if (player === undefined) {
      return sendError(c, 401, 'UNAUTHORIZED', 'Unknown player')
    }
    if (player.disabled === true) {
      return sendError(c, 403, 'ACCOUNT_DISABLED', 'This account is disabled')
    }

    c.set('player', player)
    await next()
  })
}

/** Requires a valid, currently enabled account with the persisted admin role. */
export function requireAdminWith(context: AppContext) {
  const authenticate = authenticateWith(context)
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const result = await authenticate(c, async () => undefined)
    if (result !== undefined) return result
    if (currentPlayer(c).role !== 'admin') {
      return sendError(c, 403, 'ADMIN_REQUIRED', 'Only admins may manage users')
    }
    await next()
  })
}

/** The signed-in player. Only call this from routes running `authenticate`. */
export function currentPlayer(c: Context<{ Variables: Variables }>): StoredPlayer {
  const player = c.get('player')
  if (player === undefined) {
    throw new Error('currentPlayer called without the authenticate middleware')
  }
  return player
}

/**
 * Stamps every log entry that has no timestamp yet with `now`. The engine is
 * pure and cannot call the clock itself, so it appends entries with
 * `createdAt: null`; the server is the one place allowed to know the time.
 * Entries that already carry a timestamp are left untouched.
 */
export function stampLog(state: GameState, now: string): GameState {
  return {
    ...state,
    log: state.log.map((entry) =>
      entry.createdAt === null ? { ...entry, createdAt: now } : entry,
    ),
  }
}

/**
 * What a revision stores of a game: private planning notes are deliberately
 * outside revision capture, so both the active and the withdrawn hands are
 * blanked. A player whose note is already empty keeps their object, so a state
 * and the one before it still share it (which is what makes diffing them cheap).
 */
export function revisionSnapshot(state: GameState): GameState {
  const blank = (player: Playerhand): Playerhand =>
    player.gamenote === '' ? player : { ...player, gamenote: '' }
  return {
    ...state,
    players: state.players.map(blank),
    withdrawnPlayers: state.withdrawnPlayers.map(blank),
  }
}

/**
 * Whether two live states differ only in private notes (and `rev`), the one kind
 * of unrecorded change a delta against the newest revision does not need to know
 * about: revision snapshots blank the notes anyway.
 */
export function differOnlyInNotes(before: GameState, after: GameState): boolean {
  return sameJson({ ...revisionSnapshot(before), rev: 0 }, { ...revisionSnapshot(after), rev: 0 })
}

export function createGameRevision(
  before: GameState | undefined,
  state: GameState,
  actor: Pick<StoredPlayer, 'id' | 'username'>,
  createdAt: string,
  fallbackDescription: string,
  /** Replaces the joined public log lines, for an action whose lines should not all show. */
  publicDescriptionOverride?: string,
): GameRevision {
  const previousIds = new Set(before?.log.map((entry) => entry.id) ?? [])
  const entries = state.log.filter((entry) => !previousIds.has(entry.id))
  const publicDescription =
    publicDescriptionOverride ??
    (entries
      .map((entry) => entry.publicLog)
      .filter((description) => description !== '')
      .join(' · ') ||
      fallbackDescription)
  const privateDescriptions: Record<string, string> = {}
  for (const entry of entries) {
    if (entry.playerId === null || entry.privateLog === '') continue
    privateDescriptions[entry.playerId] = [privateDescriptions[entry.playerId], entry.privateLog]
      .filter((description): description is string => description !== undefined && description !== '')
      .join(' · ')
  }
  return {
    gameId: state.id,
    revision: state.rev,
    createdAt,
    actor: { playerId: actor.id, username: actor.username },
    publicDescription,
    privateDescriptions,
    logIds: entries.map((entry) => entry.id),
    state: revisionSnapshot(state),
  }
}

/**
 * Runs an engine action against a stored game: load, call, save, and answer
 * with the player's own view of the new state.
 *
 * `clientRev` is optional. When supplied, it must match the stored game's
 * `rev` counter; if it does not, a 409 Conflict is returned before the action
 * runs. This prevents last-write-wins data loss when two players act on the
 * same object simultaneously (most relevant to the battle arena).
 *
 * `rev` is always incremented on every successful write.
 *
 * `options.after` runs once the write has been committed. It exists for
 * best-effort side effects such as email notifications: it is awaited, but a
 * throw from it is logged and swallowed so a mail problem can never turn a
 * successful game action into a failed request.
 */
export interface ApplyToGameInfo {
  readonly before: GameState
  readonly after: GameState
}

export interface ApplyToGameOptions {
  readonly record?: boolean
  readonly description?: string
  /** Who the history says did it, when naming the player who asked would tell what is not for everybody. */
  readonly actor?: Pick<StoredPlayer, 'id' | 'username'>
  /**
   * The public text of the revision when it should not be every new public log
   * line joined (the end of a game names only the winner). `undefined` keeps the
   * joined lines. Ignored with `record: false`, which makes no revision.
   */
  readonly publicDescription?: (info: ApplyToGameInfo) => string | undefined
  readonly after?: (info: ApplyToGameInfo) => Promise<void> | void
  /**
   * When the action answers with the very state it was given, nothing changed:
   * skip the save, keep `rev` and the history as they are, and answer with the
   * current projection. For a retry that the engine recognises as already done.
   * Off by default, so no other route changes.
   */
  readonly skipSaveWhenUnchanged?: boolean
  /**
   * The action rewinds the game to a saved revision, so cards and stats come back together from the same snapshot and
   * Henry Ford's point in Movement is already consistent with his card: it is not reconciled again (a cancellation).
   */
  readonly snapshotRewind?: boolean
  /** Allows an already-committed request ID to return its result on a stale revision. */
  readonly allowIdempotentRetry?: boolean
  /** The action is the completion of a kick itself, so it is not completed first. */
  readonly completesKick?: boolean
}

/** The longest an action waits for its change to be announced. */
export const ANNOUNCE_WAIT_MS = 1_000

/** Says that a live game changed. The change is saved, so a socket layer that fails or hangs costs only speed. */
export function announceChange(context: AppContext, gameId: string, rev: number): Promise<void> {
  return announce(() => context.liveChanges.changed(gameId, rev))
}

/** Says that the timeline of a live game has a new line, under the same terms. */
export function announceChat(context: AppContext, gameId: string): Promise<void> {
  return announce(() => context.liveChanges.chatted(gameId))
}

export async function announce(send: () => void | Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, ANNOUNCE_WAIT_MS) })
  try {
    await Promise.race([send(), late])
  } catch (error) {
    console.error('Live pages could not be told of a change', error)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Ends a live game whose kick countdown has run out (issue #473). There is no background timer: this runs on the next
 * request that would change the game, or when a player's client asks. Before the deadline it changes nothing.
 */
export function completeOverdueKick(
  context: AppContext,
  c: Context<{ Variables: Variables }>,
  gameId: string,
): Promise<Response> {
  const at = new Date().toISOString()
  return applyToGame(context, c, gameId, (state) => completeKick(state, { at }), undefined, {
    completesKick: true,
    skipSaveWhenUnchanged: true,
    after: async ({ before, after }) => {
      if (before.active && !after.active) await context.notifications.gameEnded(after)
    },
  })
}

/** An ended game is read-only for everyone except the admin role. */
export function isLockedForViewer(game: GameState, viewer: Pick<StoredPlayer, 'role'>): boolean {
  return !game.active && viewer.role !== 'admin'
}

export function gameEndedResponse(c: Context<{ Variables: Variables }>): Response {
  return sendError(c, 409, 'GAME_ENDED', 'This game has ended and can no longer be changed')
}

export async function applyToGame(
  context: AppContext,
  c: Context<{ Variables: Variables }>,
  gameId: string,
  action: (state: GameState) => { ok: true; value: GameState } | { ok: false; error: EngineError },
  clientRev?: number,
  options: ApplyToGameOptions = {},
): Promise<Response> {
  const game = await context.repo.findGame(gameId)
  if (game === undefined) {
    return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
  }

  if (isLockedForViewer(game, currentPlayer(c))) return gameEndedResponse(c)

  // An action that arrives after the countdown ran out is too late: the game ends instead. A write that leaves no record
  // (a private note) is not an action: it is saved, and the kick is completed by whatever comes next
  if (options.completesKick !== true && options.record !== false && kickIsOverdue(game, new Date().toISOString())) {
    const ended = await completeOverdueKick(context, c, gameId)
    return ended.ok
      ? sendError(c, 409, 'LIVE_REFUSED', 'The kick countdown had run out, so the game has ended.')
      : ended
  }

  if (clientRev !== undefined && clientRev !== game.rev) {
    if (options.allowIdempotentRetry === true) {
      const retryState = game.logSecret === '' ? { ...game, logSecret: newId() } : game
      const retry = action(retryState)
      if (retry.ok && retry.value === retryState) {
        return c.json(liveView(await hydrateGameUsernames(context.repo, settleBlockades(game)), currentPlayer(c).id))
      }
    }
    return sendError(
      c,
      409,
      'CONFLICT',
      `Game was modified concurrently (expected rev ${clientRev}, got ${game.rev}). Reload and retry.`,
    )
  }

  // A game saved before public item numbers were keyed has an empty key. Give
  // it a random one before anything is logged, or the numbers stay guessable.
  // The object the action gets, so "unchanged" can be told by identity below
  // A save from before per-card blockade marks has none yet: they are drawn before the action is checked, so a card the
  // blockade puts out of play cannot be played from an unmarked hand (the draw is seeded, so it is the one the view showed)
  const keyed = game.logSecret === '' ? { ...game, logSecret: newId() } : game
  // (not for a private note: it must stay a note, and a note changes no board)
  const given = options.record === false ? keyed : settleBlockades(keyed)
  const result = action(given)
  if (!result.ok) return sendEngineError(c, result.error)

  // Notes and other non-recorded writes make rev counters non-contiguous in history.
  // Capture the exact before-action revision rather than guessing from a primary log ID.
  const known = result.value.assistedActions === game.assistedActions ? undefined : new Set(game.assistedActions.map((old) => old.id))
  if ((known !== undefined && result.value.assistedActions.some((r) => !known.has(r.id))) ||
      (result.value.cancellations?.events.length ?? 0) > (game.cancellations?.events.length ?? 0)) {
    // Only whether the checkpoint is there: rebuilding its state would read a keyframe and its deltas on every action
    if (!(await context.repo.hasGameRevision(gameId, game.rev))) {
      // The checkpoint keeps the picks just drawn: a cancellation later reads this hand to see which card could react
      const baselineSaved = await context.repo.saveGameWithRevision(given,
        createGameRevision(given, given, currentPlayer(c), new Date().toISOString(), 'Before assisted action'),
        game.rev)
      if (!baselineSaved) return sendError(c, 409, 'CONFLICT', 'Game changed before the action. Reload and retry.')
    }
  }

  const now = new Date().toISOString()
  // Which Great Person cards a blockade puts out of play follows the resulting state after every action, a cancellation's rewind
  // included: it reads the board and the cards as they stand and changes nothing when they already agree. Henry Ford's +1 in
  // the typed Movement follows his card too, except after a snapshot rewind (see `snapshotRewind`).
  const greatPersonsReconciled = options.record === false
    ? result.value
    : reconcilePyramidsBlockade(reconcileGreatPersonBlockades(result.value), given)
  const reconciled = expireTradeOffers(
    options.snapshotRewind === true ? greatPersonsReconciled : reconcileHenryFordMovement(given, greatPersonsReconciled),
    now,
  )

  if (options.skipSaveWhenUnchanged === true && reconciled === given) {
    return c.json(liveView(await hydrateGameUsernames(context.repo, given), currentPlayer(c).id))
  }

  // Private notes do not create replay checkpoints, but they still advance the
  // optimistic-concurrency token. Otherwise a note and a shared transition
  // could both commit from the same base revision and one would be lost.
  // The clock of a live game is charged here, the one place every change passes through. A private note changes nobody's
  // turn, so it is left to the next change and the note stays a note-only save
  const timed = options.record === false ? reconciled : tickClock(reconciled, now, currentPlayer(c).id)
  const stamped = stampLog({ ...timed, rev: game.rev + 1 }, now)

  if (options.record === false) {
    // A note leaves the chain of revisions alone; anything else this path saves
    // (an admin setting) makes the next revision a keyframe.
    const saved = await context.repo.saveGameIfRevision(stamped, game.rev, {
      notesOnly: differOnlyInNotes(game, stamped),
    })
    if (!saved) {
      return sendError(
        c,
        409,
        'CONFLICT',
        `Game was modified concurrently (expected rev ${game.rev}). Reload and retry.`,
      )
    }
  } else {
    const actor = currentPlayer(c)
    const baselineReady = await context.repo.ensureGameRevision(
      createGameRevision(undefined, game, actor, now, 'History starts here'),
      game.rev,
    )
    if (!baselineReady) {
      return sendError(
        c,
        409,
        'CONFLICT',
        `Game was modified concurrently (expected rev ${game.rev}). Reload and retry.`,
      )
    }
    const saved = await context.repo.saveGameWithRevision(
      stamped,
      createGameRevision(
        game,
        stamped,
        options.actor ?? actor,
        now,
        options.description ?? 'Game state updated',
        options.publicDescription?.({ before: game, after: stamped }),
      ),
      game.rev,
      // The live game before the action is the newest revision's state (notes
      // blanked), so the store can keep the revision as a small delta.
      revisionSnapshot(game),
    )
    if (!saved) {
      return sendError(
        c,
        409,
        'CONFLICT',
        `Game was modified concurrently (expected rev ${game.rev}). Reload and retry.`,
      )
    }
  }

  if (options.record !== false) await recordReputation(context.repo, game, stamped, now)

  // A private note concerns nobody else: it is announced to nobody
  if (stamped.live === true && !(options.record === false && differOnlyInNotes(game, stamped))) {
    await announceChange(context, gameId, stamped.rev)
  }

  // Here and not in a route: a countered cancellation can open the question again. First, so that it gets the held mail slot
  try {
    await context.notifications.killVotesOpened(game, stamped, currentPlayer(c).id)
  } catch (error) {
    console.error('Mailing the players asked about a Great Person kill failed', error)
  }

  if (options.after !== undefined) {
    try {
      await options.after({ before: game, after: stamped })
    } catch (error) {
      // A notification must never fail the game action that triggered it.
      console.error('Post-apply notification hook failed', error)
    }
  }

  return c.json(liveView(await hydrateGameUsernames(context.repo, stamped), currentPlayer(c).id))
}

/** Reads a game and answers with the player's view, changing nothing. */
export async function readGame(
  context: AppContext,
  c: Context<{ Variables: Variables }>,
  gameId: string,
  project: (state: GameState, viewerId: string) => unknown = liveView,
): Promise<Response> {
  const game = await context.repo.findGame(gameId)
  if (game === undefined) {
    return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
  }
  const hydrated = await hydrateGameUsernames(context.repo, game)
  return c.json(project(hydrated, c.get('player')?.id ?? ''))
}

/**
 * Projects each seat's current account username (and matching `winner`) onto
 * a `GameState` without mutating stored state, so game lists and views stay
 * up to date after a username change (issue #124).
 */
export function withCurrentUsernames(
  state: GameState,
  usernamesById: ReadonlyMap<string, string>,
): GameState {
  let changed = false
  const renamedByOld = new Map<string, string>()
  const players = state.players.map((seat) => {
    const current = usernamesById.get(seat.playerId)
    if (current === undefined || current === seat.username) return seat
    changed = true
    renamedByOld.set(seat.username, current)
    return { ...seat, username: current }
  })
  const withdrawnPlayers = state.withdrawnPlayers.map((seat) => {
    const current = usernamesById.get(seat.playerId)
    if (current === undefined || current === seat.username) return seat
    changed = true
    if (!renamedByOld.has(seat.username)) renamedByOld.set(seat.username, current)
    return { ...seat, username: current }
  })
  if (!changed) return state
  const oldWinner = state.winner
  const winners =
    state.winners !== undefined
      ? state.winners.map((name) => renamedByOld.get(name) ?? name)
      : undefined
  const winner =
    winners !== undefined && state.winners !== undefined && oldWinner === state.winners.join(', ')
      ? winners.join(', ')
      : oldWinner !== null
        ? (renamedByOld.get(oldWinner) ?? oldWinner)
        : null
  const endVote =
    state.endVote != null && state.endVote.winner !== null && renamedByOld.has(state.endVote.winner)
      ? { ...state.endVote, winner: renamedByOld.get(state.endVote.winner)! }
      : state.endVote
  return {
    ...state,
    players,
    withdrawnPlayers,
    winner,
    ...(winners !== undefined ? { winners } : {}),
    ...(endVote !== state.endVote ? { endVote } : {}),
  }
}

export async function hydrateGameUsernames(
  repo: Repository,
  state: GameState,
): Promise<GameState> {
  const ids = [...state.players, ...state.withdrawnPlayers].map((seat) => seat.playerId)
  if (ids.length === 0) return state
  const usernames = await repo.playerUsernames(ids)
  return withCurrentUsernames(state, usernames)
}

/**
 * Resolves a requested current username back to its stored seat username.
 * Checks the account's `playerId` first so a rename-and-reuse swap resolves
 * to the current holder rather than a stale seat carrying the old name.
 */
export function resolveStoredSeatUsername(
  state: GameState,
  requested: string,
  account: StoredPlayer | undefined,
): { readonly seatUsername: string; readonly displayLabel: string } {
  if (account !== undefined) {
    const seatById = state.players.find((player) => player.playerId === account.id)
    if (seatById !== undefined) {
      return { seatUsername: seatById.username, displayLabel: account.username }
    }
  }
  return { seatUsername: requested, displayLabel: requested }
}

/**
 * Rewrites a newly appended `System: <old> won the game! Congratulations!`
 * log line to the winner's current username while keeping `state.winner`
 * aligned with the stored seat username.
 */
export function rewriteWinnerLogLine(
  before: GameState,
  after: GameState,
  seatWinner: string | undefined,
  winnerLabel: string | undefined,
): GameState {
  if (
    !before.active ||
    after.active ||
    seatWinner === undefined ||
    winnerLabel === undefined ||
    seatWinner === winnerLabel
  ) {
    return after
  }
  const oldWinnerLine = `System: ${seatWinner} won the game! Congratulations!`
  const newWinnerLine = `System: ${winnerLabel} won the game! Congratulations!`
  return {
    ...after,
    log: after.log.map((entry, index) =>
      index >= before.log.length && entry.publicLog === oldWinnerLine
        ? { ...entry, publicLog: newWinnerLine }
        : entry,
    ),
  }
}

/**
 * How many of the newest log lines a live game response carries. The log panel reads the paged log endpoints and the page
 * never reads this field, so the whole history is not sent with every load and refresh (#410). Replays keep their own
 * full `publicLog` / `privateLog`.
 */
export const LIVE_LOG_LINES = 30

/**
 * A save from before the per-card Great Person marks has none: draw them, then bring Henry Ford's Movement in line with the
 * result (a card put out of play takes his point out). Seeded, so a view and the next write agree. Nothing is saved by a read.
 */
export const settleBlockades = (state: GameState): GameState =>
  reconcileHenryFordMovement(state, reconcileGreatPersonBlockades(state))

/**
 * The player's view for a live game response: `toPlayerView` with a bounded `log`. The state is already reconciled when it comes
 * from an action; the GET routes settle it first (`settleBlockades`).
 */
export const liveView = (state: GameState, viewerId: string): PlayerView & { readonly serverNow?: string } => {
  const view = toPlayerView(state, viewerId, { logLimit: LIVE_LOG_LINES })
  // A live game counts down to a deadline, so the client needs the server's clock, not the device's (issue #473)
  return state.live === true ? { ...view, serverNow: new Date().toISOString() } : view
}

export type { PlayerView }

// ---------------------------------------------------------------------------
// Small validation helpers, so the routes need no schemas
// ---------------------------------------------------------------------------

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export function requireString(
  body: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = body[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

export function optionalString(
  body: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = body[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * A JSON array of strings; `undefined` when the key is absent, `null` when it is present but is anything else (not an
 * array, or an array with a non-string), so a caller can refuse it instead of treating it as "not given".
 */
export function optionalStringList(
  body: Record<string, unknown>,
  key: string,
): string[] | undefined | null {
  if (!(key in body)) return undefined
  const value = body[key]
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) return null
  return value as string[]
}

export function optionalNumber(
  body: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = body[key]
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return undefined
}

export function optionalBoolean(
  body: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const value = body[key]
  return typeof value === 'boolean' ? value : undefined
}
