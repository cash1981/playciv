/**
 * What loot does to the board (`loot.ts` holds the claims): the scouts an army kills by arriving where they stand alone, and what
 * the end of a battle between two players does on the square it was fought on.
 *
 * - **Scouts alone** (base rules p. 22, issue #420): an army that ends its move on a square with only enemy scouts kills them at
 *   once, without a battle, and its player gets the loot of a won battle (`createLootClaim`: 1, and 1 more for the Mongols). The
 *   scouts leave the board as entries of their own, in the move's board group, so one Undo of the move puts them back and
 *   takes the claim away (refused while the winner has taken any of it), and a Redo does both again (`StartedLoot`).
 * - **End of a battle** between two players, on its square (`battleSquareOf`): the loser's figures there are killed, a defended
 *   capital that falls is a military victory (a line and a banner; `victory.ts` then ends the game), and a defended city that is not the
 *   capital is razed with the buildings, wonders and Great Persons in its outskirts. All of it goes on `EndedBattle`, so undoing
 *   the end of the battle puts it all back.
 *
 * A piece that leaves the board is back in its owner's supply or on the market by that alone: the supply is what the board does
 * not hold (`remainingBoardAssetCount`), as for Defection, Sabotage and the Atomic Theory nuke.
 */

import { killedUnsaved } from './killed-units.js'
import type { Battle, BattleSideSummary } from './battle.js'
import { cityFootprintsOf, cityCenterCells, mapCellOf, pieceColorOf } from './blockade.js'
import type { Cell } from './blockade.js'
import { findPiece } from './board.js'
import type { BoardPiece } from './board.js'
import { squareLabel } from './build-options.js'
import { putBackBlock, putBackOnBoard, takeOffBoard } from './card-removal.js'
import type { RemovedPiece } from './card-removal.js'
import { isCapital } from './city-defence.js'
import type { CityDefence } from './city-defence.js'
import { cityCentredAt, enemyCityCentredAt, figureKindOf } from './disband.js'
import { boardEntryUndoable, createLootClaim, isLootSettled, lootClaimOf, removeLootClaim } from './loot.js'
import { appendLog, appendPublicLog } from './log.js'
import { figureBelongsTo } from './movement.js'
import type { EndedBattle, GameState, Playerhand, StartedLoot } from './state.js'
import { findPlayer } from './state.js'
import { tagBoardGroup } from './actions/board.js'

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`

/** The history of the board with the game log's length counted into its last entry, so stepping back keeps the lines with the move. */
function withLogCounted(state: GameState): GameState {
  const last = state.board.history.at(-1)
  return last === undefined
    ? state
    : { ...state, board: { ...state.board, history: [...state.board.history.slice(0, -1), { ...last, logLength: state.log.length }] } }
}

const sameCell = (a: Cell, b: Cell): boolean => a.column === b.column && a.row === b.row

// ---------------------------------------------------------------------------
// Scouts alone
// ---------------------------------------------------------------------------

/** The enemy scouts an army has met alone on its square, owner by owner. */
export interface ScoutsAlone {
  readonly cell: Cell
  readonly square: string
  readonly owners: readonly { readonly owner: Playerhand; readonly scouts: readonly BoardPiece[] }[]
}

/**
 * The scouts of other players standing alone with the army `moverId` on its square, or `undefined` for any other square: one
 * with an army of another player (or any other figure that is not a scout), a city centre of another colour, or no scout of a
 * player. Scouts that belong to nobody (the white scout of a civ no one plays) are no enemy and stay. Judged on the board as it is.
 */
export function scoutsAloneAt(state: GameState, player: Playerhand, moverId: string): ScoutsAlone | undefined {
  const mover = findPiece(state.board, moverId)
  if (mover === undefined || figureKindOf(mover) !== 'army' || !figureBelongsTo(player, mover)) return undefined
  const cell = mapCellOf(state.board, mover)
  if (cell === null) return undefined
  // A city centre is attacked, not entered: the battle is the city's
  if (player.color != null && enemyCityCentredAt(state.board, player.color, cell) !== undefined) return undefined
  const byOwner = new Map<string, { owner: Playerhand; scouts: BoardPiece[] }>()
  for (const piece of state.board.pieces) {
    if (piece.category !== 'figure' || piece.id === mover.id || figureBelongsTo(player, piece)) continue
    const at = mapCellOf(state.board, piece)
    if (at === null || !sameCell(at, cell)) continue
    // An army of another player (or a figure that is nobody's): today's rules, a battle or the players' own settlement
    if (figureKindOf(piece) !== 'scout') return undefined
    const owner = state.players.find((candidate) => figureBelongsTo(candidate, piece))
    if (owner === undefined) continue
    const found = byOwner.get(owner.playerId)
    if (found === undefined) byOwner.set(owner.playerId, { owner, scouts: [piece] })
    else found.scouts.push(piece)
  }
  if (byOwner.size === 0) return undefined
  return { cell, square: squareLabel(cell), owners: [...byOwner.values()] }
}

export interface KillScoutsInput {
  readonly playerId: string
  /** The army that has just moved. */
  readonly pieceId: string
  readonly at?: string | undefined
  /** The length of the board history before the move: everything made since is one group. */
  readonly historyBefore: number
}

/**
 * Called after an army's move: when the scouts of other players stand alone with it, they are killed (one board entry each), the
 * public line says so, and the army's player gets a loot claim for each owner that has something to lose. All the entries
 * since the move are one group, counted into the log, and recorded as `startedLoot` for the Undo and Redo of the move.
 * Returns the state unchanged when no scouts stand alone with the army.
 */
export function killScoutsAlone(state: GameState, input: KillScoutsInput): GameState {
  const player = findPlayer(state, input.playerId)
  const moveEntry = state.board.history[input.historyBefore]
  if (player === undefined || moveEntry === undefined) return state
  const plan = scoutsAloneAt(state, player, input.pieceId)
  if (plan === undefined) return state

  let working = state
  const kills: { loserId: string; pieceIds: readonly string[] }[] = []
  const removed: RemovedPiece[] = []
  const claimIds: string[] = []
  for (const { owner, scouts } of plan.owners) {
    const taken = takeOffBoard(working, player.playerId, scouts.map((scout) => scout.id), input.at, 'scouts')
    if (!taken.ok) return state
    working = appendPublicLog(
      taken.value.state,
      player.username,
      player.playerId,
      `killed ${plural(scouts.length, 'scout')} of ${owner.username} on ${plan.square}: no battle`,
    )
    // The line is counted into the last removal, as for the other lines of a move
    working = withLogCounted(working)
    removed.push(...taken.value.removed)
    kills.push({ loserId: owner.playerId, pieceIds: scouts.map((scout) => scout.id) })
    const looted = createLootClaim(working, { winnerId: player.playerId, loserId: owner.playerId, source: 'scouts', square: plan.square })
    working = looted.state
    if (looted.claimId === null) {
      working = appendPublicLog(working, player.username, player.playerId, `gets no loot: ${owner.username} has nothing to take`)
    } else {
      claimIds.push(looted.claimId)
    }
  }
  const record: StartedLoot = {
    historyId: moveEntry.id,
    moverId: input.pieceId,
    attackerId: player.playerId,
    square: plan.square,
    kills,
    removed,
    claimIds,
  }
  // Records of moves that are no longer on the board's history or redo stack can never be used again, and nor can a kill the board
  // Undo can no longer take back (its phase ended, below the floor): its claim is then no reason to refuse anything
  const known = new Set([...working.board.history, ...working.board.redo].map((entry) => entry.id))
  const kept = (working.startedLoot ?? []).filter((candidate) => known.has(candidate.historyId) && (candidate.undone === true || boardEntryUndoable(working, candidate.historyId)))
  return { ...tagBoardGroup(withLogCounted(working), input.historyBefore), startedLoot: [...kept, record] }
}

/** Why the Undo of a move that killed scouts is refused (the winner has taken some of its loot), or `undefined`. */
export function scoutKillUndoBlock(state: GameState, record: StartedLoot): { readonly logId: string; readonly reason: string } | undefined {
  for (const claimId of record.claimIds) {
    const claim = lootClaimOf(state, claimId)
    if (claim !== undefined && claim.taken.length > 0) {
      return {
        logId: claim.taken.at(-1)?.logId ?? '',
        reason: isLootSettled(state, claim)
          ? 'The winner took loot of the scouts in an earlier turn. It can no longer be taken back, so neither can the move.'
          : 'The winner has taken some of the loot of the scouts. Undo those takings first, then take the move back.',
      }
    }
  }
  return undefined
}

/**
 * The Undo of the move reached its own entry: the scouts are already back (their removals were undone one by one, in the same
 * group), so the claims are taken away and the record kept for a Redo. A claim that is gone already (given up with nothing
 * taken) needs nothing.
 */
export function undoScoutKill(state: GameState, record: StartedLoot, actorId: string): GameState {
  let next = state
  for (const claimId of record.claimIds) next = removeLootClaim(next, claimId)
  const actor = findPlayer(next, actorId)
  const startedLoot = (next.startedLoot ?? []).map((candidate) => (candidate.historyId === record.historyId ? { ...candidate, claimIds: [], undone: true as const } : candidate))
  const owners = record.kills.map((kill) => findPlayer(next, kill.loserId)?.username ?? 'a player')
  const count = record.removed.length
  const said = `took the move back: ${plural(count, 'scout')} of ${owners.join(' and ')} on ${record.square} ${count === 1 ? 'is' : 'are'} back${record.claimIds.length === 0 ? '' : ' and the loot is gone'}`
  const logged =
    actor === undefined
      ? next
      : appendLog(next, { username: actor.username, playerId: actor.playerId, publicLog: `${actor.username} ${said}` })
  return { ...logged, startedLoot }
}

/** The record of an undone scout kill whose last removal entry is `historyId`: a Redo has just brought the entries back. */
export const undoneScoutKillEndingAt = (state: GameState, historyId: string): StartedLoot | undefined =>
  state.startedLoot?.find((candidate) => candidate.undone === true && candidate.removed.at(-1)?.historyId === historyId)

/**
 * A Redo of the move brought the scouts' removals back: the claims are given again, but only while the army still stands where it
 * did and no other figure stands with it (the scouts are the only ones that were there). Otherwise the record is dropped: the
 * scouts are off the board all the same, as the Redo made them, and the loot is not given.
 */
export function redoScoutKill(state: GameState, record: StartedLoot): GameState {
  const attacker = findPlayer(state, record.attackerId)
  const rest = (state.startedLoot ?? []).filter((candidate) => candidate.historyId !== record.historyId)
  if (attacker === undefined) return { ...state, startedLoot: rest }
  const mover = findPiece(state.board, record.moverId)
  const at = mover === undefined ? null : mapCellOf(state.board, mover)
  const stillThere = at !== null && squareLabel(at) === record.square
  const others = at === null ? [] : state.board.pieces.filter((piece) => {
    if (piece.category !== 'figure' || piece.id === record.moverId || figureBelongsTo(attacker, piece)) return false
    const where = mapCellOf(state.board, piece)
    return where !== null && sameCell(where, at)
  })
  const cityHere = at !== null && attacker.color != null && enemyCityCentredAt(state.board, attacker.color, at) !== undefined
  if (!stillThere || others.length > 0 || cityHere) {
    return appendPublicLog({ ...state, startedLoot: rest }, attacker.username, attacker.playerId, `kills the scouts on ${record.square} again, but the loot is not given again: the square is not held by the army alone`)
  }
  let working: GameState = state
  const claimIds: string[] = []
  const owners: string[] = []
  for (const kill of record.kills) {
    const loser = findPlayer(working, kill.loserId)
    if (loser === undefined) continue
    owners.push(loser.username)
    const looted = createLootClaim(working, { winnerId: attacker.playerId, loserId: kill.loserId, source: 'scouts', square: record.square })
    working = looted.state
    if (looted.claimId !== null) claimIds.push(looted.claimId)
  }
  working = appendPublicLog(working, attacker.username, attacker.playerId, `killed the scouts of ${owners.join(' and ')} on ${record.square} again, after the Undo: no battle`)
  const again: StartedLoot = { ...record, claimIds }
  const { undone: _undone, ...open } = again
  return { ...working, startedLoot: [...rest, open] }
}

// ---------------------------------------------------------------------------
// The end of a battle between players
// ---------------------------------------------------------------------------

/** The square a battle between players was fought on, as the board shows it. */
export interface BattleSquare {
  readonly cell: Cell
  readonly label: string
}

/**
 * The square of a battle between two players, read off the board (a battle has no square of its own): the centre of the
 * defender's city an army of the attacker stands on, else the one square where an army of the attacker stands with figures of the
 * defender. `undefined` when there is none, or more than one of either (a battle started by hand, without that map context): then
 * nothing is done to the board for it.
 */
export function battleSquareOf(state: GameState, battle: Battle): BattleSquare | undefined {
  if (battle.attacker.kind !== 'player' || battle.defender.kind !== 'player') return undefined
  const attacker = findPlayer(state, battle.attacker.playerId)
  const defender = findPlayer(state, battle.defender.playerId)
  if (attacker === undefined || defender === undefined) return undefined
  const colour = defender.color?.toLowerCase()
  const cells: Cell[] = []
  for (const piece of state.board.pieces) {
    if (figureKindOf(piece) !== 'army' || !figureBelongsTo(attacker, piece)) continue
    const cell = mapCellOf(state.board, piece)
    if (cell !== null && !cells.some((known) => sameCell(known, cell))) cells.push(cell)
  }
  const defended = (cell: Cell): boolean =>
    state.board.pieces.some((piece) => {
      if (piece.category !== 'figure' || !figureBelongsTo(defender, piece)) return false
      const at = mapCellOf(state.board, piece)
      return at !== null && sameCell(at, cell)
    })
  // The centres an army of the attacker stands on, city by city: both centres of a metropolis are one city, but armies on the
  // centres of two of the defender's cities are as ambiguous as two shared squares, and nothing is done to either
  const byCity = new Map<string, Cell[]>()
  for (const cell of colour === undefined ? [] : cells) {
    const city = cityCentredAt(state.board, colour ?? '', cell)
    if (city !== undefined) byCity.set(city.id, [...(byCity.get(city.id) ?? []), cell])
  }
  if (byCity.size > 1) return undefined
  const centres = [...byCity.values()][0]
  // The centre the defender's figures stand on, as their figures there are the ones killed
  const city = centres === undefined ? undefined : centres.find(defended) ?? centres[0]
  if (city !== undefined) return { cell: city, label: squareLabel(city) }
  const shared = cells.filter(defended)
  const only = shared.length === 1 ? shared[0] : undefined
  return only === undefined ? undefined : { cell: only, label: squareLabel(only) }
}

/** The markers that belong to a city and go with it. */
const CITY_MARKER_ASSETS: ReadonlySet<string> = new Set(['markers/caravan', 'markers/fortification', 'markers/Building Program'])
/** What stands in a city's outskirts and is lost with it, in the order it is taken off. */
const RAZED_CATEGORIES = ['greatperson', 'wonder', 'building'] as const

export interface BattleBoardInput {
  /** The battle as it ended and who won it: both sides are players. */
  readonly battle: Battle
  readonly winnerId: string
  readonly loserId: string
  /** The defender's city as the battle was fought, from the state before anything was changed. */
  readonly defence: CityDefence | null
  readonly square: BattleSquare
  /** The player who ended the battle: the board entries of the pieces taken off are theirs. */
  readonly actorId: string
  readonly at?: string | undefined
}

export interface BattleBoardEffects {
  readonly state: GameState
  readonly militaryVictory?: string
  readonly killedFigures?: readonly RemovedPiece[]
  readonly razed?: { readonly cityLabel: string; readonly removed: readonly RemovedPiece[] }
}

/**
 * What the end of a battle between players does to the board, after its loot claim was made: the military victory line when the
 * attacker took a defended capital, the loser's figures on the square killed, and a defended city that is not the capital razed
 * when its defender lost. The winner's losses follow separately. Nothing changes when a piece
 * cannot be taken off; the line is then not written either.
 */
export function applyBattleBoardEffects(state: GameState, input: BattleBoardInput): BattleBoardEffects {
  const winner = findPlayer(state, input.winnerId)
  const loser = findPlayer(state, input.loserId)
  if (winner === undefined || loser === undefined || input.battle.attacker.playerId === input.battle.defender.playerId) return { state }
  const attackerWon = input.battle.attacker.playerId === input.winnerId
  const city = input.defence === null ? undefined : state.board.pieces.find((piece) => piece.id === input.defence?.cityPieceId)
  let working = state
  let militaryVictory: string | undefined
  let killedFigures: readonly RemovedPiece[] | undefined
  let razed: { readonly cityLabel: string; readonly removed: readonly RemovedPiece[] } | undefined

  if (attackerWon && city !== undefined && isCapital(city)) {
    working = appendPublicLog(working, winner.username, winner.playerId, `wins by a military victory: ${loser.username}'s ${input.defence?.cityLabel ?? 'capital'} was taken`)
    militaryVictory = winner.playerId
  }

  const figures = working.board.pieces.filter((piece) => {
    if (piece.category !== 'figure' || !figureBelongsTo(loser, piece)) return false
    const at = mapCellOf(working.board, piece)
    return at !== null && sameCell(at, input.square.cell)
  })
  if (figures.length > 0) {
    const taken = takeOffBoard(working, input.actorId, figures.map((piece) => piece.id), input.at, 'figures')
    if (taken.ok) {
      working = appendPublicLog(taken.value.state, winner.username, winner.playerId, `kills ${plural(figures.length, 'figure')} of ${loser.username} on ${input.square.label}: they lost the battle`)
      killedFigures = taken.value.removed
    }
  }

  if (attackerWon && city !== undefined && !isCapital(city)) {
    const plan = razePlan(working, city)
    if (plan !== undefined) {
      const taken = takeOffBoard(working, input.actorId, plan.pieces.map((piece) => piece.id), input.at, 'pieces')
      if (taken.ok) {
        working = appendPublicLog(taken.value.state, winner.username, winner.playerId, plan.said(loser.username))
        razed = { cityLabel: plan.label, removed: taken.value.removed }
      }
    }
  }
  return {
    state: markBattleEnd(working, [...(killedFigures ?? []), ...(razed?.removed ?? [])].map((removed) => removed.historyId)),
    ...(militaryVictory === undefined ? {} : { militaryVictory }),
    ...(killedFigures === undefined ? {} : { killedFigures }),
    ...(razed === undefined ? {} : { razed }),
  }
}

/** The pieces a razed city takes along, the city last, and the line that says so. */
function razePlan(state: GameState, city: BoardPiece): { readonly label: string; readonly pieces: readonly BoardPiece[]; readonly said: (owner: string) => string } | undefined {
  const colour = pieceColorOf(city)
  const footprint = colour === undefined ? undefined : cityFootprintsOf(state, colour).find((candidate) => candidate.piece.id === city.id)
  if (footprint === undefined) return undefined
  const outskirts = footprint.outskirts
  const centres = footprint.centers
  const inside = (piece: BoardPiece, cells: readonly Cell[]): boolean => {
    const at = mapCellOf(state.board, piece)
    return at !== null && cells.some((cell) => sameCell(cell, at))
  }
  const around = RAZED_CATEGORIES.flatMap((category) => state.board.pieces.filter((piece) => piece.category === category && inside(piece, outskirts)))
  const markers = state.board.pieces.filter((piece) => CITY_MARKER_ASSETS.has(piece.assetId) && inside(piece, centres))
  const label = `${city.assetId.includes('metropolis') ? 'Metropolis' : city.assetId.includes('capital') ? 'Capital' : 'City'} ${squareLabel(centres[0] ?? { column: 0, row: 0 })}`
  const buildings = around.filter((piece) => piece.category === 'building').map((piece) => piece.label)
  const lost = around.filter((piece) => piece.category !== 'building').map((piece) => piece.label)
  const parts = [
    'the city marker goes back to its owner',
    buildings.length === 0 ? undefined : `${buildings.join(', ')} go back to the market`,
    lost.length === 0 ? undefined : `${lost.join(', ')} leave the game`,
  ].filter((part) => part !== undefined)
  return {
    label,
    pieces: [...around, ...markers, city],
    said: (owner) => `razes ${owner}'s ${label}: ${parts.join('; ')}`,
  }
}

/** Base rules p. 25. Take the top armies first, leaving at least one on this square. */
export function applyWinnerArmyLosses(
  state: GameState,
  battle: Battle,
  winner: BattleSideSummary,
  square: BattleSquare | undefined,
  by: { readonly playerId: string; readonly at?: string },
): { state: GameState; losses?: EndedBattle['winnerLosses']; armySavingUnits?: readonly string[] } {
  const killed = killedUnsaved(battle).filter((unit) => unit.side === winner.side).length
  if (square === undefined) {
    if (killed < 2) return { state }
    return { state: appendPublicLog(state, winner.label, winner.playerId, `has ${killed} killed units. Check army losses by hand: the battle square is unclear`) }
  }
  const player = findPlayer(state, winner.playerId)
  if (player === undefined) return { state }
  const armies = state.board.pieces.filter((piece) => {
    if (figureKindOf(piece) !== 'army' || !figureBelongsTo(player, piece)) return false
    const cell = mapCellOf(state.board, piece)
    return cell !== null && sameCell(cell, square.cell)
  })
  if (armies.length < 2) return { state }
  const due = (deaths: number) => Math.min(Math.floor(deaths / 2), armies.length - 1)
  const count = due(killed)
  // Remember the save only if it affected the board, even if its cards later leave the hand.
  const saved = [...battle.arena, ...battle.departedUnits].filter((unit) => unit.side === winner.side && unit.killed && unit.saved)
  const spared = due(killed + saved.length) > count ? { armySavingUnits: saved.map((unit) => unit.id) } : {}
  if (count === 0) return { state, ...spared }
  const taken = takeOffBoard(state, by.playerId, armies.slice(-count).reverse().map((piece) => piece.id), by.at, 'armies')
  if (!taken.ok) return { state: appendPublicLog(state, winner.label, winner.playerId, `must remove ${plural(count, 'army', 'armies')} on ${square.label} by hand`) }
  const { removed } = taken.value
  const marked = markBattleEnd(taken.value.state, removed.map((entry) => entry.historyId))
  return {
    state: appendPublicLog(marked, player.username, player.playerId, `loses ${plural(count, 'army', 'armies')} on ${square.label} for ${killed} killed units`),
    ...spared,
    losses: { playerId: winner.playerId, killed, cap: armies.length - 1, removed },
  }
}

type BoardLosses = Pick<EndedBattle, 'killedFigures' | 'razed' | 'winnerLosses'>

/** Why what an end of battle took off the board cannot all be put back now, or `undefined`. Nothing is changed. */
export function endedBattleRestoreBlock(
  state: GameState,
  ended: BoardLosses,
): string | undefined {
  const all = [...(ended.killedFigures ?? []), ...(ended.razed?.removed ?? []), ...(ended.winnerLosses?.removed ?? [])]
  if (all.length === 0) return undefined
  const city = ended.razed?.removed.at(-1)?.piece
  if (city !== undefined && !state.board.pieces.some((piece) => piece.id === city.id)) {
    const wanted = cityCenterCells(state.board, city) ?? []
    const occupied = state.board.pieces.some(
      (piece) => piece.category === 'city' && (cityCenterCells(state.board, piece) ?? []).some((centre) => wanted.some((cell) => sameCell(cell, centre))),
    )
    if (occupied) return 'A city now stands where the razed city was, so the end of the battle cannot be undone.'
  }
  return putBackBlock(state, all)
}

/**
 * Marks the board entries `historyIds` as the end of a battle's (`BoardHistoryEntry.battleEnd`): the board Undo never takes them
 * back alone, whatever becomes of the battle's record.
 */
function markBattleEnd(state: GameState, historyIds: readonly string[]): GameState {
  if (historyIds.length === 0) return state
  const ids = new Set(historyIds)
  const history = state.board.history.map((entry) => (ids.has(entry.id) && entry.battleEnd !== true ? { ...entry, battleEnd: true as const } : entry))
  return { ...state, board: { ...state.board, history } }
}

/**
 * Puts back what an end of battle took off the board: the winner's armies, the razed city, then the loser's figures. The entries
 * that put them back are the battle's as well: the board Undo cannot take them off again apart from the battle.
 */
export function restoreEndedBattleBoard(
  state: GameState,
  ended: BoardLosses,
  by: { readonly playerId: string; readonly at?: string },
): GameState {
  const before = state.board.history.length
  const armies = putBackOnBoard(state, ended.winnerLosses?.removed, by)
  const restored = putBackOnBoard(putBackOnBoard(armies, ended.razed?.removed, by), ended.killedFigures, by)
  return markBattleEnd(restored, restored.board.history.slice(before).map((entry) => entry.id))
}
