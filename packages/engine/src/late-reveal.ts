/**
 * A Great Person kept secret until it is needed counts for the whole phase it is revealed in, also what happened before the
 * reveal, and also when the holder's own turn of that phase is over (human, 2027-01-02). Akira Kurosawa pays for the cities
 * other players have devoted in this City Management, Jim Henson takes his wounds for the wonders already built in it, and
 * A. P. Giannini owes his free building for a coin already invested in this Start of Turn. Georgy Zhukov does the same
 * within a battle on his own (`battle.ts`).
 */

import { KUROSAWA_NAME } from './assisted-arts.js'
import { activeGreatPerson } from './great-person-effects.js'
import type { AssistedActionRecord, GameState, KurosawaPayment, Playerhand } from './state.js'
import { TURN_PHASES, turnStatus } from './turn.js'
import type { TurnPhase } from './turn.js'

const GIANNINI_NAME = 'A. P. Giannini'
const HENSON_NAME = 'Jim Henson'

/** What marks the payments and marks of a reveal that was not a card play, so that the undo of the reveal finds them. */
const revealSource = (itemId: string): string => `reveal:${itemId}`

/** Whether the table is still in `phase` of the current turn, or before it: someone has not finished it. */
const stillIn = (state: GameState, phase: TurnPhase): boolean =>
  turnStatus(state).players.some((player) => player.phase !== null && TURN_PHASES.indexOf(player.phase) <= TURN_PHASES.indexOf(phase))

const recordsOf = (state: GameState, phase: TurnPhase): readonly AssistedActionRecord[] => {
  const turn = turnStatus(state).currentTurn
  return state.assistedActions.filter((record) => record.status === 'applied' && record.turnNumber === turn && record.phase === phase)
}

/** The cities a record devoted to the arts. */
const devotedBy = ({ effect }: AssistedActionRecord): number =>
  effect.kind === 'devoteToTheArts' ? 1 : effect.kind === 'playCard' ? (effect.garcia?.cities.length ?? 0) : 0

const paymentsOf = ({ effect }: AssistedActionRecord): readonly KurosawaPayment[] =>
  effect.kind === 'devoteToTheArts' || effect.kind === 'playCard' ? (effect.kurosawa ?? []) : []

const withRecords = (state: GameState, changed: ReadonlyMap<string, AssistedActionRecord>): GameState =>
  changed.size === 0 ? state : { ...state, assistedActions: state.assistedActions.map((record) => changed.get(record.id) ?? record) }

const withWounds = (state: GameState, holder: Playerhand, wounds: number): GameState => ({
  ...state,
  players: state.players.map((player) =>
    player.playerId === holder.playerId ? { ...player, hensonWounds: Math.max(0, player.hensonWounds + wounds) } : player),
})

const withCulture = (state: GameState, holder: Playerhand, culture: number): GameState => ({
  ...state,
  players: state.players.map((player) =>
    player.playerId === holder.playerId ? { ...player, stats: { ...player.stats, culture: player.stats.culture + culture } } : player),
})

/** Akira Kurosawa's culture for the devotions already made; written on each devotion, so that its undo takes it back. */
function payEarlierDevotions(state: GameState, holder: Playerhand, source: string): { readonly state: GameState; readonly said: string } {
  if (!stillIn(state, 'CM')) return { state, said: '' }
  const changed = new Map<string, AssistedActionRecord>()
  let culture = 0
  for (const record of recordsOf(state, 'CM')) {
    const cities = devotedBy(record)
    if (cities === 0 || record.playerId === holder.playerId || paymentsOf(record).some((payment) => payment.playerId === holder.playerId)) continue
    culture += cities
    const payment: KurosawaPayment = { playerId: holder.playerId, culture: cities, late: true, cardActionId: source }
    changed.set(record.id, { ...record, effect: { ...record.effect, kurosawa: [...paymentsOf(record), payment] } as AssistedActionRecord['effect'] })
  }
  if (culture === 0) return { state, said: '' }
  return {
    state: withCulture(withRecords(state, changed), holder, culture),
    said: ` (Akira Kurosawa gives ${holder.username} ${culture} (${holder.stats.culture + culture}) culture for the cities already devoted this phase)`,
  }
}

/** A. P. Giannini's free building for the coin already invested: the invest is marked as one made with him faceup. */
function oweEarlierBuilding(state: GameState, holder: Playerhand, source: string): { readonly state: GameState; readonly said: string } {
  if (!stillIn(state, 'SOT')) return { state, said: '' }
  const changed = new Map<string, AssistedActionRecord>()
  for (const record of recordsOf(state, 'SOT')) {
    if (record.playerId !== holder.playerId || record.effect.kind !== 'invest' || record.effect.giannini === true) continue
    changed.set(record.id, { ...record, effect: { ...record.effect, giannini: true, gianniniLate: source } })
  }
  return changed.size === 0
    ? { state, said: '' }
    : { state: withRecords(state, changed), said: ` (${GIANNINI_NAME} gives ${holder.username} a free building for the coin already invested)` }
}

/** Jim Henson's wound for each wonder already built; written on the build, so that its undo takes it off. */
function woundForEarlierWonders(state: GameState, holder: Playerhand, source: string): { readonly state: GameState; readonly said: string } {
  if (!stillIn(state, 'CM')) return { state, said: '' }
  const changed = new Map<string, AssistedActionRecord>()
  for (const record of recordsOf(state, 'CM')) {
    const { effect } = record
    if (record.playerId !== holder.playerId || effect.kind !== 'build' || !('square' in effect) || effect.item.kind !== 'wonder' || effect.hensonWound === true) continue
    changed.set(record.id, { ...record, effect: { ...effect, hensonWound: true, hensonLate: source } })
  }
  if (changed.size === 0) return { state, said: '' }
  return {
    state: withWounds(withRecords(state, changed), holder, changed.size),
    said: ` (${HENSON_NAME} takes ${changed.size} wound marker${changed.size === 1 ? '' : 's'} for ${holder.username}'s wonder${changed.size === 1 ? '' : 's'} already built this phase)`,
  }
}

/**
 * What the Great Person `name`, just turned faceup by `playerId`, gives for what happened earlier in the phase. Nothing while
 * it is blockaded. `source` is the card play that used it, or the reveal (`revealSource`): what is given remembers it, so
 * that its undo takes back that and no more.
 */
export function countEarlierInPhase(
  state: GameState,
  playerId: string,
  name: string,
  source: string,
): { readonly state: GameState; readonly said: string } {
  const holder = state.players.find((player) => player.playerId === playerId)
  if (holder === undefined || !activeGreatPerson(state, holder, name)) return { state, said: '' }
  if (name === KUROSAWA_NAME) return payEarlierDevotions(state, holder, source)
  if (name === GIANNINI_NAME) return oweEarlierBuilding(state, holder, source)
  if (name === HENSON_NAME) return woundForEarlierWonders(state, holder, source)
  return { state, said: '' }
}

/** Akira Kurosawa's culture that `source` paid for earlier devotions, as far as the culture is still there. */
function takeBackDevotionPayments(state: GameState, source: string): { readonly state: GameState; readonly said: string } {
  const changed = new Map<string, AssistedActionRecord>()
  const owed = new Map<string, number>()
  for (const record of state.assistedActions) {
    const late = paymentsOf(record).filter((payment) => payment.late === true && payment.cardActionId === source)
    if (record.status !== 'applied' || late.length === 0) continue
    for (const payment of late) owed.set(payment.playerId, (owed.get(payment.playerId) ?? 0) + payment.culture)
    changed.set(record.id, { ...record, effect: { ...record.effect, kurosawa: paymentsOf(record).filter((payment) => !late.includes(payment)) } as AssistedActionRecord['effect'] })
  }
  const notes: string[] = []
  let next = withRecords(state, changed)
  for (const [playerId, culture] of owed) {
    const holder = next.players.find((player) => player.playerId === playerId)
    if (holder === undefined) continue
    const taken = Math.min(culture, holder.stats.culture)
    if (taken < culture) notes.push(`${holder.username} had spent ${culture - taken} of the culture from Akira Kurosawa`)
    next = withCulture(next, holder, -taken)
  }
  return { state: next, said: notes.length === 0 ? '' : ` (${notes.join('; ')})` }
}

/** Jim Henson's wounds that `source` gave for wonders already built. */
function takeBackLateWounds(state: GameState, playerId: string, source: string): GameState {
  const holder = state.players.find((player) => player.playerId === playerId)
  if (holder === undefined) return state
  const changed = new Map<string, AssistedActionRecord>()
  for (const record of state.assistedActions) {
    const { effect } = record
    if (record.playerId !== playerId || record.status !== 'applied' || effect.kind !== 'build' || !('square' in effect) || effect.hensonLate !== source) continue
    const { hensonWound: _wound, hensonLate: _late, ...rest } = effect
    changed.set(record.id, { ...record, effect: rest })
  }
  return changed.size === 0 ? state : withWounds(withRecords(state, changed), holder, -changed.size)
}

/** The free building `source` made owed by a coin already invested (A. P. Giannini). */
function takeBackLateBuilding(state: GameState, playerId: string, source: string): GameState {
  const changed = new Map<string, AssistedActionRecord>()
  for (const record of state.assistedActions) {
    if (record.playerId !== playerId || record.status !== 'applied' || record.effect.kind !== 'invest' || record.effect.gianniniLate !== source) continue
    const { giannini: _owed, gianniniLate: _late, ...rest } = record.effect
    changed.set(record.id, { ...record, effect: rest })
  }
  return withRecords(state, changed)
}

/** Why the reveal of `card` cannot be undone: a free building it gave stands, as for the undo of its card play. */
export function revealUndoBlock(state: GameState, playerId: string, card: { readonly name: string }): string | undefined {
  if (card.name !== GIANNINI_NAME) return undefined
  const built = state.assistedActions.some((record) => record.playerId === playerId && record.status === 'applied' && record.kind === 'gianniniBuild')
  return built ? `${GIANNINI_NAME} has already given a free building. Undo that building first.` : undefined
}

/**
 * Takes back what turning `name` faceup gave for earlier in the phase. `source` is the card play that did it, or the
 * reveal (`revealSource`).
 */
export function takeBackEarlierInPhase(
  state: GameState,
  playerId: string,
  name: string,
  source: string,
): { readonly state: GameState; readonly said: string } {
  if (name === KUROSAWA_NAME) return takeBackDevotionPayments(state, source)
  if (name === HENSON_NAME) return { state: takeBackLateWounds(state, playerId, source), said: '' }
  if (name === GIANNINI_NAME) return { state: takeBackLateBuilding(state, playerId, source), said: '' }
  return { state, said: '' }
}

/** `countEarlierInPhase` for a card revealed from the hand, which no card play records. */
export const countEarlierOnReveal = (state: GameState, playerId: string, card: { readonly id: string; readonly name: string }) =>
  countEarlierInPhase(state, playerId, card.name, revealSource(card.id))

/** The reveal of `card` is undone: what it gave for earlier in the phase goes back. */
export const undoEarlierOnReveal = (state: GameState, playerId: string, card: { readonly id: string; readonly name: string }): GameState =>
  takeBackEarlierInPhase(state, playerId, card.name, revealSource(card.id)).state
