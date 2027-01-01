/**
 * Typed client for @civ/server.
 *
 * The game-state types come straight from the engine, so the client and the
 * server cannot drift apart. Only the DTOs the server defines itself are
 * repeated here.
 */

import { noteServerDate } from './serverClock.js'
import type {
  CancellationCommand,
  ActiveTurnStatus,
  AssistedActionKind,
  Board,
  BoardArea,
  BoardAsset,
  BoardHistoryEntry,
  BoardPiece,
  BuildChoice,
  BuildPayOption,
  HammerSources,
  BuildItem,
  BuildPayload,
  BuildSquare,
  BuildTarget,
  BuildUnavailable,
  CityActionOptions,
  CityBuildOptions,
  CityModifier,
  CityProduction,
  CoinSourceKey,
  CultureShare,
  DevoteToTheArtsOption,
  GamePace,
  HarvestChoiceView,
  HarvestOption,
  HighscoreResult,
  HouseRule,
  Government,
  GrowDirection,
  Item,
  LootClaimSummary,
  LootClaimView,
  LootCultureLevel,
  LootEffect,
  LootEffectKind,
  LootOption,
  OutskirtsSquare,
  PlayerStatKey,
  PlayerStats,
  PlayerView,
  RevealedEntry,
  ResourceKind,
  ScoutSquare,
  SetupFigure,
  SetupView,
  SheetName,
  SocialPolicyItem,
  StartBuildingProgramOption,
  TechItem,
  TurnPhase,
  UnitType,
  UpgradeFamilyOption,
  WaitingFor,
  WinnerEntry,
  TimeControl,
  Reputation,
  ReputationKind,
  ComputerLevel,
} from '@civ/engine'

import { beginActivity } from './activity.js'
import { isLocalPath, localSend } from './localGames.js'

export type {
  ActiveTurnStatus,
  AssistedActionKind,
  Board,
  BoardArea,
  BoardAsset,
  BoardHistoryEntry,
  BoardPiece,
  BuildChoice,
  BuildPayOption,
  HammerSources,
  BuildItem,
  BuildPayload,
  BuildSquare,
  BuildTarget,
  BuildUnavailable,
  CityActionOptions,
  CityBuildOptions,
  CityModifier,
  CityProduction,
  CoinSourceKey,
  CultureShare,
  DevoteToTheArtsOption,
  GamePace,
  HarvestChoiceView,
  HarvestOption,
  HighscoreResult,
  HouseRule,
  Government,
  GrowDirection,
  Item,
  LootClaimSummary,
  LootClaimView,
  LootCultureLevel,
  LootEffect,
  LootEffectKind,
  LootOption,
  OutskirtsSquare,
  PlayerStatKey,
  PlayerStats,
  PlayerView,
  RevealedEntry,
  ResourceKind,
  ScoutSquare,
  SetupFigure,
  SetupView,
  SheetName,
  SocialPolicyItem,
  StartBuildingProgramOption,
  TechItem,
  TurnPhase,
  UnitType,
  UpgradeFamilyOption,
  WaitingFor,
  WinnerEntry,
}

/**
 * One request to `POST /api/games/:id/setup` (#374): a capital, a figure, the starting trade or Egypt's wonder, or its undo;
 * or `finish` (the Finish setup button) and `pass` (End turn on the Setup tab).
 * The shape is the one the server's strict parser takes; whether the square is legal is the engine's decision.
 * `direction` is only for the Indian metropolis (the neighbouring central square it also covers lies that way).
 */
export type SetupRequestBody =
  | { readonly step: 'capital'; readonly column: number; readonly row: number; readonly direction?: GrowDirection }
  | { readonly step: 'figure'; readonly figure: SetupFigure; readonly column: number; readonly row: number }
  | { readonly step: 'trade' }
  | { readonly step: 'wonder'; readonly column: number; readonly row: number }
  | { readonly step: 'finish' }
  | { readonly step: 'pass' }
  | { readonly undo: true; readonly step: 'capital' | 'trade' | 'wonder' }
  | { readonly undo: true; readonly step: 'figure'; readonly figure: SetupFigure }

/** One server-backed page of the Revealed and Discarded Items feed (issue #51). */
export interface RevealedPage {
  readonly items: readonly RevealedEntry[]
  readonly total: number
  readonly page: number
  readonly size: number
}

/** One server-backed page of the public or private log, newest first (#410). */
export interface LogPage {
  readonly entries: readonly LogEntryDto[]
  readonly total: number
  readonly page: number
  readonly size: number
}

/** A hut or village draw from the token on this piece. Without it the draw is not from a token. */
export interface DrawToken {
  readonly fromPieceId: string
}

export interface PlayerDto {
  readonly id: string
  readonly username: string
  readonly email: string | null
  readonly role: 'user' | 'admin'
  readonly disabled: boolean
  readonly disableEmail?: boolean
  readonly notifyNewGames?: boolean
  readonly name?: string
  readonly bio?: string
  readonly avatarUrl?: string | null
}

export interface ProfileUpdate {
  readonly name?: string
  readonly bio?: string
  readonly disableEmail?: boolean
  readonly notifyNewGames?: boolean
}

export interface AdminUserDto extends PlayerDto {
  readonly createdAt: string
  /** Set by the unsubscribe link. The server has always sent it; the queue's recipient estimate reads it. */
  readonly disableEmail?: boolean
}

export interface AdminUserUpdate {
  readonly username?: string
  readonly email?: string | null
  readonly role?: 'user' | 'admin'
  readonly disabled?: boolean
  readonly disableEmail?: boolean
}

export type MailProviderName = 'resend' | 'mailjet'

/**
 * The mail provider failover settings (issue #384). `usage` is today's UTC `day`.
 * `configured` only says whether the server has that provider's keys; no key is
 * ever sent.
 */
export interface MailSettingsDto {
  readonly defaultProvider: MailProviderName
  readonly dailyLimit: number
  readonly day: string
  readonly usage: Readonly<Record<MailProviderName, number>>
  readonly configured: Readonly<Record<MailProviderName, boolean>>
}

export interface MailSettingsUpdate {
  readonly defaultProvider?: MailProviderName
  readonly dailyLimit?: number
}

/** What one admin email broadcast did (issue #92). */
export interface BroadcastResultDto {
  readonly sent: number
  /** Addresses accepted in this run; paste them into the next run's skip list. */
  readonly sentTo: readonly string[]
  readonly skipped: {
    readonly noAddress: number
    readonly unsubscribed: number
    readonly excluded: number
  }
  readonly failed: readonly { readonly email: string; readonly reason: string }[]
  /** Eligible but not attempted: the limit, the quota, the request budget or a stop. */
  readonly deferred: number
  readonly stopReason: string | null
}

/** A queued admin broadcast, sent a batch a day by the scheduled job. */
export interface BroadcastQueueDto {
  readonly id: string
  readonly subject: string
  readonly status: 'active' | 'done' | 'cancelled'
  readonly perRun: number
  readonly includeUnsubscribed: boolean
  readonly createdAt: string
  readonly lastRunAt: string | null
  readonly counts: {
    readonly pending: number
    readonly sending: number
    readonly sent: number
    readonly failed: number
  }
  readonly failed: readonly { readonly email: string; readonly reason: string }[]
  /** Addresses a run claimed and never reported on; they may have been mailed, and are not resent. */
  readonly stuck: readonly string[]
}

export interface QueueBroadcastResponse {
  readonly queue: BroadcastQueueDto
  readonly skipped: {
    readonly noAddress: number
    readonly unsubscribed: number
    readonly excluded: number
  }
  readonly rejected: readonly { readonly email: string; readonly reason: string }[]
}

/** One finished game the admin cleanup would shrink: counts and sizes, never any state. */
export interface CleanupCandidateDto {
  readonly id: string
  readonly name: string
  readonly revisions: number
  readonly removableRevisions: number
  readonly removableBytes: number
}

export interface CleanupPreviewDto {
  readonly games: readonly CleanupCandidateDto[]
  readonly totalRevisions: number
  readonly totalBytes: number
}

export interface CleanupResultDto {
  readonly games: readonly {
    readonly id: string
    readonly name: string
    readonly removedRevisions: number
    readonly removedBytes: number
  }[]
  readonly totalRevisions: number
  readonly totalBytes: number
  /** Finished games a "clean up all" left for the next press; 0 for a single game. */
  readonly remaining: number
}

export interface BroadcastRunDto {
  readonly ran: boolean
  readonly sent: number
  readonly failed: number
  readonly released: number
  /** Claimed, and the provider gave no answer: they may have been delivered, and stay stuck. */
  readonly indeterminate: number
  readonly stopReason: string | null
  readonly finished: boolean
}

/** One entry of `POST /api/games` `houseRules`: a built-in, a catalog rule or the creator's own wording. */
export type HouseRuleInput =
  | { readonly automation: 'tileChoice' }
  | { readonly catalogId: string }
  | { readonly title: string; readonly description: string }

/** An enabled rule of the admin catalog, as the create dialog offers it. */
export interface HouseRuleCatalogDto {
  readonly id: string
  readonly title: string
  readonly description: string
  /** Set on a rule the game enforces (issue #477); its text cannot be edited. */
  readonly automation?: HouseRule['automation']
}

/** A catalog rule as the admin sees it, disabled ones included. */
export interface AdminHouseRuleDto extends HouseRuleCatalogDto {
  readonly enabled: boolean
  readonly position: number
  readonly useCount: number
  readonly createdAt: string
}

export interface AdminHouseRuleUpdate {
  readonly title?: string
  readonly description?: string
  readonly enabled?: boolean
  readonly position?: number
}

/** One distinct rule text used by games, newest first: the raw material for grouping similar rules later. */
export interface HouseRuleUsageDto {
  readonly normalizedKey: string
  readonly title: string
  readonly description: string
  readonly catalogId: string | null
  readonly clusterId: string | null
  readonly count: number
  readonly firstUsedAt: string
  readonly lastUsedAt: string
}

export interface GameSummary {
  readonly id: string
  readonly name: string
  readonly gameType: string
  readonly createdAt: string | null
  readonly numOfPlayers: number
  readonly active: boolean
  readonly winner: string | null
  readonly players: readonly { readonly username: string; readonly color: string | null }[]
  readonly nameOfUsersTurn: string
  readonly youAreIn: boolean
  /** A private game (issue #348): only invited players can join. */
  readonly private?: boolean
  /** False for a private game the viewer is not invited to, and a live table that refused them. Absent means they may. */
  readonly mayJoin?: boolean
  readonly availableColors: readonly string[]
  readonly placements: readonly { readonly username: string; readonly rank: number }[]
  /** House rules (issue #402): plain text fixed at creation. Empty is a standard game. */
  readonly houseRules: readonly HouseRule[]
  /** Expected play pace (issue #448): public metadata, `null` when unspecified. */
  readonly pace?: GamePace | null
  /** Set only for a game that counts nowhere in the highscore. */
  readonly unrated?: boolean
  /** Set only for a game against the computer (issue #195). */
  readonly vsComputer?: boolean
  /** Set only when that computer does not play at the normal level. */
  readonly computerLevel?: ComputerLevel
  /** The reputation a live game asks of who joins it. */
  readonly minReputation?: number
  /** When a finished game ended; `null` for an active game or one that ended before times were kept. */
  readonly finishedAt?: string | null
  /** The five below are set only for a live game (issue #473). */
  readonly live?: boolean
  readonly started?: boolean
  readonly readyDeadline?: string | null
  readonly kickDeadline?: string | null
  readonly timeControl?: TimeControl | null
}

export interface PublicGameSummary {
  readonly id: string
  readonly name: string
  readonly gameType: string
  readonly createdAt: string | null
  readonly numOfPlayers: number
  readonly active: boolean
  readonly winner: string | null
  readonly players: readonly { readonly username: string; readonly color: string | null }[]
  readonly nameOfUsersTurn: string
  readonly youAreIn: boolean
  /** A private game (issue #348): only invited players can join. */
  readonly private?: boolean
  /** False for a private game the viewer is not invited to, and a live table that refused them. Absent means they may. */
  readonly mayJoin?: boolean
  readonly availableColors: readonly string[]
  readonly placements: readonly { readonly username: string; readonly rank: number }[]
  /** House rules (issue #402): plain text fixed at creation. Empty is a standard game. */
  readonly houseRules: readonly HouseRule[]
  /** Expected play pace (issue #448): public metadata, `null` when unspecified. */
  readonly pace?: GamePace | null
  /** Set only for a game that counts nowhere in the highscore. */
  readonly unrated?: boolean
  /** Set only for a game against the computer (issue #195). */
  readonly vsComputer?: boolean
  /** Set only when that computer does not play at the normal level. */
  readonly computerLevel?: ComputerLevel
  /** The reputation a live game asks of who joins it. */
  readonly minReputation?: number
  /** When a finished game ended; `null` for an active game or one that ended before times were kept. */
  readonly finishedAt?: string | null
  /** The five below are set only for a live game (issue #473). */
  readonly live?: boolean
  readonly started?: boolean
  readonly readyDeadline?: string | null
  readonly kickDeadline?: string | null
  readonly timeControl?: TimeControl | null
}

export type PresencePlace = 'live' | 'site'

/** What the front page shows about the site right now (issue #473). The counts are `null` when unknown. */
export interface SiteStatusDto {
  readonly serverNow: string
  readonly online: number | null
  readonly inLiveLobby: number | null
  readonly turnBasedGames: number
  /** Live games still on, newest first. */
  readonly liveGames: readonly PublicGameSummary[]
}

export interface LogEntryDto {
  readonly id: string
  readonly username: string
  readonly logType: string | null
  readonly message: string
  /** Present when the server has persisted a timestamp for this log entry. */
  readonly createdAt?: string | null
  readonly hasUndo: boolean
  readonly canUndo?: boolean
  /** Set on a line an assisted action wrote; the undo vote can target it (#260). */
  readonly assistedActionId?: string
}

export interface ChatMessageDto {
  readonly id: string
  readonly username: string
  readonly message: string
  readonly createdAt: string
}

/** What a timeline row is (issue #215). */
export type ChatKind = 'chat' | 'order' | 'system'

/**
 * A row of the chat and orders timeline. Plain `ChatMessageDto` is what the lobby
 * answers; the timeline adds the kind and the turn tag.
 */
export interface TimelineMessageDto extends ChatMessageDto {
  readonly kind: ChatKind
  /** The turn an order or system row belongs to; `null` for plain chat. */
  readonly turnNumber: number | null
  readonly phase: TurnPhase | null
}

/** `GET /chat`: rows oldest first, and whether older ones exist. */
export interface ChatPageDto {
  readonly messages: readonly TimelineMessageDto[]
  readonly hasMore: boolean
}

export interface PendingUndoDto {
  readonly id: string
  readonly username: string
  readonly message: string
  readonly votesRequired: number
  readonly votesCast: number
}

export interface RevealedTechsDto {
  readonly civilization: string
  readonly color: string | null
  readonly techs: readonly { readonly name: string; readonly level: number }[]
}

export interface GameRevisionSummary {
  readonly gameId: string
  readonly revision: number
  readonly createdAt: string
  readonly actor: { readonly playerId: string; readonly username: string }
  readonly publicDescription: string
  readonly logIds: readonly string[]
}

export interface GameRevisionView extends GameRevisionSummary {
  readonly view: PlayerView
  readonly availableTechs: readonly TechItem[]
  readonly revealedTechs: readonly RevealedTechsDto[]
  readonly socialPolicies: readonly SocialPolicyItem[]
  readonly revealed: readonly RevealedEntry[]
  readonly publicLog: readonly LogEntryDto[]
  readonly privateLog: readonly LogEntryDto[]
}

/** What an action given to `run` returns when the player backed out of its question: nothing is reloaded and nothing is reported. */
export const ACTION_CANCELLED = Symbol('action cancelled')

/** The connection failed: no answer, or only part of one. A `TypeError`, as `fetch` throws, so that only this one is told apart. */
export class NetworkError extends TypeError {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

/** An error from the server, with the engine's error code intact. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

const TOKEN_KEY = 'civ.token'

export function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function storeToken(token: string | null): void {
  try {
    if (token === null) localStorage.removeItem(TOKEN_KEY)
    else localStorage.setItem(TOKEN_KEY, token)
  } catch {
    // A private window or blocked storage: the sign-in then lasts the session
  }
}

/** The token a password change replaced: a request already on its way with it is answered 401 through no fault of the player. */
let replacedToken: string | null = null

/** Distinguishes "the body was not JSON" from a body that parsed to `undefined`. */
const NOT_JSON: unique symbol = Symbol('not-json')

function parseBody(text: string): unknown {
  if (text === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return NOT_JSON
  }
}

/**
 * A failed Worker is answered by Cloudflare's edge, not by our code: `error code: 1102` as plain text, or a whole HTML
 * error page (issue #479), never the server's `{ error, message }`. Report that in words instead of letting
 * `JSON.parse` throw a `SyntaxError` or printing markup in the banner.
 */
function failureMessage(
  method: string,
  path: string,
  response: Response,
  text: string,
): string {
  const body = text.trim().replace(/\s+/g, ' ')
  // Markup says nothing to a player; a short plain-text body names the fault
  const detail = body.startsWith('<') ? '' : body.slice(0, 200)

  if (isUnavailableStatus(response.status)) {
    const code = detail === '' ? `${response.status}` : `${response.status}, ${detail}`
    // A write is never retried, and a gateway error does not say whether it was applied
    const advice =
      method === 'GET' ? 'Try again in a moment.' : 'Check whether your action went through before trying again.'
    return `The server is temporarily unavailable (${code}). ${advice}`
  }

  const status =
    response.statusText === '' ? `${response.status}` : `${response.status} ${response.statusText}`
  return detail === ''
    ? `${method} ${path} failed with ${status}`
    : `${method} ${path} failed with ${status}: ${detail}`
}

/** A gateway status, or one of Cloudflare's own 52x: the request did not get a proper answer from the server. */
function isUnavailableStatus(status: number): boolean {
  return (status >= 502 && status <= 504) || (status >= 520 && status <= 527)
}

/**
 * Gateway statuses a later attempt can plausibly fix. `503` is also what
 * Cloudflare answers when a Worker exceeds its resource limit (`error code:
 * 1102`), which is transient by nature.
 */
const RETRYABLE_STATUSES = new Set([502, 503, 504])

/** Back-off before each retry of a safe request, so two retries at most. */
const RETRY_DELAYS_MS: readonly number[] = [250, 1000]

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Every write is reported to the global spinner (issue #225); reads are not,
 * because most of them are background polls. A view that wants a read to count
 * reports it itself with `useActivity`.
 */
async function request<T>(
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<T> {
  if (method === 'GET') return send<T>(method, path, body)
  const done = beginActivity()
  try {
    return await send<T>(method, path, body)
  } finally {
    done()
  }
}

/** An abort and the like stay as they are. */
function asNetworkError(caught: unknown): never {
  throw caught instanceof TypeError ? new NetworkError(caught.message) : caught
}

async function send<T>(
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  attempt = 0,
): Promise<T> {
  const token = storedToken()
  // A game on this device is answered by the worker that holds it (issue #506), in the server's own words
  const response = isLocalPath(path) ? await localSend(method, path, body) : await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token !== null ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }).catch(asNetworkError)
  noteServerDate(response.headers?.get('date'))

  if (response.status === 204) return undefined as T

  const text = await response.text().catch(asNetworkError)
  const payload = parseBody(text)

  if (!response.ok) {
    // Refused before it was applied, so it is safe to send again with the token that replaced it
    const current = storedToken()
    if (response.status === 401 && token !== null && token === replacedToken && current !== null && current !== token) {
      return send<T>(method, path, body, attempt)
    }
    // Apart from that only a GET is retried. That is safe because every GET the client makes
    // is idempotent — the one side effect, the revisions route's baseline
    // `ensureGameRevision`, is itself guarded and idempotent — while the game's
    // own actions are not: a retried `draw` could apply twice.
    const retryable =
      method === 'GET' && RETRYABLE_STATUSES.has(response.status) && attempt < RETRY_DELAYS_MS.length
    if (retryable) {
      await delay(RETRY_DELAYS_MS[attempt] ?? 0)
      return send<T>(method, path, body, attempt + 1)
    }
    const error =
      payload === NOT_JSON || payload === undefined
        ? undefined
        : (payload as { error?: string; message?: string })
    throw new ApiError(
      response.status,
      error?.error ?? 'UNKNOWN',
      error?.message ?? failureMessage(method, path, response, text),
    )
  }

  // A 2xx that is not JSON is not a payload: fail loudly rather than hand a
  // symbol to the caller as if it were the response body.
  if (payload === NOT_JSON) {
    throw new ApiError(
      response.status,
      'INVALID_RESPONSE',
      failureMessage(method, path, response, text),
    )
  }

  return payload as T
}

/** An answer of the games on this device, for the calls that are not about one game. */
async function readLocal<T>(response: Response): Promise<T> {
  const payload = JSON.parse(await response.text()) as unknown
  if (!response.ok) {
    const { error, message } = payload as { readonly error?: string; readonly message?: string }
    throw new ApiError(response.status, error ?? 'UNKNOWN', message ?? 'The game on this device could not be reached')
  }
  return payload as T
}

const get = <T>(path: string): Promise<T> => request<T>('GET', path)
const post = <T>(path: string, body?: unknown): Promise<T> => request<T>('POST', path, body ?? {})
const patch = <T>(path: string, body: unknown): Promise<T> => request<T>('PATCH', path, body)
const put = <T>(path: string, body: unknown): Promise<T> => request<T>('PUT', path, body)
const del = <T>(path: string): Promise<T> => request<T>('DELETE', path)

export interface AuthResponse {
  readonly token: string
  readonly player: PlayerDto
}

export interface ReputationEventDto {
  readonly id: string
  readonly gameId: string
  readonly gameName: string
  readonly kind: ReputationKind
  readonly at: string
}

/** An email from the admin to all players, shown as a post. */
export interface NewsPostDto {
  readonly id: string
  readonly title: string
  readonly markdown: string
  readonly publishedAt: string
}

/** The house rule catalog as it was last read, for a game started on this device after the connection was lost. */
let seenCatalog: HouseRuleCatalogDto[] | undefined

export const api = {
  register: (username: string, password: string, email: string, securityAnswer: string) =>
    post<AuthResponse>('/api/auth/register', { username, password, email, securityAnswer }),
  login: (username: string, password: string) =>
    post<AuthResponse>('/api/auth/login', { username, password }),
  /** Issue #37. Java `AuthResource.newPassword`; answers 200 either way. */
  forgotPassword: (email: string, newPassword: string) =>
    put<{ readonly ok: boolean }>('/api/auth/newpassword', {
      email,
      newpassword: newPassword,
    }),
  me: () => get<PlayerDto>('/api/auth/me'),
  updateProfile: (changes: ProfileUpdate) => patch<PlayerDto>('/api/auth/me', changes),
  uploadAvatar: (dataUrl: string) => put<PlayerDto>('/api/auth/me/avatar', { dataUrl }),
  deleteAvatar: () => del<PlayerDto>('/api/auth/me/avatar'),
  updateUsername: (username: string, currentPassword: string) =>
    put<PlayerDto>('/api/auth/me/username', { username, currentPassword }),
  updateEmail: (email: string, currentPassword: string) =>
    put<PlayerDto>('/api/auth/me/email', { email, currentPassword }),
  /** Changing the password ends every session, this one too: the answer carries the token that replaces it. */
  updatePassword: async (currentPassword: string, newPassword: string) => {
    const before = storedToken()
    const answer = await put<{ readonly ok: true; readonly token?: string }>('/api/auth/me/password', {
      currentPassword,
      newPassword,
    })
    if (answer.token !== undefined) {
      replacedToken = before
      storeToken(answer.token)
    }
    return answer
  },

  adminUsers: () => get<AdminUserDto[]>('/api/admin/users'),
  updateAdminUser: (userId: string, changes: AdminUserUpdate) =>
    patch<AdminUserDto>(`/api/admin/users/${userId}`, changes),
  deleteAdminUser: (userId: string) => del<void>(`/api/admin/users/${userId}`),
  adminHouseRules: () => get<AdminHouseRuleDto[]>('/api/admin/house-rules'),
  createAdminHouseRule: (rule: {
    readonly title: string
    readonly description: string
    readonly enabled?: boolean
    readonly position?: number
  }) => post<AdminHouseRuleDto>('/api/admin/house-rules', rule),
  updateAdminHouseRule: (id: string, changes: AdminHouseRuleUpdate) =>
    patch<AdminHouseRuleDto>(`/api/admin/house-rules/${encodeURIComponent(id)}`, changes),
  /** Sets the whole catalog order in one request: `ids` lists every catalog rule, first to last. */
  reorderAdminHouseRules: (ids: readonly string[]) => put<AdminHouseRuleDto[]>('/api/admin/house-rules/order', { ids }),
  houseRuleUsage: () => get<HouseRuleUsageDto[]>('/api/admin/house-rules/usage'),
  mailSettings: () => get<MailSettingsDto>('/api/admin/mail-settings'),
  saveMailSettings: (changes: MailSettingsUpdate) =>
    put<MailSettingsDto>('/api/admin/mail-settings', changes),
  /**
   * Issue #92. Sends one personalised mail per eligible account. `exclude`
   * skips addresses already mailed.
   */
  broadcastEmail: (
    subject: string,
    markdown: string,
    includeUnsubscribed: boolean,
    options: { readonly exclude?: readonly string[]; readonly publish?: boolean } = {},
  ) =>
    post<BroadcastResultDto>('/api/admin/email/broadcast', {
      subject,
      markdown,
      includeUnsubscribed,
      ...(options.exclude === undefined ? {} : { exclude: options.exclude }),
      ...(options.publish === undefined ? {} : { publish: options.publish }),
    }),
  /** Queues the message for the daily job instead of sending it now. */
  queueBroadcast: (
    subject: string,
    markdown: string,
    includeUnsubscribed: boolean,
    options: { readonly perRun: number; readonly exclude: readonly string[] },
  ) =>
    post<QueueBroadcastResponse>('/api/admin/email/broadcast/queue', {
      subject,
      markdown,
      includeUnsubscribed,
      perRun: options.perRun,
      exclude: options.exclude,
    }),
  /** The active queue, or the latest one; `null` before any was made. */
  broadcastQueue: () =>
    get<{ readonly queue: BroadcastQueueDto | null }>('/api/admin/email/broadcast/queue'),
  /** Sends the next batch now, the same function as the daily job. */
  runBroadcastQueue: () =>
    post<{ readonly run: BroadcastRunDto; readonly queue: BroadcastQueueDto | null }>(
      '/api/admin/email/broadcast/queue/run',
    ),
  /** Sets stuck rows back to pending. They may already have been delivered. */
  releaseStuckBroadcastQueue: () =>
    post<{ readonly released: number; readonly queue: BroadcastQueueDto }>(
      '/api/admin/email/broadcast/queue/release-stuck',
    ),
  cancelBroadcastQueue: () =>
    post<{ readonly queue: BroadcastQueueDto }>('/api/admin/email/broadcast/queue/cancel'),
  /** The dry run: finished games with revisions the cleanup would remove. */
  cleanupPreview: () => get<CleanupPreviewDto>('/api/admin/games/cleanup'),
  /** Cleans one finished game, or the largest ones when `gameId` is left out. */
  cleanFinishedGames: (gameId?: string) =>
    post<CleanupResultDto>('/api/admin/games/cleanup', gameId === undefined ? {} : { gameId }),
  /** Public: the server route needs no bearer token. */
  highscore: () => get<HighscoreResult>('/api/highscore'),
  searchPlayers: (query: string) =>
    get<{ readonly username: string }[]>(`/api/players/search?q=${encodeURIComponent(query)}`),
  publicGames: () => get<PublicGameSummary[]>('/api/public/games'),
  lobbyChat: () => get<ChatMessageDto[]>('/api/chat'),
  news: () => get<NewsPostDto[]>('/api/news'),
  sendLobbyChat: (message: string) => post<ChatMessageDto>('/api/chat', { message }),

  games: () => get<GameSummary[]>('/api/games'),
  createGame: (
    name: string,
    numOfPlayers: number,
    color?: string,
    invitedUsernames?: readonly string[],
    houseRules?: readonly HouseRuleInput[],
    pace?: GamePace | null,
    live?: boolean,
    timeControl?: TimeControl,
    unrated?: boolean,
    minReputation?: number,
  ) =>
    post<GameSummary>('/api/games', {
      // Left out for a live game, which the server names itself
      ...(name === '' ? {} : { name }),
      numOfPlayers,
      ...(color === undefined ? {} : { color }),
      ...(invitedUsernames === undefined ? {} : { invitedUsernames }),
      ...(houseRules === undefined || houseRules.length === 0 ? {} : { houseRules }),
      ...(pace === undefined || pace === null ? {} : { pace }),
      ...(live === true ? { live } : {}),
      ...(timeControl === undefined ? {} : { timeControl }),
      ...(unrated === true ? { unrated } : {}),
      ...(minReputation === undefined ? {} : { minReputation }),
    }),
  /** A game on this device as it is saved, in the form of the server's own data file. */
  exportLocalGame: async (gameId: string): Promise<string> => {
    const response = await localSend('GET', `/api/games/${gameId}/export`)
    if (!response.ok) await readLocal(response)
    return response.text()
  },
  /** The games saved in this browser. Nothing of them is on the server. */
  localGames: async (): Promise<GameSummary[]> => readLocal<GameSummary[]>(await localSend('GET', '/api/games')),
  /** One person against the computer (issue #195), on this device. Without a name the game is named after the player. */
  createLocalGame: async (name: string, color: string, houseRules?: readonly HouseRuleInput[], level: ComputerLevel = 'normal') => {
    const done = beginActivity()
    try {
      // The worker has only the rules the site started with: what the admin has added or changed goes with the request
      // Without a connection, the catalog the rules were picked from
      const catalog = houseRules?.some((rule) => 'catalogId' in rule) === true
        ? await api.houseRuleCatalog().catch((caught: unknown) => {
            if (seenCatalog === undefined) throw caught
            return seenCatalog
          })
        : undefined
      return await readLocal<GameSummary>(await localSend('POST', '/api/games', {
        ...(catalog === undefined ? {} : { catalog }),
        vsComputer: true,
        // The game asks which civilizations to play before any card is dealt
        askCivilizations: true,
        ...(level === 'normal' ? {} : { computerLevel: level }),
        ...(name.trim() === '' ? {} : { name }),
        color,
        ...(houseRules === undefined || houseRules.length === 0 ? {} : { houseRules }),
      }))
    } finally {
      done()
    }
  },
  /** Not through `post`: the player did not ask for it, so it does not bring up the "Working…" overlay. */
  moveComputer: (gameId: string, failures: number) =>
    send<PlayerView>('POST', `/api/games/${gameId}/computer`, failures === 0 ? {} : { failures }),
  /** Public. A name with nothing known about it is "New". */
  reputation: (usernames: readonly string[]) =>
    get<Readonly<Record<string, Reputation>>>(
      `/api/reputation?${usernames.map((name) => `player=${encodeURIComponent(name)}`).join('&')}`),
  adminReputation: (username: string) =>
    get<ReputationEventDto[]>(`/api/admin/reputation?player=${encodeURIComponent(username)}`),
  adminRemoveReputation: (eventId: string) => del<void>(`/api/admin/reputation/${encodeURIComponent(eventId)}`),
  status: () => get<SiteStatusDto>('/api/public/status'),
  /** Not through `post`: a heartbeat must not show the global spinner. */
  presence: (place: PresencePlace) => send<void>('POST', '/api/presence', { place }),
  readyUp: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/ready`),
  // Asked by a timer, not by the player, so neither brings up the "Working…" overlay
  expireReady: (gameId: string) => send<PlayerView>('POST', `/api/games/${gameId}/ready/expire`, {}),
  refusePlayer: (gameId: string, username: string) => post<PlayerView>(`/api/games/${gameId}/refuse`, { username }),
  startKick: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/kick`),
  completeKick: (gameId: string) => send<PlayerView>('POST', `/api/games/${gameId}/kick/complete`, {}),
  leaveGame: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/leave`),
  proposeEnd: (gameId: string, winner?: string) =>
    post<PlayerView>(`/api/games/${gameId}/end-vote`, winner === undefined ? {} : { winner }),
  answerEnd: (gameId: string, agree: boolean, winner: string | null) =>
    post<PlayerView>(`/api/games/${gameId}/end-vote/answer`, { agree, winner }),
  houseRuleCatalog: async () => (seenCatalog = await get<HouseRuleCatalogDto[]>('/api/house-rules/catalog')),
  /**
   * `background` marks an auto-refresh poll: the server must not count it as the
   * player opening the game, or an open tab would re-arm their game mail.
   */
  game: (gameId: string, background = false) =>
    get<PlayerView>(`/api/games/${gameId}${background ? '?background=1' : ''}`),
  revisions: (gameId: string) => get<GameRevisionSummary[]>(`/api/games/${gameId}/revisions`),
  /** The viewer's own words for what they did after revision `after`: only theirs, see the server route. */
  confirmation: (gameId: string, after: number) =>
    get<{ lines: string[] }>(`/api/games/${gameId}/confirmation?after=${after}`),
  gameRev: (gameId: string) => get<{ readonly rev: number }>(`/api/games/${gameId}/rev`),
  revision: (gameId: string, revision: number) =>
    get<GameRevisionView>(`/api/games/${gameId}/revisions/${revision}`),
  join: (gameId: string, color?: string) =>
    post<PlayerView>(`/api/games/${gameId}/join`, color === undefined ? {} : { color }),
  withdraw: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/withdraw`),
  /** Which civilizations to play against the computer. A side left out is dealt two to choose one of, as usual. */
  chooseCivilizations: (gameId: string, choice: { readonly own?: string; readonly computer?: string }) =>
    post<PlayerView>(`/api/games/${gameId}/civilizations`, choice),
  endGame: (gameId: string, winner?: string) =>
    post<PlayerView>(`/api/games/${gameId}/end`, winner === undefined ? {} : { winner }),
  deleteGame: (gameId: string) => post<void>(`/api/games/${gameId}/delete`),

  publicLog: (gameId: string, page: number, size: number) =>
    get<LogPage>(`/api/games/${gameId}/log/public?page=${page}&size=${size}`),
  privateLog: (gameId: string, page: number, size: number) =>
    get<LogPage>(`/api/games/${gameId}/log/private?page=${page}&size=${size}`),
  revealed: (gameId: string, page: number, size: number) =>
    get<RevealedPage>(`/api/games/${gameId}/revealed?page=${page}&size=${size}`),

  // `confirmedOutOfTurn` is sent only after the player answered yes to the
  // out-of-turn warning (issue #215); wonders go through this route as well.
  // `confirmedOverLimit` likewise follows a yes to the culture hand limit warning.
  draw: (
    gameId: string,
    sheetName: SheetName,
    confirmedOutOfTurn?: boolean,
    confirmedOverLimit?: boolean,
    token?: DrawToken,
  ) => {
    const confirmed = {
      ...(confirmedOutOfTurn === true ? { confirmedOutOfTurn: true } : {}),
      ...(confirmedOverLimit === true ? { confirmedOverLimit: true } : {}),
      ...(token ?? {}),
    }
    return post<PlayerView>(
      `/api/games/${gameId}/draw/${sheetName}`,
      Object.keys(confirmed).length === 0 ? undefined : confirmed,
    )
  },
  /** The winner of a battle takes one effect of the loot it gave (`you.lootClaims`). */
  takeLoot: (gameId: string, claimId: string, effect: LootEffect) =>
    post<PlayerView>(`/api/games/${gameId}/loot/${claimId}/take`, { effect }),
  undoLoot: (gameId: string, claimId: string) => post<PlayerView>(`/api/games/${gameId}/loot/${claimId}/undo`),
  dismissLoot: (gameId: string, claimId: string) => post<PlayerView>(`/api/games/${gameId}/loot/${claimId}/dismiss`),
  discardGreatPerson: (gameId: string, type: string) =>
    post<PlayerView>(`/api/games/${gameId}/greatperson/discard`, { type }),

  drawBattlehand: (gameId: string, numberOfUnits: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/draw`, { numberOfUnits }),
  revealBattlehand: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/battle/reveal`),
  endBattle: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/battle/end`),
  drawBarbarians: (gameId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/barbarians`, { rev }),
  discardBarbarians: (gameId: string) =>
    post<PlayerView>(`/api/games/${gameId}/battle/barbarians/discard`),
  undoDiscardBarbarians: (gameId: string) =>
    post<PlayerView>(`/api/games/${gameId}/battle/barbarians/discard/undo`),

  // Battle arena (issue #63)
  initiateBattle: (gameId: string, opponentId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/initiate`, { opponentId, rev }),
  placeUnitInArena: (
    gameId: string,
    unitId: string,
    side: 'attacker' | 'defender',
    position: number,
    attack: number,
    health: number,
    rev: number,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/place`, {
      unitId,
      side,
      position,
      attack,
      health,
      rev,
    }),
  setArenaUnitStat: (
    gameId: string,
    arenaUnitId: string,
    key: 'attack' | 'health',
    value: number,
    rev: number,
  ) =>
    patch<PlayerView>(`/api/games/${gameId}/battle/arena/${arenaUnitId}`, { key, value, rev }),
  killArenaUnit: (gameId: string, arenaUnitId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/${arenaUnitId}/kill`, { rev }),
  rotateArenaUnit: (gameId: string, arenaUnitId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/${arenaUnitId}/rotate`, { rev }),
  moveArenaUnit: (gameId: string, arenaUnitId: string, position: number, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/${arenaUnitId}/move`, { position, rev }),
  returnArenaUnitToHand: (gameId: string, arenaUnitId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/${arenaUnitId}/return`, { rev }),
  endBattleTurn: (gameId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/turn/end`, { rev }),
  sunTzuPass: (gameId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/sun-tzu`, { rev }),
  zhukovWound: (gameId: string, arenaUnitId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/zhukov`, { arenaUnitId, rev }),
  techWound: (gameId: string, tech: string, targets: readonly { arenaUnitId: string; wounds: number }[], rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/tech-wound`, { tech, targets, rev }),
  healUnits: (gameId: string, tech: string, targets: readonly { arenaUnitId: string; wounds: number }[], rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/heal`, { tech, targets, rev }),
  endBattleArena: (gameId: string, rev: number) => post<PlayerView>(`/api/games/${gameId}/battle/arena/end`, { rev }),
  /** The Chinese save one of their killed units after the battle: `arenaUnitId` from `you.chineseSave`. */
  chineseSave: (gameId: string, arenaUnitId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/chinese-save`, { rev, arenaUnitId }),
  undoEndBattle: (gameId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/battle/arena/end/undo`, { rev }),

  availableTechs: (gameId: string) => get<TechItem[]>(`/api/games/${gameId}/techs/available`),
  revealedTechs: (gameId: string) => get<RevealedTechsDto[]>(`/api/games/${gameId}/techs/revealed`),
  chooseTech: (gameId: string, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/techs/choose`, { name }),
  removeTech: (gameId: string, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/techs/remove`, { name }),
  revealTech: (gameId: string, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/techs/reveal`, { name }),
  setTechSlot: (gameId: string, name: string, slot: 1 | 2 | 3 | 4 | 5) =>
    post<PlayerView>(`/api/games/${gameId}/techs/slot`, { name, slot }),
  placeGreatPersonInPyramid: (gameId: string, itemId: string, slot: 1 | 2 | 3 | 4 | 5) =>
    post<PlayerView>(`/api/games/${gameId}/greatperson/place`, { itemId, slot }),
  setPyramidPlacementSlot: (gameId: string, name: string, slot: 1 | 2 | 3 | 4 | 5) =>
    post<PlayerView>(`/api/games/${gameId}/greatperson/slot`, { name, slot }),

  socialPolicies: (gameId: string) =>
    get<SocialPolicyItem[]>(`/api/games/${gameId}/socialpolicies`),
  chooseSocialPolicy: (gameId: string, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/socialpolicy/choose`, { name }),
  removeSocialPolicy: (gameId: string, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/socialpolicy/remove`, { name }),
  revealSocialPolicy: (gameId: string, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/socialpolicies/reveal`, { name }),

  revealItem: (gameId: string, sheetName: SheetName, itemNumber: number) =>
    post<PlayerView>(`/api/games/${gameId}/items/reveal`, { sheetName, itemNumber }),
  discardItem: (gameId: string, sheetName: SheetName, itemNumber: number, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/items/discard`, { sheetName, itemNumber, name }),
  itemBackToDeck: (gameId: string, sheetName: SheetName, name: string) =>
    post<PlayerView>(`/api/games/${gameId}/items/backtodeck`, { sheetName, name }),
  tradeItem: (
    gameId: string,
    sheetName: SheetName,
    itemNumber: number,
    name: string,
    targetPlayerId: string,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/items/trade`, {
      sheetName,
      itemNumber,
      name,
      targetPlayerId,
    }),

  // Done marks (issue #215). The turn defaults to the current one on the server. Writing an order from the web is gone
  // (#279); the server route stays for orders already in saved games and for other clients.
  markDone: (gameId: string, phase: TurnPhase, turnNumber?: number, noResearch = false) =>
    post<PlayerView>(`/api/games/${gameId}/turns/done`, {
      phase,
      ...(noResearch ? { noResearch: true } : {}),
      ...(turnNumber === undefined ? {} : { turnNumber }),
    }),
  unmarkDone: (gameId: string, phase: TurnPhase, turnNumber?: number, rev?: number) =>
    post<PlayerView>(`/api/games/${gameId}/turns/undone`, {
      phase,
      ...(turnNumber === undefined ? {} : { turnNumber }),
      ...(rev === undefined ? {} : { rev }),
    }),
  saveNote: (gameId: string, note: string) => post<PlayerView>(`/api/games/${gameId}/note`, { note }),
  // Shared bookkeeping: any member may set any player's stat (issue #43).
  setPlayerStat: (
    gameId: string,
    targetPlayerId: string,
    stat: PlayerStatKey,
    // Movement (issue #102) takes its expression as a string ("3+1") and Combat
    // hand size is free text; Aircraft unlocked is true/false; every other stat is a number.
    value: number | string | boolean,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/players/${targetPlayerId}/stat`, { stat, value }),
  // The coin counters are shared bookkeeping too; the engine caps each source.
  setPlayerCoin: (
    gameId: string,
    targetPlayerId: string,
    source: CoinSourceKey,
    value: number,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/players/${targetPlayerId}/coin`, { source, value }),
  /**
   * One assisted action (#260). `requestId` is chosen by the caller and kept until
   * the request settles, so a retry cannot do the action twice; `rev` is the
   * revision the caller saw, so a stale tab gets the usual 409.
   * `confirmedRepeat` is sent only after the player answered yes to "use it
   * again?" for a card already used this turn; the server refuses a second use
   * without it, as `draw` does without `confirmedOutOfTurn`.
   */
  performAction: (
    gameId: string,
    action: AssistedActionKind,
    requestId: string,
    rev: number,
    confirmedRepeat?: boolean,
  ) =>
    post<PlayerView>(
      `/api/games/${gameId}/actions`,
      confirmedRepeat === true
        ? { action, requestId, rev, confirmedRepeat: true }
        : { action, requestId, rev },
    ),
  /**
   * An assisted action that carries its payload in `args` (a card played, and the
   * Start of Turn actions): the same route and request id rules as `performAction`.
   * The server checks the shape of `args` for each action and the engine checks the
   * rest against the fresh state.
   */
  actionWithArgs: (
    gameId: string,
    action: AssistedActionKind,
    requestId: string,
    rev: number,
    args: Record<string, unknown>,
    confirmedRepeat = false,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action,
      requestId,
      rev,
      args,
      ...(confirmedRepeat ? { confirmedRepeat } : {}),
    }),
  /**
   * One setup step before turn 1 (#374), or its solo undo. `requestId` is accepted and checked by the server but not stored: a repeat is
   * harmless because every step is idempotent. `rev` is the revision the caller saw. The great person is `performAction('setupGreatPerson')`
   * and the social policy is `chooseSocialPolicy`.
   */
  setup: (gameId: string, body: SetupRequestBody, requestId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/setup`, { ...body, requestId, rev }),
  /** The Finish setup button (#374): setup is over for the viewer, and the Setup tab goes. Refused while a step is missing. */
  setupFinish: (gameId: string, requestId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/setup`, { step: 'finish', requestId, rev }),
  /** End turn on the Setup tab (#374): passes the turn on without finishing setup; no phase is marked. Idempotent. */
  setupPass: (gameId: string, requestId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/setup`, { step: 'pass', requestId, rev }),
  /**
   * The card choice after a culture advance: the same route as `performAction`,
   * with the reward and the card to keep. The request id is kept like any other.
   */
  chooseReward: (gameId: string, rewardId: string, itemId: string, requestId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action: 'chooseReward',
      requestId,
      rev,
      rewardId,
      itemId,
    }),
  /**
   * The assisted Build (#264): the same route and request id rules as the other
   * actions. The payload is what the engine's `build` action takes; the server
   * checks everything again against the fresh state. A building or a figure
   * sends its `target` square; a unit is a private card and sends none (the
   * server refuses a target on one).
   */
  build: (gameId: string, requestId: string, rev: number, payload: BuildPayload, confirmedRepeat?: boolean) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action: 'build',
      requestId,
      rev,
      ...(confirmedRepeat === true ? { confirmedRepeat: true } : {}),
      cityPieceId: payload.cityPieceId,
      item: payload.item,
      ...(payload.target === undefined ? {} : { target: payload.target }),
      ...(payload.rush === undefined ? {} : { rush: payload.rush }),
      ...(payload.free === undefined ? {} : { free: payload.free }),
      ...(payload.playCards === undefined || payload.playCards.length === 0 ? {} : { playCards: payload.playCards }),
      ...(payload.boosts === undefined || payload.boosts.length === 0 ? {} : { boosts: payload.boosts }),
    }),
  /** Put the Building Program marker on one of the viewer's cities (assisted city action). */
  startBuildingProgram: (gameId: string, requestId: string, rev: number, cityPieceId: string, confirmedRepeat?: boolean) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action: 'startBuildingProgram',
      requestId,
      rev,
      cityPieceId,
      ...(confirmedRepeat === true ? { confirmedRepeat: true } : {}),
    }),
  /**
   * Devote one of the viewer's cities to the arts (assisted city action). `scoutPieceIds` are the
   * scouts whose squares are sent to the city; `culture` is a number typed by hand instead of the
   * estimate; `darwin` has Charles Darwin turn the city's culture into trade. All are left out when not given.
   */
  devoteToTheArts: (
    gameId: string,
    requestId: string,
    rev: number,
    cityPieceId: string,
    extra: {
      readonly scoutPieceIds?: readonly string[]
      readonly culture?: number
      readonly darwin?: boolean
      readonly confirmedRepeat?: boolean
    } = {},
  ) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action: 'devoteToTheArts',
      requestId,
      rev,
      cityPieceId,
      ...(extra.confirmedRepeat === true ? { confirmedRepeat: true } : {}),
      ...(extra.scoutPieceIds === undefined || extra.scoutPieceIds.length === 0 ? {} : { scoutPieceIds: extra.scoutPieceIds }),
      ...(extra.culture === undefined ? {} : { culture: extra.culture }),
      ...(extra.darwin === true ? { darwin: true } : {}),
    }),
  /** Harvest one resource token with one of the viewer's cities; `scoutPieceId` when it is under a scout. */
  harvest: (
    gameId: string,
    requestId: string,
    rev: number,
    cityPieceId: string,
    resource: ResourceKind,
    scoutPieceId?: string,
    confirmedRepeat?: boolean,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action: 'harvest',
      requestId,
      rev,
      cityPieceId,
      resource,
      ...(scoutPieceId === undefined ? {} : { scoutPieceId }),
      ...(confirmedRepeat === true ? { confirmedRepeat: true } : {}),
    }),
  /**
   * Flip the viewer's basic buildings to their upgraded form. `family` is the
   * basic asset id of one family; without it every family that can be flipped is.
   */
  upgradeBuildings: (gameId: string, requestId: string, rev: number, family?: string) =>
    post<PlayerView>(`/api/games/${gameId}/actions`, {
      action: 'upgradeBuildings',
      requestId,
      rev,
      ...(family === undefined ? {} : { family }),
    }),
  setPlayerGovernment: (
    gameId: string,
    targetPlayerId: string,
    government: Government,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/players/${targetPlayerId}/government`, {
      government,
    }),

  initiateUndo: (gameId: string, logId: string) =>
    post<PlayerView>(`/api/games/${gameId}/undo/${logId}`),
  voteUndo: (gameId: string, logId: string, vote: boolean) =>
    post<PlayerView>(`/api/games/${gameId}/undo/${logId}/vote`, { vote }),
  /** Cancels an action, or undoes the latest cancellation, with one of the player's cards; takes effect at once. */
  cancellation: (gameId: string, command: CancellationCommand, rev: number, requestId: string) =>
    post<PlayerView>(`/api/games/${gameId}/cancellations`, { ...command, rev, requestId }),
  /**
   * The owner of a cancelled action answers whether what was played after it is undone too (`undo`), or kept. Playing on
   * without answering counts as keep, so only the Undo button needs this to take effect.
   */
  cancellationAnswer: (gameId: string, undo: boolean, rev: number, requestId: string) =>
    post<PlayerView>(`/api/games/${gameId}/cancellations/answer`, { undo, rev, requestId }),
  pendingUndos: (gameId: string) => get<PendingUndoDto[]>(`/api/games/${gameId}/undo/pending`),
  /** "No, I will not cancel" for a Great Person kill (issue #470); the last no carries it out. */
  passKillCancel: (gameId: string, recordId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/kills/${encodeURIComponent(recordId)}/pass`, { rev }),

  /** Without a connection the pieces come from the engine on this device: the list is the same. */
  boardAssets: () =>
    get<BoardAsset[]>('/api/board/assets').catch(async (caught: unknown) => {
      if (caught instanceof ApiError && caught.status < 500) throw caught
      const local = await localSend('GET', '/api/board/assets')
      // Nobody signed in has no worker to ask, and keeps the server's own answer
      if (!local.ok) throw caught
      return readLocal<BoardAsset[]>(local)
    }),
  placePiece: (gameId: string, assetId: string, x: number, y: number) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces`, { assetId, x, y }),
  movePiece: (gameId: string, pieceId: string, x: number, y: number, snap?: boolean) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/move`, {
      x,
      y,
      ...(snap === undefined ? {} : { snap }),
    }),
  /**
   * Moves a figure by the Movement rules (issue #302) to a map square. `route` is the squares entered, in order, which
   * the server validates and charges at its own length (issue #362).
   */
  travelFigure: (
    gameId: string,
    pieceId: string,
    column: number,
    row: number,
    disband = false,
    collectToken = false,
    fightVillage = false,
    route?: readonly { readonly column: number; readonly row: number }[],
    sacrifice = false,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/travel`, {
      column,
      row,
      ...(disband ? { disband } : {}),
      ...(collectToken ? { collectToken } : {}),
      ...(fightVillage ? { fightVillage } : {}),
      ...(sacrifice ? { sacrifice } : {}),
      ...(route === undefined ? {} : { route }),
    }),
  /**
   * Figures standing on one square travel together along one route, all or nothing (the slowest sets the pace). The
   * flags are those of a single travel: the group disbands, draws the hut or village it ends on, or fights for the village.
   */
  travelGroup: (
    gameId: string,
    pieceIds: readonly string[],
    column: number,
    row: number,
    route: readonly { readonly column: number; readonly row: number }[],
    options: { readonly disband?: boolean; readonly collectToken?: boolean; readonly fightVillage?: boolean } = {},
  ) =>
    post<PlayerView>(`/api/games/${gameId}/board/travel-group`, {
      pieceIds,
      column,
      row,
      route,
      ...(options.disband ? { disband: true } : {}),
      ...(options.collectToken ? { collectToken: true } : {}),
      ...(options.fightVillage ? { fightVillage: true } : {}),
    }),
  chooseTile: (gameId: string, offerId: number, choice: number) =>
    post<PlayerView>(`/api/games/${gameId}/board/tile-choice`, { offerId, choice }),
  /** The same figures explore the fog next to their square together: one tile, 1 movement of one of them (the army first). */
  exploreGroup: (gameId: string, pieceIds: readonly string[], column: number, row: number) =>
    post<PlayerView>(`/api/games/${gameId}/board/explore-group`, { pieceIds, column, row }),
  /** A figure the viewer's Build placed this City Management goes on another legal square of the city: no Undo, no payment, no movement. */
  repositionBuiltFigure: (gameId: string, pieceId: string, column: number, row: number) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/reposition`, { column, row }),
  /** A figure spends 1 movement to explore the fog next to it: the next map tile is laid there (issue #302). */
  exploreSquare: (gameId: string, pieceId: string, column: number, row: number) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/explore`, { column, row }),
  setWonderOwner: (gameId: string, pieceId: string, ownerId: string | null, disable = false) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/owner`, disable ? { ownerId, disable } : { ownerId }),
  /** The production typed in for a city; `null` goes back to the estimate. */
  setCityProduction: (gameId: string, pieceId: string, production: number | null) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/production`, { production }),
  rotatePiece: (gameId: string, pieceId: string, rotation?: number) =>
    post<PlayerView>(
      `/api/games/${gameId}/board/pieces/${pieceId}/rotate`,
      rotation === undefined ? {} : { rotation },
    ),
  pieceToFront: (gameId: string, pieceId: string) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/front`),
  pieceToBack: (gameId: string, pieceId: string) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/back`),
  removePiece: (gameId: string, pieceId: string) =>
    post<PlayerView>(`/api/games/${gameId}/board/pieces/${pieceId}/remove`),
  /** `confirm` agrees that an Undo which writes to the game log (a draw, a token) is made anyway (#406). */
  undoBoard: (gameId: string, confirm = false) =>
    post<PlayerView>(`/api/games/${gameId}/board/undo`, confirm ? { confirm: true } : undefined),
  redoBoard: (gameId: string) => post<PlayerView>(`/api/games/${gameId}/board/redo`),

  /** The timeline: the current turn, or the turn before `before` (a message id). */
  chatPage: (gameId: string, before?: string) =>
    get<ChatPageDto>(
      `/api/games/${gameId}/chat${before === undefined ? '' : `?before=${encodeURIComponent(before)}`}`,
    ),
  sendChat: (gameId: string, message: string) =>
    post<ChatMessageDto>(`/api/games/${gameId}/chat`, { message }),
  /** To the players in `recipientIds`, or to everybody else with `open: true`. */
  sendTradeOffer: (
    gameId: string,
    target: { readonly recipientIds: readonly string[] } | { readonly open: true },
    terms: string,
    requestId: string,
    rev: number,
  ) => post<PlayerView>(`/api/games/${gameId}/trade-offers`, { ...target, terms, requestId, rev }),
  /** `choose` is the sender picking one of the players who accepted an offer that went to several. */
  transitionTradeOffer: (
    gameId: string,
    offerId: string,
    action: 'accept' | 'decline' | 'withdraw' | 'choose',
    requestId: string,
    rev: number,
    chosenId?: string,
  ) =>
    post<PlayerView>(`/api/games/${gameId}/trade-offers/${offerId}/${action}`, {
      requestId,
      rev,
      ...(chosenId === undefined ? {} : { chosenId }),
    }),
  counterTradeOffer: (gameId: string, offerId: string, terms: string, requestId: string, rev: number) =>
    post<PlayerView>(`/api/games/${gameId}/trade-offers/${offerId}/counter`, { terms, requestId, rev }),
}
