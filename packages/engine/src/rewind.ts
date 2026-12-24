/**
 * Back to a saved state, for a cancellation (`cancellation.ts`) and for Communism pulling figures back
 * (`communism-pull-back.ts`). Apart from cancellation.ts so that an assisted action can use it without an import cycle.
 */
import { shuffleSheetTwice } from './assisted-culture.js'
import { revertChange } from './board.js'
import type { BoardHistoryEntry } from './board.js'
import type { CancellationHistory } from './cancellation.js'
import { deckWith } from './item-number.js'
import type { AssistedActionRecord, GameState, Playerhand } from './state.js'
import { createPlayerTurn, publicTurn, publicTurnKey, turnStatus, TURN_PHASES } from './turn.js'

export const cancellationHistory = (state: GameState): CancellationHistory => state.cancellations ?? {
  floorTurn: turnStatus(state).currentTurn, sealedThrough: 0, events: [], requests: [],
}

function preserveWriting(baseline: GameState, current: GameState, rollbackTurn: number): GameState {
  const restore = (player: Playerhand): Playerhand => {
    const live = [...current.players, ...current.withdrawnPlayers].find((p) => p.playerId === player.playerId)
    if (live === undefined) return player
    const turns = live.playerTurns.map((turn) => {
      const previous = player.playerTurns.find((t) => t.turnNumber === turn.turnNumber)
      const restored = previous ?? createPlayerTurn(player.username, turn.turnNumber)
      // Earlier turns' gameplay survives the rollback, even if their writing was edited.
      if (turn.turnNumber < rollbackTurn) {
        return { ...restored, orders: turn.orders, history: turn.history, revealed: turn.revealed }
      }
      // Completed phases can receive later orders after the saved baseline.
      // Compare versions too: reverting to the original text still leaves later work.
      const revisionPhases = TURN_PHASES.filter((phase) => !restored.done[phase] ||
        restored.orders[phase] !== turn.orders[phase] ||
        restored.history[phase].length !== turn.history[phase].length ||
        restored.history[phase].some((version, index) =>
          version.markdown !== turn.history[phase][index]?.markdown ||
          version.at !== turn.history[phase][index]?.at))
      return { ...restored, orders: turn.orders, history: turn.history, revealed: turn.revealed,
        done: { ...restored.done, ...Object.fromEntries(revisionPhases.map((phase) => [phase, false])) },
        revisionPhases, needsRevision: revisionPhases.length > 0 }
    })
    return { ...player, gamenote: live.gamenote, playerTurns: [
      ...player.playerTurns.filter((t) => !turns.some((n) => n.turnNumber === t.turnNumber)), ...turns,
    ] }
  }
  const players = baseline.players.map(restore)
  const withdrawnPlayers = baseline.withdrawnPlayers.map(restore)
  return { ...baseline, players, withdrawnPlayers,
    publicTurns: { ...baseline.publicTurns, ...Object.fromEntries(
      [...players, ...withdrawnPlayers].flatMap((p) => p.playerTurns.map((t) => [publicTurnKey(t), publicTurn(t)])),
    ) } }
}

/**
 * Back to a saved state, keeping what the players wrote and the log. Entries after the saved state stay in
 * the log, marked as cancelled (the target) or superseded; the game's own counters never go backwards.
 */
export function rewind(current: GameState, baseline: GameState, rollbackTurn: number, cancelled: AssistedActionRecord | null, requestId: string): GameState {
  return keepBoardHistory({ ...preserveWriting(baseline, current, rollbackTurn),
    rev: current.rev, rng: current.rng, logSecret: current.logSecret,
    // Votes, clocks and kicks of a live game are not gameplay: a rewind never brings back an answered vote or gives time
    // back (issue #473)
    ...(current.live === true
      ? {
          readyCheck: current.readyCheck ?? null,
          endVote: current.endVote ?? null,
          kick: current.kick ?? null,
          calledOffKick: current.calledOffKick ?? null,
          ...(current.clock === undefined ? {} : { clock: current.clock }),
        }
      : {}),
    itemCounter: Math.max(current.itemCounter, baseline.itemCounter),
    cancellations: cancellationHistory(current),
    log: [...baseline.log, ...current.log.slice(baseline.log.length).map((entry) => entry.id.startsWith('cancellation:') ? entry : {
      ...entry, undo: null, superseded: true,
      publicLog: entry.publicLog === '' || /^(Cancelled|Undone): /.test(entry.publicLog) ? entry.publicLog
        : `${entry.id === cancelled?.logId ? 'Cancelled' : 'Undone'}: ${entry.publicLog}`,
    })],
    assistedActions: [...baseline.assistedActions, ...current.assistedActions.slice(baseline.assistedActions.length)
      .map((r): AssistedActionRecord => ({ ...r, status: r.id === cancelled?.id ? 'cancelled' : 'superseded' }))],
  }, current, baseline, requestId)
}

/**
 * The board goes back to the saved one, but what happened on it stays in the history: the changes made after the saved game are
 * taken back by one more entry that reverts them, so stepping through the history shows the moves and then their undoing, as
 * the log shows the lines marked "Undone". Only when the history extends the saved one and reverting it gives exactly the saved
 * pieces; otherwise (a board Undo changed the history in between) the saved board and its history are used as they were.
 */
function keepBoardHistory(rewound: GameState, current: GameState, baseline: GameState, requestId: string): GameState {
  const history = current.board.history
  const later = history.slice(baseline.board.history.length)
  if (later.length === 0 || !baseline.board.history.every((entry, index) => entry.id === history[index]?.id)) return rewound
  const reverted = later.reduceRight<typeof current.board.pieces>((pieces, entry) => revertChange(pieces, entry.change), current.board.pieces)
  if (JSON.stringify(reverted) !== JSON.stringify(baseline.board.pieces)) return rewound
  const shown = later.slice(0, 5).map((entry) => entry.description).join('; ')
  const entry: BoardHistoryEntry = {
    id: `undo-of:${requestId}`, at: null, playerId: 'System', username: 'System',
    description: `System took back ${later.length} board change${later.length === 1 ? '' : 's'}: ${shown}${later.length > 5 ? '; …' : ''}`,
    change: { kind: 'undoOf', changes: later.map((l) => l.change) }, logLength: current.log.length,
  }
  // The board Undo must not walk back into what was taken back, and a redo of something undone before makes no sense now
  return { ...rewound, board: { ...rewound.board, history: [...history, entry], redo: [], undoFloor: history.length + 1 } }
}

/**
 * A deck the rewind put back in an older order is numbered anew and shuffled twice, so nobody can read the order or match
 * a number: the rewind restores the old numbers, also of cards that have been in a hand since.
 */
export function reshuffleChanged(state: GameState, before: GameState): GameState {
  let next = state
  const sheets = new Set([...before.items, ...state.items].map((i) => i.sheetName))
  for (const sheet of sheets) {
    const deck = (game: GameState) => game.items.filter((i) => i.sheetName === sheet).map((i) => i.id).join(',')
    if (deck(before) === deck(next)) continue
    const rest: GameState = { ...next, items: next.items.filter((i) => i.sheetName !== sheet) }
    next = shuffleSheetTwice({ ...rest, ...deckWith(rest, next.items.filter((i) => i.sheetName === sheet)) }, sheet)
  }
  return next
}
