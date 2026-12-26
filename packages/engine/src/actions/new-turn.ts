/**
 * Starting a turn (issue #215).
 *
 * A turn starts when `turnStatus.currentTurn` gets ahead of the last turn that
 * has a starter. That can happen in more than one way: the last player marks
 * Research done, or a withdrawal removes the one player who held the turn back.
 * So the roll-over is a catch-up that every such action calls, and not a step
 * inside one of them.
 */

import { coinSourcesOf, totalCoins } from '../coins.js'
import { tradeCeilingOf } from '../limits.js'
import { appendLog } from '../log.js'
import { collectTradeForTurn } from '../trade-collection.js'
import { payArchimedesAfterResearch } from '../archimedes.js'
import type { GameState, Playerhand } from '../state.js'
import type { PlayerTurn } from '../turn.js'
import { bySeat, publicTurn, publicTurnKey, sameTurn, seatAfter, startPlayerOf, turnStatus } from '../turn.js'
import { placeStartMarker } from './board.js'
import { revealTech } from './player.js'
import { applyTechRevealAbilities } from '../tech-reveal-abilities.js'

/**
 * Starts every turn between the newest one with a starter and the current turn,
 * one seat of rotation each.
 *
 * `turnStarters` is the guard, so unmarking a Research and marking it again, which
 * moves `currentTurn` back and forth, never rotates twice, and an unmark never
 * rolls a started turn back. A jump of more than one turn (everybody marked turn 2
 * done before the last player finished turn 1) rotates once per turn and leaves no
 * gap in the record.
 *
 * Each turn is a public log line and a normal board history entry for the marker,
 * made in the name of `actorId`, or of the new start player when there is no actor
 * to name (a withdrawal). The caller has checked access.
 */
export function startMissingTurns(
  state: GameState,
  actorId: string | undefined,
  at: string | undefined,
): GameState {
  const current = turnStatus(state).currentTurn
  const started = Object.keys(state.turnStarters).reduce(
    (best, key) => Math.max(best, Number(key)),
    state.chatOrdersStartTurn,
  )
  let next = state
  for (let turnNumber = started + 1; turnNumber <= current; turnNumber += 1) {
    next = startTurn(next, turnNumber, actorId, at)
  }
  return next
}

/**
 * Everyone has ended Research, so every tech chosen in it is shown at once, in seat order (#414). A hidden
 * choice made earlier, or a free tech from Start of Turn, is not research and stays as the player left it.
 */
export function revealResearch(state: GameState, endingTurn: number): GameState {
  let next = state
  const revealedNow: { readonly playerId: string; readonly techName: string }[] = []
  for (const seat of bySeat(state.players)) {
    const hidden = (next.players.find((p) => p.playerId === seat.playerId) ?? seat).techsChosen.filter(
      (tech) => tech.hidden && seat.researchTurns[tech.name] === endingTurn,
    )
    for (const tech of hidden) {
      const revealed = revealTech(next, { playerId: seat.playerId, techName: tech.name }, endingTurn)
      if (revealed.ok) {
        next = revealed.value
        revealedNow.push({ playerId: seat.playerId, techName: tech.name })
      }
    }
  }
  // The civilizations' reveal rewards come last, with every choice face up: the Greeks count the players who do not have
  // the tech revealed, which must not depend on who sits before whom
  revealedNow.forEach(({ playerId, techName }, index) => {
    const notYet = revealedNow.slice(index + 1).filter((later) => later.playerId === playerId).map((later) => later.techName)
    next = applyTechRevealAbilities(next, playerId, techName, notYet)
  })
  return next
}

/**
 * Research of a turn that already has a successor finished again, after a player reopened it and chose a tech (#414): the
 * roll-over does not run twice, so the choices are revealed here once every player has ended it. Trade is not reset
 * again; Archimedes pays what it has not paid yet.
 */
export function revealLateResearch(state: GameState, endingTurn: number, at: string | undefined): GameState {
  if (state.turnStarters[endingTurn + 1] === undefined) return state
  const everyoneDone = state.players.every(
    (player) => player.playerTurns.find((turn) => turn.turnNumber === endingTurn)?.done.RESEARCH === true,
  )
  if (!everyoneDone) return state
  const revealed = revealResearch(state, endingTurn)
  return revealed === state ? state : payArchimedesAfterResearch(revealed, endingTurn, at)
}

/** What the turn change did to one player's trade. */
interface TradeReset {
  readonly playerId: string
  readonly username: string
  readonly before: number
  readonly after: number
}

/**
 * A player who chose a tech during the ending turn's Research phase used their
 * trade: when the next turn's Start of Turn begins, their trade goes down to
 * their coin total (and never above the trade track). A player who only ended
 * Research without choosing a tech keeps the trade they had. Start of Turn can
 * then add to it. Every change is a public log line, since trade and coins are
 * public and the drop must not look like it never happened.
 */
function resetTradeToCoins(state: GameState, endingTurn: number): { readonly state: GameState; readonly changed: readonly TradeReset[] } {
  const changed: TradeReset[] = []
  const players = state.players.map((player) => {
    const researched = Object.values(player.researchTurns).includes(endingTurn)
    if (!researched) return player
    const ceiling = tradeCeilingOf(player.civilization?.name)
    const coins = Math.max(totalCoins(coinSourcesOf(state, player)), 0)
    const trade = Math.min(ceiling, coins)
    if (player.stats.trade === trade) return player
    changed.push({ playerId: player.playerId, username: player.username, before: player.stats.trade, after: trade })
    return { ...player, stats: { ...player.stats, trade } }
  })
  return { state: changed.length === 0 ? state : { ...state, players }, changed }
}

/** `lost 5` or `gained 2`: how trade went from one value to another. */
const tradeChange = (before: number, after: number): string =>
  after < before ? `lost ${before - after}` : `gained ${after - before}`

/**
 * One public line for each reset, written after the city trade collected ahead, so the last total
 * in the line is the one on the dial.
 */
function logTradeResets(state: GameState, changed: readonly TradeReset[], endingTurn: number): GameState {
  return changed.reduce<GameState>((next, reset) => {
    const dial = next.players.find((player) => player.playerId === reset.playerId)?.stats.trade ?? reset.after
    const fromCities = dial === reset.after ? '' : `, then ${tradeChange(reset.after, dial)} (${dial}) from their cities`
    const message = `Turn ${endingTurn} - ${reset.username} ${tradeChange(reset.before, reset.after)} (${reset.after}) trade: after research, trade is set to their coins${fromCities}`
    // No `playerId`, as for the turn line: whoever ended Research last wrote this, so it must not count as the owner
    // playing on (which would answer an open question about undoing what came after a cancellation)
    return appendLog(next, { username: 'System', publicLog: message })
  }, state)
}

/**
 * A player may have marked the new turn's phases before the turn started (a
 * client acting ahead). Their Start of Turn is already done, so collect the city
 * trade now, after the reset, instead of losing it because the phase transition
 * already happened while the previous turn was current.
 */
function collectAheadTrade(state: GameState, turnNumber: number): GameState {
  let next = state
  for (const candidate of state.players) {
    const player = next.players.find((entry) => entry.playerId === candidate.playerId)
    if (player === undefined) continue
    const turn = player.playerTurns.find((entry) => entry.turnNumber === turnNumber)
    if (turn === undefined || turn.done.SOT !== true || turn.tradeCollected !== undefined) continue
    const collected = collectTradeForTurn(next, player, turn)
    if (collected.turn === turn) continue
    next = withCollectedTurn(next, player, collected)
  }
  return next
}

function withCollectedTurn(
  state: GameState,
  player: Playerhand,
  collected: { readonly player: Playerhand; readonly turn: PlayerTurn },
): GameState {
  return {
    ...state,
    players: state.players.map((entry) =>
      entry.playerId === player.playerId
        ? {
            ...collected.player,
            playerTurns: entry.playerTurns.map((turn) => (sameTurn(turn, collected.turn) ? collected.turn : turn)),
          }
        : entry,
    ),
    publicTurns: { ...state.publicTurns, [publicTurnKey(collected.turn)]: publicTurn(collected.turn) },
  }
}

function startTurn(
  state: GameState,
  turnNumber: number,
  actorId: string | undefined,
  at: string | undefined,
): GameState {
  if (state.turnStarters[turnNumber] !== undefined) return state

  const coins = resetTradeToCoins(revealResearch(state, turnNumber - 1), turnNumber - 1)
  const reset = logTradeResets(collectAheadTrade(coins.state, turnNumber), coins.changed, turnNumber - 1)
  const current = startPlayerOf(reset)
  const starter =
    current === undefined ? undefined : seatAfter(bySeat(reset.players), current.playernumber)
  if (starter === undefined) return reset

  // Archimedes waits for the whole table to finish Research, so a hidden choice
  // made by another player cannot be inferred from a missing +3.
  const paid = payArchimedesAfterResearch(reset, turnNumber - 1, at)
  // Log first, so the board history entry counts the line as known at the time
  const logged = appendLog(paid, {
    username: 'System',
    publicLog: `Turn ${turnNumber}: ${starter.username} starts with the Start of turn phase`,
  })
  const moved = placeStartMarker(logged, starter, actorId ?? starter.playerId, at)
  return {
    ...moved,
    startPlayerId: starter.playerId,
    turnStarters: { ...moved.turnStarters, [turnNumber]: starter.username },
  }
}
