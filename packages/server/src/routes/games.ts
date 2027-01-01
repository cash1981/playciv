/**
 * Port of the game-list part of `resource/GameResource.java`: create, list,
 * join, withdraw, end, chat.
 */

import { COMPUTER_LEVELS, isComputerLevel } from '@civ/engine'
import type {
  ComputerLevel,
  GamePace,
  GameState,
  HouseRule,
  TimeControl,
} from '@civ/engine'
import {
  chooseCivilizations,
  TILE_CHOICE_RULE,
  REPUTATION_MINIMUMS,
  availablePlayerColors,
  canInitiateUndo,
  counterTradeOffer,
  COMPUTER_PLAYER_ID,
  computerNameAgainst,
  createGame,
  createTradeOffer,
  endGame,
  expireReadyCheck,
  GAME_PACES,
  gameHasStarted,
  isGamePace,
  isTimeControl,
  joinGame,
  mayJoinGame,
  remainingTechsForPlayer,
  renameSeats,
  revealedFeed,
  revealedTechsForAllPlayers,
  toPlayerView,
  transitionTradeOffer,
  turnStatus,
  withdrawFromGame,
} from '@civ/engine'

import type { App } from '../app.js'
import { newId } from '../auth.js'
import type { AppContext } from '../context.js'
import {
  announceChange,
  announceChat,
  applyToGame,
  asRecord,
  authenticateOptionallyWith,
  authenticateWith,
  createGameRevision,
  currentPlayer,
  gameEndedResponse,
  hydrateGameUsernames,
  isLockedForViewer,
  liveView,
  optionalNumber,
  optionalString,
  optionalStringList,
  readGame,
  settleBlockades,
  requireString,
  stampLog,
} from '../context.js'
import { sendEngineError, sendError } from '../errors.js'
import { GAME_GONE_REV } from '../live-changes.js'
import {
  HOUSE_RULE_DESCRIPTION_MAX,
  HOUSE_RULE_TITLE_MAX,
  checkedRuleText,
  normalizedRuleKey,
  withAutomation,
  offeredRules,
} from '../store/house-rules.js'
import { recordReputation, reputationRefusal } from '../reputation.js'
import { resultFromGame } from '../store/rating.js'
import type { ChatMessage, GameRevision, GameRevisionMetadata } from '../store/types.js'

/** A page never has fewer newest rows than this, so a quiet turn still shows context. */
const CHAT_MIN_PAGE = 30

export interface ChatPage {
  readonly messages: readonly ChatMessage[]
  /** There are older rows than the ones returned. */
  readonly hasMore: boolean
}

/**
 * One page of the timeline, `rows` being every row of the game oldest first.
 *
 * A turn starts at the first row tagged with its number. Without `before` the
 * page is the whole current turn, widened to the newest {@link CHAT_MIN_PAGE}
 * rows when the turn is younger than that. With `before` (the id of the oldest
 * row the client holds) it is the turn before that row, so every "load more"
 * completes a turn. Returns `undefined` when `before` names no row.
 */
export function timelinePage(
  rows: readonly ChatMessage[],
  currentTurn: number,
  before: string | undefined,
): ChatPage | undefined {
  let start: number
  let end = rows.length
  if (before === undefined) {
    const firstOfCurrent = rows.findIndex((row) => row.turnNumber === currentTurn)
    const turnStart = firstOfCurrent === -1 ? rows.length : firstOfCurrent
    start = Math.min(turnStart, Math.max(0, rows.length - CHAT_MIN_PAGE))
  } else {
    end = rows.findIndex((row) => row.id === before)
    if (end === -1) return undefined
    const turnStarts = new Set<number>()
    const firstIndexOf = new Map<number, number>()
    rows.forEach((row, index) => {
      if (row.turnNumber !== null && !firstIndexOf.has(row.turnNumber)) {
        firstIndexOf.set(row.turnNumber, index)
        turnStarts.add(index)
      }
    })
    start = Math.max(0, ...[...turnStarts].filter((index) => index < end))
  }
  return { messages: rows.slice(start, end), hasMore: start > 0 }
}

/**
 * What the revision of an ended game says when a winner was named: only the
 * winner, from the engine's own log line without its `System: ` prefix. The
 * "Ended this game" line stays in the log. `undefined` (the joined lines, as
 * before) when no winner was named or the line is not found.
 */
export function winnerDescription(before: GameState, after: GameState, winner: string | undefined): string | undefined {
  if (winner === undefined) return undefined
  const prefix = 'System: '
  return after.log
    .slice(before.log.length)
    .map((entry) => entry.publicLog)
    .find((line) => line.startsWith(`${prefix}${winner} won the game`))
    ?.slice(prefix.length)
}

/** The summary the game list shows. Java: `PbfDTO`. */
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
  readonly private: boolean
  /** False for a private game the viewer is not invited to: it is listed, but they cannot join it. */
  readonly mayJoin: boolean
  readonly availableColors: readonly string[]
  /** Final standings of an ended game with a winner, best first; empty otherwise. */
  readonly placements: readonly { readonly username: string; readonly rank: number }[]
  /** House rules (issue #402): public text the creator attached, listed even for a private game. */
  readonly houseRules: readonly HouseRule[]
  /** Expected play pace (issue #448): public metadata, `null` when unspecified. */
  readonly pace: GamePace | null
  /** Set only for a game that counts nowhere in the highscore. */
  readonly unrated?: boolean
  /** Set only for a game against the computer (issue #195). */
  readonly vsComputer?: boolean
  /** Set only when that computer does not play at the normal level. */
  readonly computerLevel?: ComputerLevel
  /** The reputation a live game asks of who joins it; absent when anybody may. */
  readonly minReputation?: number
  /** When a finished game ended (see `finishedAtOf`); `null` while it is active or when no time was kept. */
  readonly finishedAt: string | null
  /** The five below are set only for a live game (issue #473). */
  readonly live?: boolean
  readonly started?: boolean
  readonly readyDeadline?: string | null
  readonly kickDeadline?: string | null
  readonly timeControl?: TimeControl | null
}

/** The public lobby summary. It deliberately has no viewer-specific fields. */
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
  readonly private: boolean
  /** False for a private game the viewer is not invited to: it is listed, but they cannot join it. */
  readonly mayJoin: boolean
  readonly availableColors: readonly string[]
  /** Final standings of an ended game with a winner, best first; empty otherwise. */
  readonly placements: readonly { readonly username: string; readonly rank: number }[]
  /** House rules (issue #402): public text the creator attached, listed even for a private game. */
  readonly houseRules: readonly HouseRule[]
  /** Expected play pace (issue #448): public metadata, `null` when unspecified. */
  readonly pace: GamePace | null
  /** Set only for a game that counts nowhere in the highscore. */
  readonly unrated?: boolean
  /** Set only for a game against the computer (issue #195). */
  readonly vsComputer?: boolean
  /** Set only when that computer does not play at the normal level. */
  readonly computerLevel?: ComputerLevel
  /** The reputation a live game asks of who joins it; absent when anybody may. */
  readonly minReputation?: number
  /** When a finished game ended (see `finishedAtOf`); `null` while it is active or when no time was kept. */
  readonly finishedAt: string | null
  /** The five below are set only for a live game (issue #473). */
  readonly live?: boolean
  readonly started?: boolean
  readonly readyDeadline?: string | null
  readonly kickDeadline?: string | null
  readonly timeControl?: TimeControl | null
}

/** `base`, or `base 2`, `base 3` …: the first that no game has. */
export function unusedName(base: string, taken: ReadonlySet<string>): string {
  let name = base
  for (let number = 2; taken.has(name.toLowerCase()); number += 1) name = `${base} ${number}`
  return name
}

/** Ranks come from the same evidence the rating system uses, so the list and the ratings agree. */
function placementsOf(game: GameState): GameSummary['placements'] {
  return resultFromGame(game)?.participants ?? []
}

/**
 * When a finished game ended: the time of the engine's "System: ... Ended this game" line, the first one if there are
 * several. Later lines, such as an admin correcting a score, are stamped when they are saved and do not move it. A game
 * without that line (it cannot be told apart from older data) falls back to its newest stamped line. `null` for an
 * active game, and for a game that ended before log lines were stamped.
 */
export function finishedAtOf(game: GameState): string | null {
  if (game.active) return null
  const ending = game.log.find((entry) => entry.publicLog.startsWith('System: ') && entry.publicLog.endsWith(' Ended this game'))
  if (ending !== undefined) return ending.createdAt
  let newest: string | null = null
  for (const entry of game.log) {
    if (entry.createdAt !== null && (newest === null || entry.createdAt > newest)) newest = entry.createdAt
  }
  return newest
}

/** What a list needs to know about a live game; nothing for a turn-based one. */
function liveSummaryOf(game: GameState): Pick<GameSummary, 'live' | 'started' | 'readyDeadline' | 'kickDeadline' | 'timeControl'> {
  return game.live === true
    ? {
        live: true,
        started: gameHasStarted(game),
        readyDeadline: game.readyCheck?.deadline ?? null,
        kickDeadline: game.kick?.deadline ?? null,
        timeControl: game.clock === undefined
          ? null
          : { bankSeconds: game.clock.bankSeconds, incrementSeconds: game.clock.incrementSeconds },
      }
    : {}
}

function toSummary(game: GameState, viewerId: string): GameSummary {
  return {
    id: game.id,
    name: game.name,
    gameType: game.gameType,
    createdAt: game.createdAt,
    numOfPlayers: game.numOfPlayers,
    active: game.active,
    winner: game.winner,
    players: game.players.map((player) => ({
      username: player.username,
      color: player.color,
    })),
    nameOfUsersTurn: game.players.find((player) => player.yourTurn)?.username ?? '',
    youAreIn: game.players.some((player) => player.playerId === viewerId),
    private: game.invitedPlayerIds !== undefined,
    mayJoin: mayJoinGame(game, viewerId),
    availableColors: availablePlayerColors(game),
    placements: placementsOf(game),
    houseRules: game.houseRules,
    pace: game.pace ?? null,
    ...(game.unrated === true ? { unrated: true } : {}),
    ...(game.vsComputer === true ? { vsComputer: true } : {}),
    ...(game.computerLevel === undefined ? {} : { computerLevel: game.computerLevel }),
    ...(game.minReputation === undefined ? {} : { minReputation: game.minReputation }),
    finishedAt: finishedAtOf(game),
    ...liveSummaryOf(game),
  }
}

export function toPublicSummary(game: GameState, viewerId?: string): PublicGameSummary {
  return {
    id: game.id,
    name: game.name,
    gameType: game.gameType,
    createdAt: game.createdAt,
    numOfPlayers: game.numOfPlayers,
    active: game.active,
    winner: game.winner,
    players: game.players.map((player) => ({
      username: player.username,
      color: player.color,
    })),
    nameOfUsersTurn: game.players.find((player) => player.yourTurn)?.username ?? '',
    youAreIn: viewerId !== undefined && game.players.some((player) => player.playerId === viewerId),
    private: game.invitedPlayerIds !== undefined,
    mayJoin: mayJoinGame(game, viewerId),
    availableColors: availablePlayerColors(game),
    placements: placementsOf(game),
    houseRules: game.houseRules,
    pace: game.pace ?? null,
    ...(game.unrated === true ? { unrated: true } : {}),
    ...(game.vsComputer === true ? { vsComputer: true } : {}),
    ...(game.computerLevel === undefined ? {} : { computerLevel: game.computerLevel }),
    ...(game.minReputation === undefined ? {} : { minReputation: game.minReputation }),
    finishedAt: finishedAtOf(game),
    ...liveSummaryOf(game),
  }
}

/** Revealed-feed page size: the default when none is asked for, and the cap. */
const DEFAULT_REVEALED_SIZE = 20
const MAX_REVEALED_SIZE = 100
const DEFAULT_LOG_SIZE = 30
const MAX_LOG_SIZE = 100

/**
 * Without `page` the whole list (older clients and tests); with it one 1-based page of
 * `size` entries (default 30) plus the total, so the log panel never loads the whole history (#410).
 */
function logResponse<T>(entries: readonly T[], pageQuery: string | undefined, sizeQuery: string | undefined) {
  if (pageQuery === undefined) return entries
  const size = clampInt(sizeQuery, DEFAULT_LOG_SIZE, 1, MAX_LOG_SIZE)
  const page = clampInt(pageQuery, 1, 1, Number.MAX_SAFE_INTEGER)
  const start = (page - 1) * size
  return { entries: entries.slice(start, start + size), total: entries.length, page, size }
}

/** Parses a query integer, falling back to `fallback` and clamping to [min, max]. */
function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = raw === undefined ? NaN : Number.parseInt(raw, 10)
  const value = Number.isFinite(parsed) ? parsed : fallback
  return Math.min(Math.max(value, min), max)
}

function withCurrentActor(
  actor: GameRevisionMetadata['actor'],
  usernames: ReadonlyMap<string, string>,
): GameRevisionMetadata['actor'] {
  const current = usernames.get(actor.playerId)
  return current === undefined || current === actor.username
    ? actor
    : { ...actor, username: current }
}

function revisionSummary(revision: GameRevisionMetadata) {
  return {
    gameId: revision.gameId,
    revision: revision.revision,
    createdAt: revision.createdAt,
    actor: revision.actor,
    publicDescription: revision.publicDescription,
    logIds: revision.logIds,
  }
}

/**
 * A past state as the viewer may read it. Their private note is blanked, and so
 * are their button states: they were computed against a state that is gone, and
 * a ready button in a replay would be a press on the wrong game. The same goes for
 * a card choice that was waiting then, a conquest offer, the Chinese save, the city actions, the upgrade options and the setup steps: none can be answered or made from the past.
 */
function projectedRevision(revision: GameRevision, viewerId: string) {
  const state = revision.state
  const projected = toPlayerView(state, viewerId)
  const view = projected.you === null
    ? projected
    : { ...projected, you: { ...projected.you, gamenote: '', availableActions: [], buildOptions: [], cityActions: [], upgradeOptions: [], repositionableFigures: [], greatPersonSquares: [], pendingRewards: [], conquestOffers: [], barbarianOffers: [], lootClaims: [], chineseSave: null, socialPolicySlots: null, playableCards: [], startOfTurn: null, researchRefusals: {}, setup: null } }
  return {
    ...revisionSummary(revision),
    view,
    availableTechs: remainingTechsForPlayer(state, viewerId),
    revealedTechs: revealedTechsForAllPlayers(state),
    socialPolicies: state.socialPolicies,
    revealed: revealedFeed(state),
    publicLog: newestFirst(
      state.log.filter((entry) => entry.publicLog !== '').map((entry) => ({
        id: entry.id,
        username: entry.username,
        logType: entry.logType,
        message: entry.publicLog,
        createdAt: entry.createdAt,
        hasUndo: entry.undo !== null,
      })),
    ),
    privateLog: newestFirst(
      state.log.filter((entry) => entry.playerId === viewerId && entry.privateLog !== '').map((entry) => ({
        id: entry.id,
        username: entry.username,
        logType: entry.logType,
        message: entry.privateLog,
        createdAt: entry.createdAt,
        hasUndo: entry.undo !== null,
        canUndo: false,
      })),
    ),
  }
}

function newestFirst<T extends { readonly createdAt: string | null }>(entries: readonly T[]): T[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort(
      (a, b) =>
        (b.entry.createdAt ?? '').localeCompare(a.entry.createdAt ?? '') || b.index - a.index,
    )
    .map(({ entry }) => entry)
}

/** A spectator has no account, so revision history needs a placeholder actor. */
const SPECTATOR = { id: '', username: 'Spectator' }

const PLAYER_SEARCH_LIMIT = 8

/**
 * The optional `pace` of a create request (issue #448): `null` when omitted, null, or empty; a valid tier otherwise.
 */
function readPace(body: Record<string, unknown>): GamePace | null | { readonly error: string } {
  const raw = body['pace']
  if (raw === undefined || raw === null || raw === '') return null
  if (isGamePace(raw)) return raw
  return { error: `pace must be ${GAME_PACES.join(', ')}` }
}

/**
 * The `houseRules` of a create request (issue #402): each entry is `{ catalogId }` (copied from the admin catalog as it
 * is now), `{ automation }` (a built-in rule) or `{ title, description }` (the creator's own). Malformed input never creates
 * a game with fewer rules than were asked for. Catalog text is snapshotted, so later catalog edits never reach the game.
 */
async function readHouseRules(
  body: Record<string, unknown>,
  context: AppContext,
): Promise<readonly HouseRule[] | string> {
  if ('tileChoice' in body || 'firstTileChoice' in body) return 'Select tile choice in House rules.'
  const raw = body['houseRules']
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return 'houseRules must be a list'
  const catalog = new Map((await context.repo.listHouseRuleCatalog()).map((entry) => [entry.id, withAutomation(entry)]))
  const rules: HouseRule[] = []
  const catalogIds = new Set<string>()
  // Catalog and own rules share one set: an own rule that repeats a picked catalog rule's text is a duplicate too.
  const seenKeys = new Set<string>()
  for (const entry of raw) {
    const record = asRecord(entry)
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return 'Each house rule must be an object'
    if ('automation' in record) {
      if (Object.keys(record).length !== 1 || record['automation'] !== TILE_CHOICE_RULE.automation) {
        return 'Invalid automated house rule'
      }
      if (body['live'] !== true) return 'Tile choice is a Live house rule.'
      const { title, description } = TILE_CHOICE_RULE
      const key = normalizedRuleKey(title, description)
      if (seenKeys.has(key)) return `The house rule ${title} is listed twice`
      seenKeys.add(key)
      rules.push({ id: newId(), catalogId: null, ...TILE_CHOICE_RULE })
      continue
    }
    if ('catalogId' in record) {
      if ('title' in record || 'description' in record) {
        return 'A house rule is either a catalogId or a title and description, not both'
      }
      const catalogId = record['catalogId']
      const found = typeof catalogId === 'string' ? catalog.get(catalogId) : undefined
      if (found === undefined) return 'Unknown or disabled house rule catalogId'
      if (catalogIds.has(found.id)) return `The house rule ${found.title} is listed twice`
      const catalogKey = normalizedRuleKey(found.title, found.description)
      if (seenKeys.has(catalogKey)) return `The house rule ${found.title} is listed twice`
      catalogIds.add(found.id)
      seenKeys.add(catalogKey)
      rules.push({
        id: newId(),
        title: found.title,
        description: found.description,
        catalogId: found.id,
        ...(found.automation === undefined ? {} : { automation: found.automation }),
      })
      continue
    }
    const title = checkedRuleText(record['title'], HOUSE_RULE_TITLE_MAX)
    if (title === undefined) return `A house rule title must be 1-${HOUSE_RULE_TITLE_MAX} characters`
    const description = checkedRuleText(record['description'], HOUSE_RULE_DESCRIPTION_MAX)
    if (description === undefined) {
      return `A house rule description must be 1-${HOUSE_RULE_DESCRIPTION_MAX} characters`
    }
    const key = normalizedRuleKey(title, description)
    if (seenKeys.has(key)) return `The house rule ${title} is listed twice`
    seenKeys.add(key)
    rules.push({ id: newId(), title, description, catalogId: null })
  }
  return rules
}

export function registerGameRoutes(app: App, context: AppContext): void {
  const auth = authenticateWith(context)
  // Read-only routes accept an absent or non-member viewer (issue #81): the
  // response already comes from `toPlayerView`-shaped projections that treat
  // an unrecognised viewer id as a non-player, so watching a game needs no
  // account.
  const optionalAuth = authenticateOptionallyWith(context)

  app.get('/api/games', auth, async (c) => {
    const [games, usernames] = await Promise.all([
      context.repo.allGames(),
      context.repo.playerUsernames(),
    ])
    const me = currentPlayer(c).id
    return c.json(
      [...games]
        .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
        .map((game) => toSummary(renameSeats(game, usernames), me)),
    )
  })

  /**
   * Autocomplete for the invite field of a private game (issue #348). Signed-in only, at least one character,
   * usernames only (never an email or id), at most `PLAYER_SEARCH_LIMIT` hits, and never the caller or a disabled
   * account. Names that start with the query come before names that merely contain it.
   */
  app.get('/api/players/search', auth, async (c) => {
    const query = (c.req.query('q') ?? '').trim().toLowerCase()
    if (query === '') return c.json([])
    const me = currentPlayer(c).id
    const matches = (await context.repo.allPlayers())
      .filter((player) => player.id !== me && player.disabled !== true)
      .map((player) => ({ username: player.username, at: player.username.toLowerCase().indexOf(query) }))
      .filter((entry) => entry.at >= 0)
      .sort((a, b) => Number(a.at !== 0) - Number(b.at !== 0) || a.username.localeCompare(b.username))
      .slice(0, PLAYER_SEARCH_LIMIT)
      .map((entry) => ({ username: entry.username }))
    return c.json(matches)
  })

  /** The rules a creator can pick from (issue #402), in the admin's order; disabled ones are not offered. */
  app.get('/api/house-rules/catalog', auth, async (c) => {
    const catalog = await context.repo.listHouseRuleCatalog()
    return c.json(
      offeredRules(catalog).map(({ id, title, description, automation }) => ({
        id,
        title,
        description,
        ...(automation === undefined ? {} : { automation }),
      })),
    )
  })

  /** Java: `GameResource.createGame` with `CreateNewGameDTO`. */
  app.post('/api/games', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const name = requireString(body, 'name')
    const vsComputer = body['vsComputer'] ?? false
    if (typeof vsComputer !== 'boolean') return sendError(c, 400, 'BAD_REQUEST', 'vsComputer must be true or false')
    const computerLevel = body['computerLevel'] ?? undefined
    if (computerLevel !== undefined && (!vsComputer || !isComputerLevel(computerLevel))) {
      return sendError(c, 400, 'BAD_REQUEST', `computerLevel is for a game against the computer, one of ${COMPUTER_LEVELS.join(', ')}`)
    }
    const numOfPlayers = optionalNumber(body, 'numOfPlayers') ?? (vsComputer ? 2 : 4)
    const color = optionalString(body, 'color')
    const invitedNames = optionalStringList(body, 'invitedUsernames')

    // Fail closed: a malformed list must not quietly make a requested private game public.
    if (invitedNames === null) {
      return sendError(c, 400, 'BAD_REQUEST', 'invitedUsernames must be a list of usernames')
    }
    if (numOfPlayers < 2 || numOfPlayers > 5) {
      return sendError(c, 400, 'BAD_REQUEST', 'numOfPlayers must be between 2 and 5')
    }

    const houseRules = await readHouseRules(body, context)
    if (typeof houseRules === 'string') return sendError(c, 400, 'BAD_REQUEST', houseRules)

    const pace = readPace(body)
    if (pace !== null && typeof pace !== 'string') return sendError(c, 400, 'BAD_REQUEST', pace.error)

    const unrated = body['unrated'] ?? false
    if (typeof unrated !== 'boolean') return sendError(c, 400, 'BAD_REQUEST', 'unrated must be true or false')

    const live = body['live'] ?? false
    if (typeof live !== 'boolean') return sendError(c, 400, 'BAD_REQUEST', 'live must be true or false')
    // One person against the computer (issue #195): there is nobody to invite or to hold to a clock
    if (vsComputer && (numOfPlayers !== 2 || live || invitedNames !== undefined)) {
      return sendError(c, 400, 'BAD_REQUEST', 'A game against the computer is for one player, turn-based and without invitations')
    }
    // A live table and a game against the computer need no name of their own (issue #473)
    if (name === undefined && !live && !vsComputer) return sendError(c, 400, 'BAD_REQUEST', 'name is required')
    const minReputation = body['minReputation'] ?? undefined
    if (minReputation !== undefined && !live) return sendError(c, 400, 'BAD_REQUEST', 'minReputation is for live games')
    if (minReputation !== undefined && !REPUTATION_MINIMUMS.some((minimum) => minimum === minReputation)) {
      return sendError(c, 400, 'BAD_REQUEST', `minReputation must be one of ${REPUTATION_MINIMUMS.join(', ')}`)
    }

    const timeControl = body['timeControl']
    if (timeControl !== undefined && !isTimeControl(timeControl)) {
      return sendError(c, 400, 'BAD_REQUEST',
        'timeControl takes bankSeconds (60 to 36000) and incrementSeconds (0 to 600), both whole numbers')
    }

    const me = currentPlayer(c)

    // A private game (issue #348): the creator names who may join, before the game exists.
    let invitedPlayerIds: readonly string[] | undefined
    if (invitedNames !== undefined) {
      // Usernames keep their whitespace (registration does), and the autocomplete returns them exactly, so an entry
      // is looked up as given; trimming is only for spotting blanks.
      const wanted = [...new Set(invitedNames.filter((entry) => entry.trim() !== ''))]
      const invitees: string[] = []
      for (const username of wanted) {
        const account = await context.repo.findPlayerByUsername(username)
        if (account === undefined || account.disabled === true) {
          return sendError(c, 400, 'BAD_REQUEST', `There is no player named ${username}`)
        }
        if (account.id !== me.id && !invitees.includes(account.id)) invitees.push(account.id)
      }
      // Exactly one invitee per other seat: nobody else can join, so fewer would leave the game unable to start.
      if (invitees.length !== numOfPlayers - 1) {
        return sendError(
          c,
          400,
          'BAD_REQUEST',
          `A ${numOfPlayers}-player private game needs ${numOfPlayers - 1} invited players`,
        )
      }
      invitedPlayerIds = [me.id, ...invitees]
    }

    const existing = await context.repo.allGames()
    // Java had a unique index on pbf.name
    const taken = new Set(existing.map((game) => game.name.toLowerCase()))
    if (name !== undefined && taken.has(name.toLowerCase())) {
      return sendError(c, 409, 'GAME_EXISTS', `A game named ${name} already exists`)
    }
    const gameName = name ?? unusedName(vsComputer ? `${me.username.trim()} against the computer` : `${me.username.trim()}'s game`, taken)

    // Java: @Min(2) @Max(5) on CreateNewGameDTO.numOfPlayers
    const created = createGame({
      name: gameName,
      numOfPlayers,
      // The seed decides the shuffle and the itemNumbers. A random id per game
      // keeps two games with the same name from getting the same deck.
      seed: `${gameName}:${newId()}`,
      // Keys the numbers in the public log for hidden techs. Random, and never sent out.
      secret: newId(),
      players: [],
      createdAt: new Date().toISOString(),
      houseRules,
      pace,
      // Beating the computer says nothing about how one plays other people
      unrated: unrated || vsComputer,
      vsComputer,
      // The page that shows the question asks for it; anything else gets its civilization cards at once
      askCivilizations: body['askCivilizations'] === true,
      ...(computerLevel === undefined ? {} : { computerLevel }),
      live,
      ...(typeof minReputation === 'number' ? { minReputation } : {}),
      ...(timeControl !== undefined ? { timeControl } : {}),
    })
    const empty = invitedPlayerIds === undefined ? created : { ...created, invitedPlayerIds }

    // Java: createNewGame finished with joinGame(..., gameCreator = true).
    // Going through joinGame rather than seating the creator directly is what
    // gives them a colour, and it calls startIfAllPlayers, without which a
    // two-seat game would never start.
    const joined = joinGame(empty, {
      playerId: me.id,
      username: me.username,
      ...(me.email !== null ? { email: me.email } : {}),
      ...(color !== undefined ? { color } : {}),
      gameCreator: true,
      at: new Date().toISOString(),
    })
    if (!joined.ok) return sendEngineError(c, joined.error)
    // The computer takes the other seat at once, which starts the game
    const seated = vsComputer
      ? joinGame(joined.value, { playerId: COMPUTER_PLAYER_ID, username: computerNameAgainst(me.username), at: new Date().toISOString() })
      : joined
    if (!seated.ok) return sendEngineError(c, seated.error)

    // `joinGame` is called directly rather than through `applyToGame`, so the
    // "joined / game started" log entries never pass through the stamping
    // there and would otherwise keep `createdAt: null` forever.
    const stamped = stampLog(seated.value, new Date().toISOString())

    const saved = await context.repo.saveGameWithRevision(
      stamped,
      createGameRevision(undefined, stamped, me, new Date().toISOString(), 'Game created'),
      null,
    )
    if (!saved) return sendError(c, 409, 'CONFLICT', 'Game id already exists')
    if (invitedPlayerIds !== undefined) {
      await context.notifications.playersInvited(stamped, me.username, me.id)
    } else if (!vsComputer) {
      // Nobody else can join a game against the computer, so nobody is told of it
      await context.notifications.gameCreated(stamped, me.username, me.id)
    }
    return c.json(toSummary(stamped, me.id), 201)
  })

  app.get('/api/games/:gameId', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    // Issue #217: loading the game view is the visit that re-arms game emails.
    const viewer = c.get('player')
    // An auto-refresh poll is not a visit: an open tab must not re-arm the mail.
    if (viewer !== undefined && c.req.query('background') !== '1') {
      await context.notifications.gameOpened(game, viewer.id)
    }
    // A save from before the per-card blockade marks has none: draw them first (seeded, so the next write stores the same pick)
    return c.json(liveView(await hydrateGameUsernames(context.repo, settleBlockades(game)), viewer?.id ?? ''))
  })

  app.get('/api/games/:gameId/rev', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const rev = await context.repo.findGameRevisionCounter(gameId)
    return rev === undefined
      ? sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
      : c.json({ rev })
  })

  app.get('/api/games/:gameId/revisions', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    if (await context.repo.findGameRevisionCounter(gameId) === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    let revisions = await context.repo.listGameRevisionSummaries(gameId)
    if (revisions.length === 0) {
      const game = await context.repo.findGame(gameId)
      if (game === undefined) {
        return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
      }
      const actor = c.get('player') ?? SPECTATOR
      const baselineReady = await context.repo.ensureGameRevision(
        createGameRevision(undefined, game, actor, new Date().toISOString(), 'History starts here'),
        game.rev,
      )
      if (!baselineReady) {
        const current = await context.repo.findGameRevisionCounter(gameId)
        return current === undefined
          ? sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
          : sendError(c, 409, 'CONFLICT', 'Game changed while history was loading; retry')
      }
      revisions = await context.repo.listGameRevisionSummaries(gameId)
    }
    const actorIds = revisions
      .map((revision) => revision.actor.playerId)
      .filter((id) => id !== '')
    const usernames = await context.repo.playerUsernames(actorIds)
    return c.json(
      revisions.map((revision) =>
        revisionSummary({
          ...revision,
          actor: withCurrentActor(revision.actor, usernames),
        }),
      ),
    )
  })

  /**
   * What the viewer's own actions after revision `after` did, in their own words, for the
   * green confirmation on the page. Only revisions the viewer made count: it is their
   * private log text where there is any, else the public line. A revision by someone
   * else, such as a trade that hands the viewer an item, is not what the viewer just
   * did, so it never becomes their confirmation. It is kept out of the history list,
   * which names things the way the public log does, even to the player themself.
   */
  app.get('/api/games/:gameId/confirmation', auth, async (c) => {
    const gameId = c.req.param('gameId')
    if (await context.repo.findGameRevisionCounter(gameId) === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    const after = Number.parseInt(c.req.query('after') ?? '', 10)
    if (!Number.isInteger(after) || after < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'after must be a whole number of 0 or more')
    }
    const viewerId = currentPlayer(c).id
    const lines = (await context.repo.listGameRevisionSummaries(gameId))
      .filter((revision) => revision.revision > after && revision.actor.playerId === viewerId)
      .map((revision) => {
        const own = revision.privateDescriptions[viewerId]
        return own !== undefined && own !== '' ? own : revision.publicDescription
      })
      .filter((line) => line !== '')
    return c.json({ lines })
  })

  app.get('/api/games/:gameId/revisions/:revision', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    const number = Number(c.req.param('revision'))
    if (!Number.isInteger(number) || number < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'revision must be a non-negative integer')
    }
    const viewerId = c.get('player')?.id ?? ''
    const actor = c.get('player') ?? SPECTATOR
    const baselineReady = await context.repo.ensureGameRevision(
      createGameRevision(undefined, game, actor, new Date().toISOString(), 'History starts here'),
      game.rev,
    )
    if (!baselineReady) {
      const current = await context.repo.findGame(gameId)
      return current === undefined
        ? sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
        : sendError(c, 409, 'CONFLICT', 'Game changed while history was loading; retry')
    }
    const revision = await context.repo.findGameRevision(gameId, number)
    if (revision === undefined) {
      return sendError(c, 404, 'REVISION_NOT_FOUND', `No revision ${number} for game ${gameId}`)
    }
    const ids = [
      ...revision.state.players.map((seat) => seat.playerId),
      ...revision.state.withdrawnPlayers.map((seat) => seat.playerId),
      ...(revision.actor.playerId !== '' ? [revision.actor.playerId] : []),
    ]
    const usernames = await context.repo.playerUsernames(ids)
    const hydratedRevision: GameRevision = {
      ...revision,
      actor: withCurrentActor(revision.actor, usernames),
      state: renameSeats(revision.state, usernames),
    }
    return c.json(projectedRevision(hydratedRevision, viewerId))
  })

  /** Java: `GameResource.joinGame`. */
  app.post('/api/games/:gameId/join', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const color = optionalString(asRecord(await c.req.json().catch(() => ({}))), 'color')
    const me = currentPlayer(c)

    // A table's minimum never changes, so it is asked about before the seat is taken. A seat whose ready check has run
    // out is as good as lost: taking it again is joining
    const table = await context.repo.findGame(gameId)
    const seated = table?.players.some((player) => player.playerId === me.id) === true
    const deadline = table?.readyCheck?.deadline
    const missedAt = seated && deadline != null && !table?.readyCheck?.readyPlayerIds.includes(me.id) &&
      Date.parse(deadline) <= Date.now() ? deadline : null
    if (table?.minReputation !== undefined && (!seated || missedAt !== null)) {
      // An unrated table records nothing, so there is nothing to count ahead of time
      const refusal = await reputationRefusal(context.repo, me.username, table.minReputation, context.now().toISOString(),
        table.unrated === true ? null : missedAt)
      if (refusal !== null) return sendError(c, 403, 'REPUTATION_TOO_LOW', refusal)
    }

    return applyToGame(
      context,
      c,
      gameId,
      (state) => {
        const at = new Date().toISOString()
        // Seats of a ready check that ran out are free again before the newcomer is seated
        const table = expireReadyCheck(state, { at })
        if (!table.ok) return table
        return joinGame(table.value, {
          playerId: me.id,
          username: me.username,
          ...(me.email !== null ? { email: me.email } : {}),
          ...(color !== undefined ? { color } : {}),
          at,
        })
      },
      undefined,
      { after: ({ after }) => context.notifications.playerJoined(after, me.id) },
    )
  })

  /** The person's answer to which civilizations to play against the computer. Either field may be left out. */
  app.post('/api/games/:gameId/civilizations', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const body = asRecord(await c.req.json().catch(() => ({})))
    // The question is answered once: something else than a name must not count as leaving it to the draw
    if (['own', 'computer'].some((field) => body[field] !== undefined && typeof body[field] !== 'string')) {
      return sendError(c, 400, 'BAD_REQUEST', 'own and computer are names of civilizations')
    }
    const own = optionalString(body, 'own')
    const computer = optionalString(body, 'computer')
    return applyToGame(context, c, gameId, (state) =>
      chooseCivilizations(state, {
        playerId: currentPlayer(c).id,
        ...(own === undefined ? {} : { own }),
        ...(computer === undefined ? {} : { computer }),
      }))
  })

  app.post('/api/games/:gameId/withdraw', auth, async (c) => {
    const gameId = c.req.param('gameId')
    return applyToGame(context, c, gameId, (state) => withdrawFromGame(state, currentPlayer(c).id))
  })

  app.post('/api/games/:gameId/end', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const winner = optionalString(asRecord(await c.req.json().catch(() => ({}))), 'winner')
    const me = currentPlayer(c)

    return applyToGame(
      context,
      c,
      gameId,
      (state) =>
        endGame(state, {
          playerId: me.id,
          // The log has always said "admin" for an admin; the rights come from the persisted role, never from a name
          username: me.role === 'admin' ? 'admin' : me.username,
          admin: me.role === 'admin',
          ...(winner !== undefined ? { winner } : {}),
        }),
      undefined,
      {
        after: ({ after }) => context.notifications.gameEnded(after),
        publicDescription: ({ before, after }) => winnerDescription(before, after, winner),
      },
    )
  })

  app.post('/api/games/:gameId/delete', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }

    const me = currentPlayer(c)
    const isCreator = game.players.some(
      (player) => player.playerId === me.id && player.gameCreator,
    )
    if (!isCreator && me.role !== 'admin') {
      return sendError(c, 403, 'NO_ACCESS', 'Only the game creator or admin can delete a game')
    }

    // Deleting would wipe a loss from the standings, so a started live game is only for an admin to delete (issue #473)
    // An admin who is playing is a player like the others here
    const outsideAdmin = me.role === 'admin' && !game.players.some((player) => player.playerId === me.id)
    if (game.live === true && gameHasStarted(game) && !outsideAdmin) {
      return sendError(c, 409, 'LIVE_REFUSED', 'A live game that has started cannot be deleted')
    }

    // A live table may start between the check above and the delete, so it is deleted only as it was checked
    const asChecked = game.live === true && !outsideAdmin ? game.rev : undefined
    const deleted = await context.repo.deleteGame(gameId, asChecked)
    if (!deleted) {
      if (asChecked !== undefined && (await context.repo.findGame(gameId)) !== undefined) {
        return sendError(c, 409, 'CONFLICT', 'The game changed before it was deleted. Reload and retry.')
      }
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    // Calling a table off does not undo a ready check somebody had already let run out
    await recordReputation(context.repo, game, { ...game, readyCheck: null }, context.now().toISOString())
    await context.notifications.gameDeleted(game)
    // Its open pages ask again, and find it gone
    if (game.live === true) await announceChange(context, gameId, GAME_GONE_REV)
    return c.body(null, 204)
  })

  /**
   * The Revealed and Discarded Items panel (issue #51). Server-backed pagination:
   * the engine builds the full chronological feed, the route returns one bounded
   * page plus the total so the browser never loads the whole history or every
   * image at once. `page` is 1-based; `size` is clamped to 1..MAX_REVEALED_SIZE.
   */
  app.get('/api/games/:gameId/revealed', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const size = clampInt(c.req.query('size'), DEFAULT_REVEALED_SIZE, 1, MAX_REVEALED_SIZE)
    const page = clampInt(c.req.query('page'), 1, 1, Number.MAX_SAFE_INTEGER)
    return readGame(context, c, gameId, (state) => {
      const all = revealedFeed(state)
      const start = (page - 1) * size
      return {
        items: all.slice(start, start + size),
        total: all.length,
        page,
        size,
      }
    })
  })

  /**
   * Sorts newest first by timestamp, then by the entry's original position in
   * `state.log` (a later position is newer — the engine appends
   * chronologically). The index tiebreak matters because a stable sort on
   * `createdAt` alone reads oldest-first for same-second or legacy-null
   * entries: `Array.prototype.sort` keeps their relative order, which is the
   * insertion order, i.e. oldest first.
   */
  /** Java: `/{pbfId}/publiclog`. */
  app.get('/api/games/:gameId/log/public', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const pageQuery = c.req.query('page')
    const sizeQuery = c.req.query('size')
    return readGame(context, c, gameId, (state, viewerId) => {
      const assistedActionsById = new Map(
        state.assistedActions.map((record) => [record.id, record] as const),
      )
      const all = newestFirst(
        state.log
          .filter((entry) => entry.publicLog !== '')
          .map((entry) => {
            const assisted =
              entry.assistedActionId === undefined
                ? undefined
                : assistedActionsById.get(entry.assistedActionId)
            return {
              id: entry.id,
              username: entry.username,
              logType: entry.logType,
              message: entry.publicLog,
              createdAt: entry.createdAt,
              hasUndo: entry.undo !== null,
              // Any player in the game may ask to take it back, which starts the vote;
              // a spectator or an anonymous viewer may not. The line stays after an undo.
              ...(entry.assistedActionId === undefined
                ? {}
                : {
                    assistedActionId: entry.assistedActionId,
                    canUndo:
                      assisted !== undefined &&
                      assisted.status === 'applied' &&
                      state.players.some((player) => player.playerId === viewerId) &&
                      entry.undo === null,
                  }),
            }
          }),
      )
      return logResponse(all, pageQuery, sizeQuery)
    })
  })

  /** Java: `/{pbfId}/privatelog` — the player's own entries only. */
  app.get('/api/games/:gameId/log/private', optionalAuth, async (c) => {
    const gameId = c.req.param('gameId')
    const pageQuery = c.req.query('page')
    const sizeQuery = c.req.query('size')
    return readGame(context, c, gameId, (state, viewerId) =>
      logResponse(newestFirst(
        state.log
          .filter((entry) => entry.playerId === viewerId && entry.privateLog !== '')
          .map((entry) => ({
            id: entry.id,
            username: entry.username,
            logType: entry.logType,
            message: entry.privateLog,
            createdAt: entry.createdAt,
            hasUndo: entry.undo !== null,
            canUndo: canInitiateUndo(state, entry),
          })),
      ), pageQuery, sizeQuery),
    )
  })

  // -------------------------------------------------------------------------
  // Chat. Java stored this in its own Mongo collection rather than on the
  // game, and it carries no game rules — so it lives here, not in the engine.
  // -------------------------------------------------------------------------

  /**
   * One page of the timeline: chat, orders and system rows together. Without
   * `before` it is the current turn, with `before` (the id of the oldest row the
   * client holds) the turn before it.
   */
  app.get('/api/games/:gameId/chat', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    const page = timelinePage(
      await context.repo.chatFor(gameId),
      turnStatus(game).currentTurn,
      c.req.query('before'),
    )
    if (page === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'before is not a message in this game')
    }
    return c.json(page)
  })

  // -------------------------------------------------------------------------
  // Trade offers (issue #265). Terms stay opaque text: accepting records an
  // agreement only and never changes inventory.
  // -------------------------------------------------------------------------

  app.post('/api/games/:gameId/trade-offers', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const recipientId = requireString(body, 'recipientId')
    const rawIds = body['recipientIds']
    const recipientIds = Array.isArray(rawIds) && rawIds.every((id): id is string => typeof id === 'string') ? rawIds : undefined
    const open = body['open'] === true
    const terms = requireString(body, 'terms')
    const requestId = requireString(body, 'requestId')
    const rev = body['rev']
    if (
      (rawIds !== undefined && recipientIds === undefined) ||
      (!open && recipientId === undefined && recipientIds === undefined) ||
      terms === undefined || requestId === undefined || typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0
    ) {
      return sendError(c, 400, 'BAD_REQUEST', 'recipientId or recipientIds (or open: true), terms, requestId and a non-negative integer rev are required')
    }
    return applyToGame(context, c, c.req.param('gameId'), (state) => createTradeOffer(state, {
      senderId: currentPlayer(c).id,
      ...(recipientId === undefined ? {} : { recipientId }),
      ...(recipientIds === undefined ? {} : { recipientIds }),
      open,
      terms,
      requestId,
      at: new Date().toISOString(),
    }), rev, { skipSaveWhenUnchanged: true, allowIdempotentRetry: true })
  })

  app.post('/api/games/:gameId/trade-offers/:offerId/counter', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const terms = requireString(body, 'terms')
    const requestId = requireString(body, 'requestId')
    const rev = body['rev']
    if (terms === undefined || requestId === undefined || typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0) {
      return sendError(c, 400, 'BAD_REQUEST', 'terms, requestId and a non-negative integer rev are required')
    }
    return applyToGame(context, c, c.req.param('gameId'), (state) => counterTradeOffer(state, {
      actorId: currentPlayer(c).id,
      offerId: c.req.param('offerId'),
      terms,
      requestId,
      at: new Date().toISOString(),
    }), rev, { skipSaveWhenUnchanged: true, allowIdempotentRetry: true })
  })

  app.post('/api/games/:gameId/trade-offers/:offerId/:action', auth, async (c) => {
    const body = asRecord(await c.req.json().catch(() => ({})))
    const requestId = requireString(body, 'requestId')
    const rev = body['rev']
    const action = c.req.param('action')
    const chosenId = requireString(body, 'chosenId')
    if (requestId === undefined || typeof rev !== 'number' || !Number.isInteger(rev) || rev < 0 || (action !== 'accept' && action !== 'decline' && action !== 'withdraw' && action !== 'choose')) {
      return sendError(c, 400, 'BAD_REQUEST', 'requestId, a valid action and a non-negative integer rev are required')
    }
    if (action === 'choose' && chosenId === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'chosenId is required to choose')
    }
    return applyToGame(context, c, c.req.param('gameId'), (state) => transitionTradeOffer(state, {
      actorId: currentPlayer(c).id,
      offerId: c.req.param('offerId'),
      action,
      ...(chosenId === undefined ? {} : { chosenId }),
      requestId,
      at: new Date().toISOString(),
    }), rev, { skipSaveWhenUnchanged: true, allowIdempotentRetry: true })
  })

  app.post('/api/games/:gameId/chat', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const message = requireString(asRecord(await c.req.json().catch(() => ({}))), 'message')
    if (message === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'message is required')
    }

    const game = await context.repo.findGame(gameId)
    if (game === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }

    const me = currentPlayer(c)
    if (isLockedForViewer(game, me)) return gameEndedResponse(c)
    if (!game.players.some((p) => p.playerId === me.id) && me.role !== 'admin') {
      return sendError(c, 403, 'NO_ACCESS', 'Spectators are read-only; only active players may post game chat.')
    }
    const entry: ChatMessage = {
      id: newId(),
      gameId,
      username: me.username,
      message,
      createdAt: new Date().toISOString(),
      kind: 'chat',
      turnNumber: null,
      phase: null,
    }
    await context.repo.appendChat(entry)
    if (game.live === true) await announceChat(context, gameId)
    await context.notifications.chatPosted(game, me.id, me.username, message)
    return c.json(entry, 201)
  })

  /** Java: `/publicchat` — posting remains authenticated. */
  app.post('/api/chat', auth, async (c) => {
    const message = requireString(asRecord(await c.req.json().catch(() => ({}))), 'message')
    if (message === undefined) {
      return sendError(c, 400, 'BAD_REQUEST', 'message is required')
    }
    const entry: ChatMessage = {
      id: newId(),
      gameId: null,
      username: currentPlayer(c).username,
      message,
      createdAt: new Date().toISOString(),
      kind: 'chat',
      turnNumber: null,
      phase: null,
    }
    await context.repo.appendChat(entry)
    return c.json(entry, 201)
  })

  /** Exposed so the client does not have to derive it from the player view. */
  app.get('/api/games/:gameId/state', auth, async (c) => {
    const gameId = c.req.param('gameId')
    const game = await context.repo.findGame(gameId)
    if (game === undefined) {
      return sendError(c, 404, 'GAME_NOT_FOUND', `No game with id ${gameId}`)
    }
    const viewerId = currentPlayer(c).id
    await context.notifications.gameOpened(game, viewerId)
    return c.json(toPlayerView(await hydrateGameUsernames(context.repo, settleBlockades(game)), viewerId))
  })
}
