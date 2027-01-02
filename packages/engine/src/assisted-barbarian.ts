/**
 * The Friendly Barbarian hut (issue #411). Drawing it from a hut token makes an offer (`barbarianOffers`): the player takes
 * a free unit card of any type they have unlocked, or a free army or scout placed on the square where the hut lay. A figure
 * needs room under the stacking limit there, a figure left in the supply and no other player's army on the square; without
 * room the player takes a unit. The hut card is discarded and its token removed when it is drawn (`actions/village-reward.ts`).
 * A figure taken in the turn the hut was found cannot move until the next turn (`lockedTurn`); movement cards may move it.
 *
 * The answer is an assisted action with an undo: a unit card goes back to its deck, a placed figure is removed, and the offer
 * opens again.
 */

import { blocked, lastLogId, playerOf, rejected, techBlock, withPlayerHand } from './assisted-core.js'
import type { AssistedActionDefinition, AssistedPayload } from './assisted-core.js'
import { drawCandidates, shuffleSheetTwice } from './assisted-culture.js'
import { cityCenterCells, mapCellOf } from './blockade.js'
import { figureSpotIn, figureBelongsTo, occupancyOf } from './movement.js'
import { deckWith } from './item-number.js'
import { UNIT_TYPES } from './build-item.js'
import type { UnitType } from './build-item.js'
import { figureAssetIdOf, unitCardAvailable, unitSheetOf } from './build-options.js'
import { findBoardAsset, remainingBoardAssetCount } from './board.js'
import { stackingLimitOf } from './great-person-effects.js'
import type { Item } from './item.js'
import { appendLog, itemNumberText, numberedItemName } from './log.js'
import { err, ok } from './result.js'
import { SHEET_LABEL } from './sheet-name.js'
import type { BarbarianChoiceView, BarbarianOffer, BarbarianOfferView, GameState, Playerhand } from './state.js'
import { placeUnchecked, removePiece } from './actions/board.js'
import { turnStatus } from './turn.js'

const KIND = 'claimBarbarian' as const
const FIGURES = ['army', 'scout'] as const
type Figure = (typeof FIGURES)[number]
type Choice = Figure | UnitType | 'none'

const isChoice = (value: unknown): value is Choice =>
  typeof value === 'string' && ([...FIGURES, ...UNIT_TYPES, 'none'] as readonly string[]).includes(value)

const payloadOf = (payload: AssistedPayload | undefined): { offerId: string; choice: Choice } | undefined =>
  payload !== undefined && 'offerId' in payload && typeof payload.offerId === 'string' && 'choice' in payload && isChoice(payload.choice)
    ? { offerId: payload.offerId, choice: payload.choice }
    : undefined

export const withBarbarianOffers = (state: GameState, offers: readonly BarbarianOffer[]): GameState => ({ ...state, barbarianOffers: offers })

/** Why the free unit of this type cannot be taken now, or `null`. */
function unitBlock(state: GameState, player: Playerhand, unitType: UnitType): string | null {
  if (unitType === 'aircraft') {
    const flight = techBlock(player, 'Flight')
    if (flight !== undefined) return `Aircraft units need Flight. ${flight.reason}`
  }
  return unitCardAvailable(state, unitSheetOf(unitType)) ? null : `No ${unitType} unit cards are left in the deck or the discard pile.`
}

/** Why a free army or scout cannot be put on the square now, or `null`: stacking limit, supply and other players' armies. */
function figureBlock(state: GameState, player: Playerhand, offer: BarbarianOffer, figure: Figure): string | null {
  const colour = player.color?.toLowerCase()
  const asset = colour === undefined ? undefined : findBoardAsset(figureAssetIdOf(colour, figure))
  if (asset === undefined) return 'You have no colour yet, so there is no figure to place.'
  if ((remainingBoardAssetCount(asset, state.board.pieces, state.numOfPlayers) ?? 1) <= 0) return `No ${figure} is left in your supply.`
  // Nobody stands on the centre of a city or metropolis (`actions/board.ts`): a hut inside one offers units only
  const inCity = state.board.pieces.some(
    (piece) => piece.category === 'city' && cityCenterCells(state.board, piece)?.some((cell) => cell.column === offer.column && cell.row === offer.row) === true,
  )
  if (inCity) return `${offer.square} is the centre of a city: take a unit instead.`
  const occupancy = occupancyOf(state.board, player)
  const key = `${offer.column},${offer.row}`
  if (occupancy.foreignArmies.has(key)) return `Another player's army stands on ${offer.square}.`
  const limit = Math.max(1, stackingLimitOf(state, player))
  if ((occupancy.own.get(key) ?? 0) >= limit) return `${offer.square} is full: your stacking limit is ${limit}. Take a unit instead.`
  return null
}

const LABELS: Readonly<Record<Choice, string>> = {
  army: 'A free army on the square',
  scout: 'A free scout on the square',
  infantry: 'A free infantry unit',
  artillery: 'A free artillery unit',
  mounted: 'A free mounted unit',
  aircraft: 'A free aircraft unit',
  none: 'No thanks',
}

function choicesOf(state: GameState, player: Playerhand, offer: BarbarianOffer): readonly BarbarianChoiceView[] {
  return [
    ...FIGURES.map((figure) => ({ choice: figure, label: LABELS[figure], blocked: figureBlock(state, player, offer, figure) })),
    ...UNIT_TYPES.map((unitType) => ({ choice: unitType, label: LABELS[unitType], blocked: unitBlock(state, player, unitType) })),
    { choice: 'none' as const, label: LABELS.none, blocked: null },
  ]
}

/** The viewer's own open offers, each with every answer and why it is stopped. Nothing for an opponent. */
export function barbarianOfferViewsOf(state: GameState, player: Playerhand): readonly BarbarianOfferView[] {
  return (state.barbarianOffers ?? [])
    .filter((offer) => offer.playerId === player.playerId)
    .map((offer) => ({ id: offer.id, square: offer.square, choices: choicesOf(state, player, offer) }))
}

const claimBarbarian: AssistedActionDefinition = {
  kind: KIND,
  techName: null,
  label: 'Friendly Barbarian',
  // It answers an offer the viewer already has: not a button of the action list
  button: false,
  usageKey: null,
  phase: 'ANY',
  group: 'Huts',

  availability(state, playerId) {
    if (playerOf(state, playerId) === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (!(state.barbarianOffers ?? []).some((offer) => offer.playerId === playerId)) return blocked('unavailable', 'You have no Friendly Barbarian to answer.')
    return { status: 'ready', reason: 'Take a free unit, or a free army or scout where the hut was.' }
  },

  apply(state, player, context) {
    const fail = (reason: string) => err(rejected(KIND, blocked('unavailable', reason)))
    const payload = payloadOf(context.payload)
    if (payload === undefined) return fail('Choose the Friendly Barbarian offer and what to take.')
    const offer = (state.barbarianOffers ?? []).find((candidate) => candidate.id === payload.offerId)
    if (offer === undefined) return fail('That Friendly Barbarian offer is not open.')
    if (offer.playerId !== player.playerId) return fail('That Friendly Barbarian offer is not yours.')
    const open = withBarbarianOffers(state, (state.barbarianOffers ?? []).filter((candidate) => candidate.id !== offer.id))
    const announce = (base: GameState, text: string): GameState =>
      appendLog(base, { username: player.username, playerId: player.playerId, publicLog: text, privateLog: '', createdAt: context.at ?? null, assistedActionId: context.requestId })

    if (payload.choice === 'none') {
      const logged = announce(open, `${player.username} declined the Friendly Barbarians found on ${offer.square}`)
      return ok({ state: logged, effect: { kind: 'barbarianClaim', offer, unit: null, figure: null }, logId: lastLogId(logged) })
    }

    if ((FIGURES as readonly string[]).includes(payload.choice)) {
      const figure = payload.choice as Figure
      const reason = figureBlock(state, player, offer, figure)
      if (reason !== null) return fail(reason)
      const asset = findBoardAsset(figureAssetIdOf((player.color ?? '').toLowerCase(), figure))
      if (asset === undefined) return fail('That figure has no artwork.')
      const [x, y] = figureSpotIn(open.board, { column: offer.column, row: offer.row }, { id: '', width: asset.width, height: asset.height })
      const placed = placeUnchecked(open, { playerId: player.playerId, assetId: asset.id, x, y, ...(context.at === undefined ? {} : { at: context.at }) })
      const entry = placed?.board.history.at(-1)
      if (placed === undefined || entry === undefined || entry.change.kind !== 'place') return fail(`The ${figure} could not be placed on ${offer.square}.`)
      const turn = turnStatus(placed).currentTurn
      const pieceId = entry.change.piece.id
      const standing = offer.lockedTurn !== turn ? placed : {
        ...placed,
        board: {
          ...placed.board,
          pieces: placed.board.pieces.map((piece) =>
            piece.id === pieceId ? { ...piece, movement: { turn, used: 0, locked: true, reason: 'barbarian' as const } } : piece),
        },
      }
      const logged = announce(standing, `${player.username} took a free ${figure} from the Friendly Barbarians found on ${offer.square} and placed it there`)
      return ok({ state: logged, effect: { kind: 'barbarianClaim', offer, unit: null, figure: { kind: figure, pieceId: entry.change.piece.id, historyId: entry.id } }, logId: lastLogId(logged) })
    }

    const unitType = payload.choice as UnitType
    const reason = unitBlock(state, player, unitType)
    if (reason !== null) return fail(reason)
    const sheetName = unitSheetOf(unitType)
    const drawn = drawCandidates(open, sheetName, 1)
    const first = drawn.ok ? drawn.value.items[0] : undefined
    if (!drawn.ok || first === undefined) return fail(`No ${unitType} unit cards are left in the deck or the discard pile.`)
    const card: Item = { ...first, ownerId: player.playerId, hidden: true }
    const holder = playerOf(drawn.value.state, player.playerId) ?? player
    const holding = withPlayerHand(drawn.value.state, { ...holder, items: [...holder.items, card] })
    // The public line names the type only; the card is in a private line, as for a unit build
    const logged = announce(holding, `${player.username} took a free ${unitType} unit from the Friendly Barbarians found on ${offer.square} (${itemNumberText(state.logSecret, player, card)})`)
    const withPrivate = appendLog(logged, {
      username: player.username,
      playerId: player.playerId,
      privateLog: `${player.username} drew ${numberedItemName(state.logSecret, player, card)} (${SHEET_LABEL[sheetName]}) from the Friendly Barbarians`,
      createdAt: context.at ?? null,
    })
    return ok({ state: withPrivate, effect: { kind: 'barbarianClaim', offer, unit: { unitType, card: { itemId: card.id, sheetName } }, figure: null }, logId: lastLogId(logged) })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'barbarianClaim') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const refuse = (reason: string) => err({ kind: 'ASSISTED_UNDO_BLOCKED' as const, logId: record.logId, reason })
    let working = state
    if (effect.unit !== null) {
      const found = player.items.find((candidate) => candidate.id === effect.unit?.card.itemId)
      if (found === undefined) return refuse('The free unit card is no longer in your hand, so it cannot be undone.')
      // A fresh item number, as for the Military Tradition undo: the old one is in the public draw line
      const returned: GameState = {
        ...withPlayerHand(state, { ...player, items: player.items.filter((candidate) => candidate.id !== found.id) }),
        ...deckWith(state, [found]),
      }
      working = shuffleSheetTwice(returned, effect.unit.card.sheetName)
    }
    if (effect.figure !== null) {
      const piece = state.board.pieces.find((candidate) => candidate.id === effect.figure?.pieceId)
      const cell = piece === undefined ? null : mapCellOf(state.board, piece)
      if (piece === undefined || cell === null || cell.column !== effect.offer.column || cell.row !== effect.offer.row || !figureBelongsTo(player, piece)) {
        return refuse(`The free ${effect.figure.kind} has moved from ${effect.offer.square} or is gone, so it cannot be undone.`)
      }
      const removed = removePiece(state, { playerId: player.playerId, pieceId: piece.id, ...(at === null ? {} : { at }) })
      if (!removed.ok) return refuse('The free figure could not be taken off the board.')
      working = removed.value
    }
    // The removal is a board entry of its own: the board Undo must not walk back past it and restore the figure
    if (effect.figure !== null) working = { ...working, board: { ...working.board, redo: [], undoFloor: working.board.history.length } }
    const offers = working.barbarianOffers ?? []
    if (!offers.some((candidate) => candidate.id === effect.offer.id)) working = withBarbarianOffers(working, [...offers, effect.offer])
    return ok({ state: working, text: `${player.username}'s choice for the Friendly Barbarians on ${effect.offer.square} was undone: the offer is open again` })
  },
}

export const BARBARIAN_ACTIONS: readonly AssistedActionDefinition[] = [claimBarbarian]
