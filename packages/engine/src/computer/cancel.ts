/**
 * The computer's cancel cards and cancelling techs (issue #195). The owner's advice of 2026-12-31: what is aimed at the computer
 * is cancelled, though a single card is sometimes worth keeping for a Defection or a revolt. A cancellation needs the saved game
 * from before the action, so it is not a `ComputerMove`: the caller loads that revision and runs `applyCancellation`.
 */

import { cityFootprintsOf, mapCellOf } from '../blockade.js'
import { applyCancellation, cancellationBaselineRevision, cancellationHistory, cancellationView } from '../cancellation.js'
import type { CancellationCommand } from '../cancellation.js'
import { figureBelongsTo } from '../movement.js'
import { KING_NAME, TWAIN_NAME } from '../twain.js'
import { findPlayer } from '../state.js'
import type { AssistedActionRecord, GameState, Playerhand } from '../state.js'
import { victoryInReach } from './evaluate.js'
import { imagine } from './imagine.js'
import { publicSeed } from './seed.js'

/** How much a rival's action hurts: nothing, a little, or enough to spend the last cancel card on. */
type Harm = 0 | 1 | 2

/** The cheapest first: what each gives up when it is used. */
const COST: Readonly<Record<string, number>> = {
  'Bread and Circuses': 1,
  'Civil Service': 1.5,
  Writing: 2,
  'Jousting Tourney': 2.5,
  'Mass Media': 3,
  'Primetime TV': 3.5,
  [TWAIN_NAME]: 5,
}

const inOwnCity = (state: GameState, player: Playerhand, column: number, row: number): boolean =>
  cityFootprintsOf(state, player.color?.toLowerCase() ?? '').some((city) =>
    [...city.centers, ...city.outskirts].some((cell) => cell.column === column && cell.row === row))

const onOwnFigure = (state: GameState, player: Playerhand, column: number, row: number): boolean =>
  state.board.pieces.some((piece) => {
    if (piece.category !== 'figure' || !figureBelongsTo(player, piece)) return false
    const cell = mapCellOf(state.board, piece)
    return cell !== null && cell.column === column && cell.row === row
  })

/** A wonder a rival has just built: what Writing and Mark Twain are for, when nothing is aimed at the computer. */
const buildsWonder = (record: AssistedActionRecord): boolean => record.effect.kind === 'build' && record.effect.item.kind === 'wonder'

/** `desperate`: the one who acted is about to win, so whatever it does is worth stopping. */
function harmOf(state: GameState, player: Playerhand, record: AssistedActionRecord, desperate: () => boolean): Harm {
  if (record.playerId === player.playerId) return 0
  const effect = record.effect
  if (effect.kind !== 'playCard') return buildsWonder(record) ? 1 : desperate() ? 2 : 0
  const colour = player.color?.toLowerCase() ?? ''
  const aimed = effect.targets.includes(player.playerId)
  const disaster = effect.disaster?.square
  const hurts =
    effect.defection?.ownerId === player.playerId ||
    effect.sabotage?.ownerIds.includes(player.playerId) === true ||
    effect.horde?.targetId === player.playerId ||
    effect.cardMove?.owners?.includes(colour) === true ||
    (disaster !== undefined && (inOwnCity(state, player, disaster.column, disaster.row) || onOwnFigure(state, player, disaster.column, disaster.row))) ||
    (aimed && /Revolting/.test(effect.name))
  if (hurts) return 2
  if (desperate()) return 2
  return aimed && (effect.coinDiscard?.length ?? 0) > 0 ? 1 : 0
}

export interface ComputerCancel {
  readonly command: CancellationCommand
  /** The saved revision the cancellation goes back to. */
  readonly revision: number
}

interface Choice {
  readonly name: string
  readonly command: CancellationCommand
}

const declinedKey = (command: CancellationCommand): string => `${command.logId}:${'tech' in command ? command.tech : command.itemId}`

/** Whether the computer has acted since this record: a card drawn then is not in the game the cancellation goes back to. */
const playedSince = (state: GameState, playerId: string, record: AssistedActionRecord): boolean =>
  state.assistedActions.slice(state.assistedActions.indexOf(record) + 1).some((later) => later.playerId === playerId)

/**
 * The cancellation the computer makes now, or `null`. It reads only its own hand and what is public: whether a rival is about to
 * win is judged on a guess of the game, as the levels of their face-down techs are not public.
 */
export function computerCancelOf(state: GameState, playerId: string): ComputerCancel | null {
  const player = findPlayer(state, playerId)
  if (!state.active || player === undefined) return null
  const view = cancellationView(state, playerId)
  if (view.responseCards.length === 0 && view.techCancels.length === 0) return null

  const reactions: (Choice & { readonly logId: string })[] = [
    ...view.responseCards.flatMap((card) =>
      card.targets
        .filter((target) => target.blocked === null)
        .map((target) => ({ name: card.name, logId: target.logId, command: { logId: target.logId, itemId: card.itemId } }))),
    ...view.techCancels.flatMap((tech) =>
      tech.targets.flatMap((target) => {
        const id = tech.spies.find((spy) => !tech.giftSpies.includes(spy)) ?? tech.spies[0]
        const item = player.items.find((candidate) => candidate.id === id)
        if (id === undefined || item === undefined) return []
        const kind = item.kind === 'hut' ? ('hut' as const) : item.kind === 'village' ? ('village' as const) : ('card' as const)
        const recipient = tech.giftSpies.includes(id) ? tech.giftRecipients[0]?.playerId : undefined
        const payment = { resource: 'Spy', kind, id, ...(recipient === undefined ? {} : { giftTo: recipient }) }
        return [{ name: tech.tech, logId: target.logId, command: { logId: target.logId, tech: tech.tech, payment } }]
      })),
  ]
  let guessed: GameState | undefined
  const aboutToWin = (rivalId: string): boolean => {
    guessed ??= imagine(state, playerId, publicSeed(state, playerId))
    const rival = findPlayer(guessed, rivalId)
    return rival !== undefined && victoryInReach(guessed, rival)
  }
  const history = cancellationHistory(state)
  const declined = new Set(state.computerDeclined ?? [])
  const latest = history.events.at(-1)
  // What it can hold on to: a card or tech for each name
  const held = new Set([...view.responseCards.map((card) => card.name), ...view.techCancels.map((tech) => tech.tech)])
  held.delete(KING_NAME)

  const wanted = reactions.flatMap((reaction): readonly { readonly reaction: Choice; readonly logId: string; readonly harm: Harm }[] => {
    if (declined.has(declinedKey(reaction.command))) return []
    if (latest?.logId === reaction.logId) {
      // The King keeps the computer's city action; other cards undo a rival's cancellation of something that mattered
      if (reaction.name === KING_NAME) return [{ reaction, logId: reaction.logId, harm: 2 }]
      if (latest.playerId === playerId) return []
      const record = state.assistedActions.find((candidate) => candidate.logId === latest.targetLogId)
      const mattered = record?.playerId === playerId && (buildsWonder(record) || record.effect.kind === 'playCard')
      return mattered && held.size > 1 ? [{ reaction, logId: reaction.logId, harm: 1 }] : []
    }
    const record = state.assistedActions.find((candidate) => candidate.logId === reaction.logId)
    if (record === undefined || record.beforeRevision === undefined || playedSince(state, playerId, record)) return []
    const harm = harmOf(state, player, record, () => aboutToWin(record.playerId))
    if (harm === 0) return []
    // A wonder is worth a Spy or Mark Twain, and little harm is worth a card only with another left
    if (buildsWonder(record)) return reaction.name === 'Writing' || reaction.name === TWAIN_NAME ? [{ reaction, logId: reaction.logId, harm: 2 }] : []
    return harm === 2 || held.size > 1 ? [{ reaction, logId: reaction.logId, harm }] : []
  })
  const best = [...wanted].sort((a, b) => b.harm - a.harm || (COST[a.reaction.name] ?? 4) - (COST[b.reaction.name] ?? 4))[0]
  if (best === undefined) return null
  const revision = cancellationBaselineRevision(state, best.logId)
  return revision === undefined ? null : { command: best.reaction.command, revision }
}

/**
 * Makes the cancellation on the saved game it goes back to. One the game refuses is noted, so that it is not asked for again;
 * the state is then the game with only that note, and `cancelled` is false.
 */
export function cancelForComputer(
  state: GameState, playerId: string, cancel: ComputerCancel, baseline: GameState | undefined,
): { readonly state: GameState; readonly cancelled: boolean } {
  const applied = applyCancellation(state, { playerId, requestId: `computer-cancel-${state.rev}`, command: cancel.command }, baseline)
  const declined = state.computerDeclined ?? []
  if (!applied.ok) return { state: { ...state, computerDeclined: [...declined, declinedKey(cancel.command)] }, cancelled: false }
  // The saved game it went back to may be from before a refusal
  return { state: declined.length === 0 ? applied.value : { ...applied.value, computerDeclined: declined }, cancelled: true }
}
