/**
 * Duty and Honor, Nationalism and Patriotism: "Battle: Before drawing your battle force, build 1 / up to 2 / up to 3
 * unlocked units for free." A free unit is a unit card drawn into the hand, as Orville Wright and Attila's Village
 * give one. The units are built before the battle force is drawn, so they wait in the hand (not the battlehand) and
 * the draw may pick them.
 *
 * The card is played in a battle that has started (human, 2026-12-09), by a player who fights in it. "Before drawing" is not
 * enforced: players can draw or reveal a battlehand independently of the arena.
 */

import { drawCandidates, shuffleSheetTwice } from './assisted-culture.js'
import { deckWith } from './item-number.js'
import { playerOf, withPlayerHand } from './assisted-core.js'
import { playerSideOf } from './battle-cards.js'
import { unitCardAvailable } from './build-options.js'
import { builtName, gustavusSheetsOf } from './gustavus.js'
import { isUnit } from './item.js'
import type { UnitItem } from './item.js'
import { itemName } from './item.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { SheetName } from './sheet-name.js'
import type { AssistedActionRecord, GameState, Playerhand } from './state.js'

/** The cards of this kind and the most units each builds. */
export const FREE_UNIT_CARDS: ReadonlyMap<string, number> = new Map([
  ['Duty and Honor', 1],
  ['Nationalism', 2],
  ['Patriotism', 3],
])

const SHEET_NOUN: Readonly<Partial<Record<SheetName, string>>> = {
  INFANTRY: 'infantry',
  MOUNTED: 'mounted',
  ARTILLERY: 'artillery',
  AIRCRAFT: 'aircraft',
}

export interface FreeUnitsEffect {
  readonly drew: readonly { readonly itemId: string; readonly sheetName: SheetName }[]
}

/**
 * How many units the card builds at most and the unit decks to offer: the ones the player has unlocked (aircraft only with
 * Flight) that still have a card in the deck or on the discard pile to draw.
 */
export function freeUnitsChoiceOf(
  state: GameState,
  player: Playerhand,
  name: string,
): { readonly max: number; readonly sheets: readonly SheetName[] } {
  return { max: FREE_UNIT_CARDS.get(name) ?? 0, sheets: gustavusSheetsOf(player).filter((sheet) => unitCardAvailable(state, sheet)) }
}

/** Why the player cannot play the card now, or `undefined`: a battle must have started and the player must fight in it. */
export function freeUnitsBlock(state: GameState, player: Playerhand): string | undefined {
  if (state.battle === null) return 'Played in a battle, once it has started.'
  if (playerSideOf(state.battle, player.playerId) === null) return 'You are not fighting in this battle.'
  return undefined
}

/** Why the card cannot build anything now, or `undefined`: no unlocked unit deck has a card left in it or on its discard pile. */
export function freeUnitsDecksBlock(state: GameState, player: Playerhand): string | undefined {
  const sheets = gustavusSheetsOf(player)
  if (sheets.some((sheet) => unitCardAvailable(state, sheet))) return undefined
  return 'No unit cards are left in the decks or the discard piles, so there is nothing to build.'
}

export interface AppliedFreeUnits {
  readonly state: GameState
  readonly effect: FreeUnitsEffect
  readonly said: string
  readonly privateLines: readonly string[]
}

/** Draws one unit card per chosen deck into the hand, or says why not (then nothing has changed). */
export function applyFreeUnits(
  state: GameState,
  player: Playerhand,
  name: string,
  sheets: readonly string[] | undefined,
): Result<AppliedFreeUnits, string> {
  const max = FREE_UNIT_CARDS.get(name) ?? 0
  // Every unlocked deck is named in the errors; a deck with no card left is refused below, with its own message
  const allowed = gustavusSheetsOf(player)
  const nouns = allowed.map((sheet) => SHEET_NOUN[sheet]).join(', ')
  if (sheets === undefined || sheets.length === 0) return err(`Choose the unit type of at least one unit to build: ${nouns}.`)
  if (sheets.length > max) return err(`${name} builds ${max === 1 ? 'one unit' : `up to ${max} units`}, not ${sheets.length}.`)
  const chosen = sheets.filter((sheet): sheet is SheetName => (allowed as readonly string[]).includes(sheet))
  if (chosen.length !== sheets.length) return err(`Choose each unit from the decks you have unlocked: ${nouns}.`)

  let next = state
  const drew: { itemId: string; sheetName: SheetName }[] = []
  const built: UnitItem[] = []
  for (const sheetName of chosen) {
    const drawn = drawCandidates(next, sheetName, 1)
    const first = drawn.ok ? drawn.value.items[0] : undefined
    if (!drawn.ok || first === undefined || !isUnit(first)) {
      return err(`No ${SHEET_NOUN[sheetName]} unit cards are left in the deck or the discard pile.`)
    }
    const card: UnitItem = { ...first, ownerId: player.playerId, hidden: true }
    const holder = playerOf(drawn.value.state, player.playerId) ?? player
    next = withPlayerHand(drawn.value.state, { ...holder, items: [...holder.items, card] })
    drew.push({ itemId: card.id, sheetName })
    built.push(card)
  }

  return ok({
    state: next,
    effect: { drew },
    // A built unit is still hidden: the public line gives its type and item number, the player's own log the card
    said: `, building ${built.length === 1 ? 'a unit' : `${built.length} units`} for free (${built.map(builtName).join(', ')})`,
    privateLines: built.map((unit) => `${name}: you built ${itemName(unit)} item number #${unit.itemNumber}`),
  })
}

/** Why the cards cannot be taken back, or `undefined`: each must be free in the hand, never drawn for a battle or in an arena. */
export function freeUnitsUndoBlock(state: GameState, player: Playerhand, name: string, effect: FreeUnitsEffect): string | undefined {
  const fought = [state.battle, state.endedBattle?.battle ?? null].flatMap((battle) =>
    battle === null ? [] : [...battle.arena, ...battle.departedUnits].map((unit) => unit.unit.id),
  )
  // End battle also logs units that never reached the arena, then clears the hand without flipping their cards.
  const cleared = state.endedBattle?.clearedBattlehands?.find((hand) => hand.playerId === player.playerId)
  for (const drew of effect.drew) {
    const held = player.items.find((item) => item.id === drew.itemId)
    if (held === undefined) return `A unit card ${name} built is no longer in ${player.username}'s hand, so it cannot be undone.`
    // A built unit is hidden until it is revealed: a revealed one was drawn for a battle (or shown) and cannot be taken back
    if (!isUnit(held) || !held.hidden || held.inBattle || fought.includes(held.id) || cleared?.cardIds.includes(held.id) || player.battlehand.some((unit) => unit.id === held.id)) {
      return `A unit ${name} built has been drawn for a battle or revealed, so it cannot be undone.`
    }
  }
  return undefined
}

/**
 * The unit cards the plays in `records` drew into a hand (Duty and Honor, Nationalism, Patriotism, Gustavus Adolphus, Orville
 * Wright, Roaming Horde's barbarians) that a cancel rewind has put back in their decks: each gets a new item number, so a number the public line or the
 * holder's own log gave a drawn unit cannot be matched to a later public draw. Call before the decks are shuffled.
 */
export function renumberReturnedUnits(state: GameState, records: readonly AssistedActionRecord[]): GameState {
  const ids = new Set<string>()
  for (const record of records) {
    if (record.effect.kind !== 'playCard') continue
    for (const drew of [...(record.effect.freeUnits?.drew ?? []), ...(record.effect.gustavus?.drew ?? [])]) ids.add(drew.itemId)
    if (record.effect.drew !== undefined) ids.add(record.effect.drew.itemId)
    // The three barbarians Roaming Horde drew for its player are in the same case
    for (const id of record.effect.horde?.barbarianIds ?? []) ids.add(id)
  }
  // Only the cards that lie in the deck now (the rewind gave them back); one in a hand or on a discard pile keeps its number
  const back = state.items.filter((item) => ids.has(item.id) && item.ownerId === null)
  if (back.length === 0) return state
  const rest: GameState = { ...state, items: state.items.filter((item) => !back.includes(item)) }
  return { ...rest, ...deckWith(rest, back) }
}

/** Puts the built cards back in their decks and shuffles them. Call after `freeUnitsUndoBlock` found nothing. */
export function undoFreeUnits(state: GameState, player: Playerhand, effect: FreeUnitsEffect): GameState {
  const ids = new Set(effect.drew.map((drew) => drew.itemId))
  const cards = player.items.filter((item) => ids.has(item.id))
  let current: GameState = withPlayerHand(state, { ...player, items: player.items.filter((item) => !ids.has(item.id)) })
  // Back in the deck with a new item number, so the number in the public line cannot be matched to a later draw by someone else
  current = { ...current, ...deckWith(current, cards) }
  for (const sheetName of new Set(effect.drew.map((drew) => drew.sheetName))) {
    current = shuffleSheetTwice(current, sheetName)
  }
  return current
}
