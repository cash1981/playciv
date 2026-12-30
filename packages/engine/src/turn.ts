/**
 * Port of `no.asgari.civilization.server.model.PlayerTurn`.
 *
 * A turn has five phases. Each phase holds the current order and the history
 * of the versions its owner has *revealed*, so the players can see what was
 * published before. An order is published when it is posted, and every posted
 * version is kept.
 *
 * `TurnKey.java` is not ported. It was an attempt at a composite key for
 * `publicTurns`, but Java could not get Jackson to serialise the map and ended
 * up concatenating `turnNumber + username` into a string. That string is kept
 * as the key format.
 */

import type { BoardPiece } from './board.js'
import { areaAt, playerAreas, START_PLAYER_ID } from './board.js'
import type { GameState, Playerhand } from './state.js'

export const TURN_PHASES = ['SOT', 'TRADE', 'CM', 'MOVEMENT', 'RESEARCH'] as const
export type TurnPhase = (typeof TURN_PHASES)[number]

export const TURN_PHASE_LABEL: Readonly<Record<TurnPhase, string>> = {
  SOT: 'start of turn',
  TRADE: 'trade',
  CM: 'city management',
  MOVEMENT: 'movement',
  RESEARCH: 'research',
}

/** One version of a phase its owner has published, and when they did it. */
export interface TurnOrderVersion {
  readonly markdown: string
  /** ISO timestamp supplied by the caller; the engine stays pure. */
  readonly at: string
}

export interface PlayerTurn {
  /** A rollback retained these orders, but their gameplay needs reviewing. */
  readonly needsRevision?: boolean
  readonly revisionPhases?: readonly TurnPhase[]
  readonly turnNumber: number
  readonly username: string
  /** Java: `disabled` — set once the player has locked the turn. */
  readonly disabled: boolean
  readonly orders: Readonly<Record<TurnPhase, string>>
  /** Each phase is published independently by the player who owns the turn. */
  readonly revealed: Readonly<Record<TurnPhase, boolean>>
  /**
   * Chat orders (issue #215): the player has marked the phase finished. Kept
   * apart from `revealed` because a phase can take several messages, so
   * sending an order does not mean the phase is done. Public, like `revealed`.
   */
  readonly done: Readonly<Record<TurnPhase, boolean>>
  /**
   * Every version the owner has revealed for the phase, oldest first. Java kept
   * a `Set<String>` of *saved* orders here; that save-based history is replaced
   * by the reveal history, because only a reveal is public information.
   */
  readonly history: Readonly<Record<TurnPhase, readonly TurnOrderVersion[]>>
  /** Explicit once-per-turn action markers (issue #253; reusable by #247). */
  readonly usedActions: readonly string[]
  /**
   * The trade the engine added from around the player's cities when Trade
   * started this turn, so undoing Start of Turn can take exactly that back.
   * Absent until the collection happens, and on turns saved before it existed.
   */
  readonly tradeCollected?: number
  /** The culture added at Trade by a Live starting bonus, independent of a manual trade override. */
  readonly bonusCulture?: true
}

/** The once-per-turn marker `setPlayerStat` writes when the player's trade is set, from any panel. */
export const TRADE_SET_KEY = 'trade:set'

const emptyOrders = (): Record<TurnPhase, string> => ({
  SOT: '',
  TRADE: '',
  CM: '',
  MOVEMENT: '',
  RESEARCH: '',
})

const emptyHistory = (): Record<TurnPhase, readonly TurnOrderVersion[]> => ({
  SOT: [],
  TRADE: [],
  CM: [],
  MOVEMENT: [],
  RESEARCH: [],
})

const emptyRevealed = (): Record<TurnPhase, boolean> => ({
  SOT: false,
  TRADE: false,
  CM: false,
  MOVEMENT: false,
  RESEARCH: false,
})

const emptyDone = (): Record<TurnPhase, boolean> => ({
  SOT: false,
  TRADE: false,
  CM: false,
  MOVEMENT: false,
  RESEARCH: false,
})

export function createPlayerTurn(username: string, turnNumber: number): PlayerTurn {
  return {
    turnNumber,
    username,
    disabled: false,
    orders: emptyOrders(),
    revealed: emptyRevealed(),
    done: emptyDone(),
    history: emptyHistory(),
    usedActions: [],
  }
}

/** Java: `equals` on PlayerTurn used turnNumber plus username. */
export function sameTurn(a: PlayerTurn, b: PlayerTurn): boolean {
  return a.turnNumber === b.turnNumber && a.username === b.username
}

/**
 * Java's `String.compareTo` compares UTF-16 code units rather than following
 * locale rules. That puts "Karandras1" before "cash1981", because capitals have
 * lower code points. `localeCompare` gives the opposite order.
 */
export function compareJavaStrings(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

const isVersion = (entry: unknown): entry is TurnOrderVersion =>
  typeof entry === 'object' &&
  entry !== null &&
  typeof (entry as { readonly markdown?: unknown }).markdown === 'string' &&
  typeof (entry as { readonly at?: unknown }).at === 'string'

/**
 * Backfills the phase flags on games saved before turn-order reveal existed and
 * normalises `history`.
 *
 * Java's history stored every saved order (including the current one) as a bare
 * string. Those cannot be read back as reveal versions — they were never
 * published as a version and each contained the current order — so legacy
 * string entries are dropped. Entries already shaped `{ markdown, at }` are
 * kept, which makes the migration idempotent. A missing or `undefined` history
 * becomes empty lists.
 */
export function migratePlayerTurn(turn: PlayerTurn): PlayerTurn {
  const revealed = Object.fromEntries(
    TURN_PHASES.map((phase) => [phase, turn.revealed?.[phase] ?? true]),
  ) as Record<TurnPhase, boolean>
  // Older saves carry bare strings here, which the declared type does not
  // allow; read it as unknown and filter.
  const legacyHistory = (turn as { readonly history?: Partial<Record<TurnPhase, readonly unknown[]>> })
    .history
  const versionsFor = (phase: TurnPhase): readonly TurnOrderVersion[] =>
    (legacyHistory?.[phase] ?? []).filter(isVersion)
  return {
    ...turn,
    revealed,
    // Turns saved before the done markers existed: a phase counts as done when it
    // was published, the same rule that backfills `revealed` above.
    done: Object.fromEntries(
      TURN_PHASES.map((phase) => [phase, turn.done?.[phase] ?? revealed[phase]]),
    ) as Record<TurnPhase, boolean>,
    history: {
      SOT: versionsFor('SOT'),
      TRADE: versionsFor('TRADE'),
      CM: versionsFor('CM'),
      MOVEMENT: versionsFor('MOVEMENT'),
      RESEARCH: versionsFor('RESEARCH'),
    },
    usedActions: turn.usedActions ?? [],
  }
}

/** Masks the current text of unpublished phases before a turn is sent out. */
export function publicTurn(turn: PlayerTurn): PlayerTurn {
  const orders = { ...turn.orders }
  for (const phase of TURN_PHASES) {
    // Missing flags are treated as public for callers holding an old state
    // object that has not passed through migration yet.
    if (turn.revealed?.[phase] !== false) continue
    orders[phase] = ''
  }
  // A previously revealed version is public information and stays in
  // `history`, even after the phase is edited and made private again.
  return { ...turn, orders }
}

/**
 * Java: the key in `PBF.publicTurns`, built as `turnNumber + username`.
 * Note that it is ambiguous: turn 11 for "a" and turn 1 for "1a" give the same
 * key. The format is kept for compatibility with existing Mongo documents.
 */
export function publicTurnKey(turn: PlayerTurn): string {
  return `${turn.turnNumber}${turn.username}`
}

// ---------------------------------------------------------------------------
// Chat orders (issue #215): who is waiting for whom
// ---------------------------------------------------------------------------

/** Where one active player stands in the current turn. */
export interface PlayerTurnStatus {
  readonly playerId: string
  readonly username: string
  /** The first phase not marked done, or `null` once every phase is done. */
  readonly phase: TurnPhase | null
}

export interface WaitingFor {
  readonly username: string
  readonly phase: TurnPhase
}

export interface TurnStatus {
  /** Lowest turn where some active player has not marked Research done. */
  readonly currentTurn: number
  /** Every active player, in playernumber order. Withdrawn players are absent. */
  readonly players: readonly PlayerTurnStatus[]
  /** The players whose `phase` is not `null`, in the same order. */
  readonly waitingFor: readonly WaitingFor[]
}

const isDone = (turn: PlayerTurn | undefined, phase: TurnPhase): boolean =>
  turn?.done?.[phase] === true

const turnOf = (player: Playerhand, turnNumber: number): PlayerTurn | undefined =>
  player.playerTurns.find((turn) => turn.turnNumber === turnNumber)

const firstOpenPhase = (turn: PlayerTurn | undefined): TurnPhase | null =>
  TURN_PHASES.find((phase) => !isDone(turn, phase)) ?? null

/** Active players in seat (playernumber) order. */
export const bySeat = (players: readonly Playerhand[]): readonly Playerhand[] =>
  [...players].sort((a, b) => a.playernumber - b.playernumber)

/**
 * New in the port. Derived only from the public `done` flags, so it is safe to
 * expose to every viewer. `state.players` holds the active players; a withdrawn
 * player lives in `withdrawnPlayers` and never holds anybody up.
 *
 * The current turn is the lowest one that some active player has not finished
 * (Research not marked done), counting from `chatOrdersStartTurn`. It is that
 * baseline (1 in a game that never used the old baton) when nobody has anything
 * yet, and it moves on by itself once the last player marks Research done.
 */
export function turnStatus(state: GameState): TurnStatus {
  const players = bySeat(state.players)
  const highest = players.reduce(
    (best, player) =>
      player.playerTurns.reduce((inner, turn) => Math.max(inner, turn.turnNumber), best),
    0,
  )

  // Turns before the baseline count as finished for everybody, so a player who
  // never wrote an early turn cannot pin the current turn to it.
  let currentTurn = Math.max(1, state.chatOrdersStartTurn)
  while (
    currentTurn <= highest &&
    players.every((player) => isDone(turnOf(player, currentTurn), 'RESEARCH'))
  ) {
    currentTurn += 1
  }

  const statuses = players.map((player): PlayerTurnStatus => ({
    playerId: player.playerId,
    username: player.username,
    phase: firstOpenPhase(turnOf(player, currentTurn)),
  }))
  const waitingFor = statuses.flatMap((status): readonly WaitingFor[] =>
    status.phase === null ? [] : [{ username: status.username, phase: status.phase }],
  )
  return { currentTurn, players: statuses, waitingFor }
}

/**
 * The seat after `playernumber`, clockwise: the next higher number, wrapping to
 * the lowest. `seats` are the active players in seat order, so a withdrawn
 * player is never picked and is skipped by falling through to the next seat.
 */
export const seatAfter = (seats: readonly Playerhand[], playernumber: number): Playerhand | undefined =>
  seats.find((player) => player.playernumber > playernumber) ?? seats[0]

/**
 * Who the start player is, derived so manual moves, undo and redo cannot leave it
 * stale: the owner of the player area that holds the centre of the
 * `markers/startplayer` piece (see `startMarkerOf` when there are several). With
 * no marker, or one outside every player's area, it is the last one the engine put in place (`startPlayerId`), and with
 * none of those seat 1. A start player who has withdrawn gives way to the next
 * seat. `undefined` when there are no active players.
 */
export function startPlayerOf(state: GameState): Playerhand | undefined {
  const seats = bySeat(state.players)
  const owner = startMarkerOf(state)?.owner
  if (owner !== undefined) return owner

  const lastKnown = state.startPlayerId
  if (lastKnown === null) return seats[0]
  const active = seats.find((player) => player.playerId === lastKnown)
  if (active !== undefined) return active
  const withdrawn = state.withdrawnPlayers.find((player) => player.playerId === lastKnown)
  return withdrawn === undefined ? seats[0] : seatAfter(seats, withdrawn.playernumber)
}

/**
 * The start player marker that counts, and who owns the area it is in. The
 * palette does not limit the marker, so there can be more than one, and the one
 * touched last wins: the last one in the piece list whose centre lies in a
 * player's area. Every move re-inserts a piece at the end, so that is the marker
 * somebody handled most recently, and it does not depend on which was placed
 * first. A marker outside every area is ignored while another one is inside.
 *
 * With none inside an area, `owner` is `undefined` and `piece` is the last
 * marker on the board, so a rule that moves the marker moves that one. Undefined
 * when the board has no marker. `startPlayerOf`, the rotation and the manual
 * move announcement all use this, so they cannot disagree about which marker
 * decides.
 */
export function startMarkerOf(
  state: GameState,
): { readonly piece: BoardPiece; readonly owner: Playerhand | undefined } | undefined {
  const seats = bySeat(state.players)
  const markers = state.board.pieces.filter((piece) => piece.assetId === START_PLAYER_ID)
  const areas = playerAreas(state.board, seats)
  for (const piece of [...markers].reverse()) {
    const area = areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)
    const owner = seats.find((player) => player.playerId === area?.playerId)
    if (owner !== undefined) return { piece, owner }
  }
  const last = markers.at(-1)
  return last === undefined ? undefined : { piece: last, owner: undefined }
}

/**
 * Who started turn `turnNumber`. The marker is live, so for the newest started
 * turn that is the derived start player: a manual move or an undo shows at once.
 * A turn older than the newest started one was rolled back to (a Research was
 * unmarked), and the record keeps its starter. `null` when nobody can be named.
 */
export function startPlayerName(state: GameState, turnNumber: number): string | null {
  const newest = Object.keys(state.turnStarters).reduce((best, key) => Math.max(best, Number(key)), 0)
  const recorded = state.turnStarters[turnNumber]
  if (recorded !== undefined && turnNumber < newest) return recorded
  return startPlayerOf(state)?.username ?? null
}

/** The active players in the order they act in the current turn: from its start player (or `startPlayerNumber`), clockwise. */
export function turnOrderOf(state: GameState, startPlayerNumber?: number): readonly Playerhand[] {
  const seats = bySeat(state.players)
  const starter = seats.find((player) => player.username === startPlayerName(state, turnStatus(state).currentTurn))
  const startNumber = startPlayerNumber ?? starter?.playernumber ?? 1
  // No seat at or after the start number (it is above every seat): begin at seat 1.
  const found = seats.findIndex((player) => player.playernumber >= startNumber)
  const from = found === -1 ? 0 : found
  return [...seats.slice(from), ...seats.slice(0, from)]
}

/**
 * Whether the setup stage (issue #374) is on: it exists only in the first turn (as `setupStillOpen` in `actions/player.ts`
 * opens setup), and some player passed the turn on from the Setup tab and has never marked Start of Turn done. Finishing
 * their setup afterwards does not end it: the pass was made so the next player can choose a civilization. `passed` is never
 * cleared, so the later turns and a passer who has since marked Start of Turn done must not count.
 */
const setupStageOn = (state: GameState, seats: readonly Playerhand[], currentTurn: number): boolean =>
  currentTurn <= Math.max(1, state.chatOrdersStartTurn) &&
  seats.some((player) => player.setup?.passed === true && !player.playerTurns.some((turn) => turn.done?.SOT === true))

/** Whether the setup stage still waits for the player: no civilization yet, or a required setup neither finished nor passed. */
const setupStageWaitsFor = (player: Playerhand): boolean =>
  player.civilization === null ||
  (player.setup?.required === true && player.setup.finished !== true && player.setup.passed !== true)

/**
 * Who "has the turn", and whether the setup stage picked them. There is no baton: it is the
 * first player, in seat order starting from the start player, who has not
 * marked the earliest open phase done. The earliest open phase is the first one
 * some active player has not marked done in the current turn.
 *
 * Setup stage (issue #374): while some player who passed the turn on from the Setup tab has not marked Start of Turn done,
 * the holder is the first player in the same order who has not marked Start of Turn done and still has to choose a
 * civilization or do a setup nobody has passed on yet. With no such player the rule above applies: the earliest open
 * phase's holder, who may be someone whose setup is finished. Before any pass nothing here differs from the rule above.
 *
 * The seat it starts from is the start player of the current turn (see
 * `startPlayerName`), or `startPlayerNumber` when a caller passes one.
 *
 * `undefined` when there are no active players.
 */
export function turnHolderStage(
  state: GameState,
  startPlayerNumber?: number,
): { readonly holder: Playerhand; readonly stage: 'setup' | null } | undefined {
  const seats = bySeat(state.players)
  const { currentTurn } = turnStatus(state)
  const earliest = TURN_PHASES.find((phase) =>
    seats.some((player) => !isDone(turnOf(player, currentTurn), phase)),
  )
  if (earliest === undefined) return undefined

  const ordered = turnOrderOf(state, startPlayerNumber)

  if (setupStageOn(state, seats, currentTurn)) {
    const waiting = ordered.find((player) => !isDone(turnOf(player, currentTurn), 'SOT') && setupStageWaitsFor(player))
    if (waiting !== undefined) return { holder: waiting, stage: 'setup' }
  }
  const holder = ordered.find((player) => !isDone(turnOf(player, currentTurn), earliest))
  return holder === undefined ? undefined : { holder, stage: null }
}

/** Who "has the turn": see `turnHolderStage`. */
export function turnHolder(state: GameState, startPlayerNumber?: number): Playerhand | undefined {
  return turnHolderStage(state, startPlayerNumber)?.holder
}

/**
 * Whether the game has started, that is, `startIfAllPlayers` has run. `yourTurn`
 * stays as stored data for this reason: nobody has it until the table is full,
 * then the first player gets it and nothing moves it any more (there is no baton).
 * A withdrawn hand counts too, so a game whose first player has left is still
 * started. A game that has not started takes no orders and has no active turn.
 */
export function gameHasStarted(state: GameState): boolean {
  return [...state.players, ...state.withdrawnPlayers].some((player) => player.yourTurn)
}
