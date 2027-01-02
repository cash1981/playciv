/**
 * Founding a city and sending a scout's square to a city (assisted play, part 13).
 *
 * Both happen in the Start of Turn (base rulebook p. 13 and 26). A new city replaces the
 * scout that stood where it goes; a scout sends its square, and the icons on it, to one
 * city for the whole turn, the capital when it is not sent. The square counts for that city's
 * production, and its culture and resource icons are offered to that city's Devote to the Arts and
 * Harvest. Its trade and coin icons are not in the map data and stay by hand.
 */

import { movePieceUnchecked, placeUnchecked, removePiece } from './actions/board.js'
import { joinList } from './assisted-resources.js'
import { collectMapToken } from './actions/collect-token.js'
import { returnCollectedCard } from './actions/tile-tokens.js'
import { figureSpotIn } from './movement.js'
import { mapTokensOf } from './zheng-he.js'
import {
  blocked,
  lastLogId,
  placeBack,
  playerOf,
  rejected,
  withPlayerHand,
} from './assisted-core.js'
import type {
  AssignScoutPayload,
  AssistedActionDefinition,
  AssistedPayload,
  FoundCityPayload,
} from './assisted-core.js'
import { countLinesIn, freeAdvanceStatus, performAdvance, reverseAdvanceEffect } from './assisted-culture.js'
import { mapCellOf } from './blockade.js'
import { findBoardAsset, mapTop, remainingBoardAssetCount } from './board.js'
import type { BoardPiece } from './board.js'
import { squareLabel } from './build-options.js'
import { socialPolicySlots } from './social-policy-slots.js'
import { cityLimitOf, foundCityCheck, foundingFiguresOf, ownCityPieces } from './city-founding.js'
import { cityProductionsOf } from './city-production.js'
import { err, ok } from './result.js'
import { appendLog } from './log.js'
import { SOT_PHASE_REASON, capitalOf, gathersForCity, openStartOfTurn, ownCityCentreKeys, scoutAssignmentsOf, scoutDestinationsOf } from './sot.js'
import type { GameState, Playerhand, ScoutView } from './state.js'
import { terrainAt } from './terrain.js'

const foundPayloadOf = (payload: AssistedPayload | undefined): FoundCityPayload | undefined =>
  payload !== undefined && 'figurePieceId' in payload && typeof payload.figurePieceId === 'string'
    ? { figurePieceId: payload.figurePieceId }
    : undefined

const assignPayloadOf = (payload: AssistedPayload | undefined): AssignScoutPayload | undefined =>
  payload !== undefined &&
  'scoutPieceId' in payload &&
  typeof payload.scoutPieceId === 'string' &&
  (payload.cityPieceId === null || typeof payload.cityPieceId === 'string')
    ? { scoutPieceId: payload.scoutPieceId, cityPieceId: payload.cityPieceId }
    : undefined

/** The figures that gather a square for a city: scouts, and the English armies (civilization sheet). */
export function gatheringFiguresOf(state: GameState, player: Playerhand): readonly BoardPiece[] {
  return state.board.pieces.filter((piece) => gathersForCity(player, piece) && mapCellOf(state.board, piece) !== null)
}

// ---------------------------------------------------------------------------
// Found a city
// ---------------------------------------------------------------------------

export const ROMANS = 'Romans'
const CITY_STATE_CULTURE = 3

/**
 * Why the free advance that comes with every Roman city is stopped now (a card choice waiting, a hand over
 * its size, an empty deck), or `undefined`. The city waits for it, so the game never founds one without
 * the advance it owes; at the end of the track there is nothing to advance and nothing stops the city.
 */
function romansAdvanceStop(state: GameState, player: Playerhand): string | undefined {
  if (player.civilization?.name !== ROMANS) return undefined
  const status = freeAdvanceStatus(state, player)
  return status.kind === 'blocked' ? `The Romans advance one space for free with every city, and that is stopped now: ${status.reason}` : undefined
}

export const foundCity: AssistedActionDefinition = {
  kind: 'foundCity',
  techName: null,
  label: 'Found a city',
  button: false,
  usageKey: null,
  phase: 'SOT',
  group: 'Cities',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (openStartOfTurn(state, player) === undefined) return blocked('wrong-phase', SOT_PHASE_REASON)
    if (foundingFiguresOf(state, player).length === 0) {
      return blocked('unavailable', 'You have no scout on the map to found a city with.')
    }
    return { status: 'ready', reason: 'A scout that stands where the city goes is spent on it.' }
  },

  apply(state, player, context) {
    const fail = (reason: string) => err(rejected('foundCity', blocked('unavailable', reason)))
    const payload = foundPayloadOf(context.payload)
    if (payload === undefined) return fail('Choose the scout that stands where the city goes.')
    if (openStartOfTurn(state, player) === undefined) {
      return err(rejected('foundCity', blocked('wrong-phase', SOT_PHASE_REASON)))
    }
    const figure = foundingFiguresOf(state, player).find((candidate) => candidate.id === payload.figurePieceId)
    if (figure === undefined) return fail('That figure is not yours, or it is not on the map.')
    const check = foundCityCheck(state, player, figure)
    if (!check.ok || check.cell === null) return fail(check.reasons.join(' '))
    const stopped = romansAdvanceStop(state, player)
    if (stopped !== undefined) return fail(stopped)
    const { cell, square } = check

    const colour = player.color?.toLowerCase()
    const assetId = colour === undefined ? undefined : `cities/${colour}city2`
    const asset = assetId === undefined ? undefined : findBoardAsset(assetId)
    if (assetId === undefined || asset === undefined) return fail('You have no city marker to place.')
    // The palette does not limit city markers; the number of cities is what limits them
    if ((remainingBoardAssetCount(asset, state.board.pieces, state.numOfPlayers) ?? Infinity) <= 0) {
      return fail('All your city markers are on the board.')
    }
    const at = context.at === undefined ? {} : { at: context.at }

    // The figure is spent
    const removedFigure = removePiece(state, { playerId: player.playerId, pieceId: figure.id, ...at })
    const figureEntry = removedFigure.ok ? removedFigure.value.board.history.at(-1) : undefined
    if (!removedFigure.ok || figureEntry === undefined) return fail('The scout could not be taken off the map.')
    let working = removedFigure.value

    // A city-state on the square is destroyed (W&W p. 9): +3 culture
    const cityState = working.board.pieces.find((piece) => {
      const where = piece.category === 'citystate' ? mapCellOf(working.board, piece) : null
      return where !== null && where.column === cell.column && where.row === cell.row
    })
    let destroyed: { readonly piece: BoardPiece; readonly historyId: string } | null = null
    if (cityState !== undefined) {
      const removed = removePiece(working, { playerId: player.playerId, pieceId: cityState.id, ...at })
      const entry = removed.ok ? removed.value.board.history.at(-1) : undefined
      if (!removed.ok || entry === undefined) return fail('The city-state could not be taken off the map.')
      working = removed.value
      destroyed = { piece: cityState, historyId: entry.id }
    }
    // House rule "City next to city state" (issue #477): those around the new city are disbanded too, 3 culture each
    const disbanded: { readonly piece: BoardPiece; readonly historyId: string; readonly square: string }[] = []
    for (const next of check.cityStates) {
      const piece = working.board.pieces.find((candidate) => candidate.id === next.pieceId)
      if (piece === undefined) continue
      const removed = removePiece(working, { playerId: player.playerId, pieceId: piece.id, ...at })
      const entry = removed.ok ? removed.value.board.history.at(-1) : undefined
      if (!removed.ok || entry === undefined) return fail('The city-state could not be taken off the map.')
      working = removed.value
      disbanded.push({ piece, historyId: entry.id, square: next.square })
    }

    // The city marker, unwalled side up, in the middle of the square
    const centreX = (cell.column + 0.5) * state.board.squareSize
    const centreY = mapTop(state.board) + (cell.row + 0.5) * state.board.squareSize
    const placed = placeUnchecked(working, {
      playerId: player.playerId,
      assetId,
      x: Math.round(centreX - asset.width / 2),
      y: Math.round(centreY - asset.height / 2),
      ...at,
    })
    const cityEntry = placed?.board.history.at(-1)
    if (placed === undefined || cityEntry === undefined || cityEntry.change.kind !== 'place') {
      return fail('The city could not be placed.')
    }
    const cityPiece = cityEntry.change.piece
    working = placed

    const culture = CITY_STATE_CULTURE * ((destroyed === null ? 0 : 1) + disbanded.length)
    if (culture > 0) {
      const holder = playerOf(working, player.playerId) ?? player
      working = withPlayerHand(working, { ...holder, stats: { ...holder.stats, culture: holder.stats.culture + culture } })
    }

    // The Zulu explore the huts next to the city at once (civilization card): each token goes to their area and its card to the hand
    const explored: string[] = []
    const huts: { readonly historyId: string; readonly pieceId: string; readonly from: { readonly x: number; readonly y: number }; readonly itemId: string }[] = []
    for (const token of mapTokensOf(working.board)) {
      if (token.sheet !== 'HUTS' || !check.zuluHuts.includes(squareLabel(token.cell))) continue
      // A Start of Turn city, so a figure from Friendly Barbarians may still move this turn (unofficial ruling 404)
      const next = collectMapToken(working, player.playerId, token, { at: context.at, chineseCulture: false, figureMovesAtOnce: true })
      const collection = next?.tokenCollections?.at(-1)
      if (next === undefined || collection === undefined) continue
      working = next
      huts.push({ historyId: collection.historyId, pieceId: token.piece.id, from: { x: token.piece.x, y: token.piece.y }, itemId: collection.itemId })
      explored.push(squareLabel(token.cell))
    }
    // Only the huts that were collected are said to be: the others (no card left in the deck) stay on the map
    const stayed = check.zuluHuts.filter((label) => !explored.includes(label))
    const hutText =
      check.zuluHuts.length === 0
        ? ''
        : (explored.length === 0 ? '' : `, exploring the ${explored.length === 1 ? 'hut' : 'huts'} at ${joinList(explored)} at once`) +
          (stayed.length === 0 ? '' : `${explored.length === 0 ? ', but' : '; and'} the ${stayed.length === 1 ? 'hut' : 'huts'} at ${joinList(stayed)} ${stayed.length === 1 ? 'stays' : 'stay'} on the map (no hut card could be drawn)`)

    // The new city counts towards the number of social policies a civilization may adopt
    const holder = playerOf(working, player.playerId) ?? player
    const policyNote = socialPolicySlots(working, holder).free > 0 ? ', and may now adopt another social policy' : ''
    const withFigure = figure.assetId.endsWith('army') ? 'an army' : 'a scout'
    const lineIds = [figureEntry.id, cityEntry.id, destroyed?.historyId, ...disbanded.map((one) => one.historyId), ...huts.map((hut) => hut.historyId)]
    const cityStateText =
      culture === 0
        ? ''
        : (destroyed === null ? '' : ', destroying the city-state there') +
          (disbanded.length === 0
            ? ''
            : `${destroyed === null ? ',' : ' and'} disbanding the ${disbanded.length === 1 ? 'city-state' : 'city-states'} on ${joinList(disbanded.map((one) => one.square))}`) +
          ` (+${culture} (${holder.stats.culture}) culture)`
    const founded = appendLog(working, {
      username: player.username,
      playerId: player.playerId,
      publicLog:
        `${player.username} founded a city on ${square} with ${withFigure}` +
        cityStateText +
        hutText +
        policyNote,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    const logId = lastLogId(founded)
    let result = countLinesIn(founded, lineIds)

    // The Romans advance one space for free each time they build a city (civilization sheet)
    let advance = null as ReturnType<typeof performAdvance> | null
    if (player.civilization?.name === ROMANS) {
      const holder = playerOf(result, player.playerId) ?? player
      const status = freeAdvanceStatus(result, holder)
      if (status.kind === 'ok') {
        const taken = performAdvance(result, holder, { requestId: context.requestId, at: context.at }, { free: true, tagLog: false })
        if (!taken.ok) return taken
        advance = taken
        result = taken.value.state
      }
      // `blocked` was refused before the city was placed, and `nothing` (the end of the track) loses nothing
    }

    return ok({
      state: result,
      effect: {
        kind: 'foundCity',
        figure,
        figureHistoryId: figureEntry.id,
        cityPieceId: cityPiece.id,
        position: { x: cityPiece.x, y: cityPiece.y },
        historyId: cityEntry.id,
        square: { column: cell.column, row: cell.row, label: square },
        cityState: destroyed,
        ...(disbanded.length === 0 ? {} : { disbanded: disbanded.map(({ piece, historyId }) => ({ piece, historyId })) }),
        culture,
        ...(huts.length === 0 ? {} : { huts }),
        advance: advance !== null && advance.ok ? advance.value.effect : null,
      },
      logId,
    })
  },

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'foundCity') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const blockedBy = (reason: string) => err({ kind: 'ASSISTED_UNDO_BLOCKED' as const, logId: record.logId, reason })
    const city = state.board.pieces.find((piece) => piece.id === effect.cityPieceId)
    if (city === undefined) return blockedBy(`The city on ${effect.square.label} is no longer on the board.`)
    if (city.x !== effect.position.x || city.y !== effect.position.y) {
      return blockedBy(`The city on ${effect.square.label} has been moved. Move it back first.`)
    }
    if (state.board.pieces.some((piece) => piece.id === effect.figure.id)) {
      return blockedBy('The scout is on the board again, so the city cannot be undone.')
    }
    // Something was done with the city after it was founded (a build, a Devote, a harvest): that goes first
    const later = state.assistedActions.find(
      (other) =>
        other.status === 'applied' &&
        other.id !== record.id &&
        other.kind !== 'assignScout' &&
        (('cityPieceId' in other.effect && other.effect.cityPieceId === effect.cityPieceId) ||
          (other.effect.kind === 'playCard' &&
            other.effect.garcia?.cities.some((city) => city.cityPieceId === effect.cityPieceId))),
    )
    if (later !== undefined) {
      return blockedBy(`The city on ${effect.square.label} was used after it was founded (${later.kind}). Undo that first.`)
    }
    if (player.stats.culture < effect.culture) {
      return blockedBy(
        `Only ${player.stats.culture} culture is left, so the ${effect.culture} culture from the ${effect.disbanded === undefined ? `city-state on ${effect.square.label}` : `city-states taken for the city on ${effect.square.label}`} cannot be taken back. It has been spent, or the counter was changed by hand.`,
      )
    }

    let working = state
    let current = player
    // A figure that was put next to the city goes back onto its square, as it stood when the city was founded; one that has left
    // the square it was put on travelled by Movement and stays where it is
    const returned: string[] = []
    for (const move of [...(effect.placed ?? [])].reverse()) {
      const piece = working.board.pieces.find((candidate) => candidate.id === move.pieceId)
      const stands = piece === undefined ? null : mapCellOf(working.board, piece)
      if (piece === undefined || stands === null || stands.column !== move.column || stands.row !== move.row) continue
      // It travelled since (and came back), this turn or in an earlier one: the placement cleared its movement, so any is later
      if (piece.movement !== undefined) continue
      const [x, y] = figureSpotIn(working.board, effect.square, piece)
      const moved = movePieceUnchecked(working, {
        playerId: player.playerId,
        pieceId: piece.id,
        x,
        y,
        snap: false,
        ...(at === null ? {} : { at }),
      })
      if (moved === undefined) return blockedBy(`${piece.label} could not be put back on ${effect.square.label}.`)
      working = moved
      returned.push(piece.label)
    }
    // The huts the Zulu explored go back first: the token to its square, the card out of the hand
    for (const hut of [...(effect.huts ?? [])].reverse()) {
      const collection = working.tokenCollections?.find((candidate) => candidate.historyId === hut.historyId)
      // A board Undo may already have put it back
      if (collection === undefined) continue
      const returned = returnCollectedCard(working, collection)
      if (returned === undefined) return blockedBy(`The hut card from ${collection.square} has left the hand, so the city cannot be undone.`)
      const moved = movePieceUnchecked(returned, {
        playerId: player.playerId,
        pieceId: hut.pieceId,
        x: hut.from.x,
        y: hut.from.y,
        snap: false,
        ...(at === null ? {} : { at }),
      })
      if (moved === undefined) return blockedBy(`The hut token of ${collection.square} could not be put back.`)
      working = moved
      current = playerOf(working, player.playerId) ?? player
    }
    // The free advance goes first: it can refuse (the marker has moved on)
    if (effect.advance !== null) {
      const reversed = reverseAdvanceEffect(working, current, record, effect.advance, at)
      if (!reversed.ok) return reversed
      working = reversed.value.state
      current = playerOf(working, player.playerId) ?? player
    }
    const removed = removePiece(working, { playerId: player.playerId, pieceId: effect.cityPieceId, ...(at === null ? {} : { at }) })
    if (!removed.ok) return blockedBy('The city could not be taken off the board.')
    working = removed.value
    if (effect.cityState !== null) working = placeBack(working, current, effect.cityState.piece, at)
    for (const one of effect.disbanded ?? []) working = placeBack(working, current, one.piece, at)
    working = placeBack(working, current, effect.figure, at)
    const back = playerOf(working, player.playerId) ?? current
    working = withPlayerHand(working, {
      ...back,
      stats: { ...back.stats, culture: Math.max(0, back.stats.culture - effect.culture) },
    })
    return ok({
      state: working,
      text:
        `${player.username}'s city on ${effect.square.label} was undone: the scout is back` +
        (effect.cityState === null && effect.disbanded === undefined
          ? ''
          : (effect.cityState === null ? 0 : 1) + (effect.disbanded?.length ?? 0) === 1
            ? ' and the city-state stands again'
            : ' and the city-states stand again') +
        (returned.length === 0 ? '' : `, and ${returned.join(' and ')} went back to ${effect.square.label}`) +
        (effect.advance === null ? '' : ', and the free advance was taken back') +
        (effect.culture > 0 ? `, ${effect.culture} (${playerOf(working, player.playerId)?.stats.culture ?? 0}) culture removed` : ''),
    })
  },
}

// ---------------------------------------------------------------------------
// Send a scout's square to a city
// ---------------------------------------------------------------------------

export const assignScout: AssistedActionDefinition = {
  kind: 'assignScout',
  techName: null,
  label: 'Send a scout’s square to a city',
  button: false,
  usageKey: null,
  phase: 'SOT',
  group: 'Scouts',

  availability(state, playerId) {
    const player = playerOf(state, playerId)
    if (player === undefined) return blocked('unavailable', 'You are not a player in this game.')
    if (openStartOfTurn(state, player) === undefined) return blocked('wrong-phase', SOT_PHASE_REASON)
    if (gatheringFiguresOf(state, player).length === 0) return blocked('unavailable', 'You have no scout on the map.')
    if (ownCityPieces(state, player).length === 0) return blocked('unavailable', 'You have no city on the map to send a square to.')
    return { status: 'ready', reason: 'Choose the city each scout sends its square to this turn. A scout you do not send goes to your capital.' }
  },

  apply(state, player, context) {
    const fail = (reason: string) => err(rejected('assignScout', blocked('unavailable', reason)))
    const payload = assignPayloadOf(context.payload)
    if (payload === undefined) return fail('Choose the scout and the city.')
    if (openStartOfTurn(state, player) === undefined) {
      return err(rejected('assignScout', blocked('wrong-phase', SOT_PHASE_REASON)))
    }
    const scout = gatheringFiguresOf(state, player).find((candidate) => candidate.id === payload.scoutPieceId)
    if (scout === undefined) return fail('That figure is not one of your scouts on the map.')
    const cell = mapCellOf(state.board, scout)
    if (cell === null) return fail('That scout is not on the map.')
    let cityLabel: string | null = null
    if (payload.cityPieceId !== null) {
      const city = cityProductionsOf(state, player).find((candidate) => candidate.pieceId === payload.cityPieceId)
      if (city === undefined) return fail('That is not one of your cities on the map.')
      cityLabel = city.label
    }
    const square = squareLabel(cell)
    const figure = scout.assetId.endsWith('army') ? 'army' : 'scout'
    // A city centre is never sent (human, #319)
    if (payload.cityPieceId !== null && ownCityCentreKeys(state, player).has(`${cell.column}:${cell.row}`)) {
      return fail(`${square} is the centre of your city, and ${figure === 'army' ? 'an army' : 'a scout'} there sends no square.`)
    }
    // A square goes to one city only (human, #319)
    const other = scoutAssignmentsOf(state, player).find(
      (assignment) => assignment.scoutPieceId !== scout.id && assignment.column === cell.column && assignment.row === cell.row,
    )
    if (payload.cityPieceId !== null && other !== undefined) {
      const to = cityProductionsOf(state, player).find((candidate) => candidate.pieceId === other.cityPieceId)?.label ?? 'a city'
      return fail(`Another scout already sends ${square} to ${to}. A square goes to one city only.`)
    }
    const logged = appendLog(state, {
      username: player.username,
      playerId: player.playerId,
      publicLog:
        cityLabel === null
          ? capitalOf(state, player) === undefined || figure === 'army'
            ? `${player.username} stopped sending the square of the ${figure} on ${square} to a city`
            : `${player.username} sent the square of the scout on ${square} back to the capital`
          : `${player.username} sent the square of the ${figure} on ${square} to ${cityLabel}`,
      privateLog: '',
      createdAt: context.at ?? null,
      assistedActionId: context.requestId,
    })
    return ok({
      state: logged,
      effect: {
        kind: 'assignScout',
        scoutPieceId: scout.id,
        cityPieceId: payload.cityPieceId,
        column: cell.column,
        row: cell.row,
        square,
        cityLabel,
      },
      logId: lastLogId(logged),
    })
  },

  // The assignment is read from the records, so undoing the record is all there is to it
  reverse(state, player, record) {
    const effect = record.effect
    if (effect.kind !== 'assignScout') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    return ok({
      state,
      text:
        effect.cityLabel === null
          ? `${player.username}'s change for the scout on ${effect.square} was undone`
          : `${player.username}'s sending of the scout's square on ${effect.square} to ${effect.cityLabel} was undone`,
    })
  },
}

// ---------------------------------------------------------------------------
// The scouts as the Start of Turn tab shows them
// ---------------------------------------------------------------------------

/** Every figure of the viewer that can found a city or send its square, with the answer for each. */
export function scoutViewsOf(state: GameState, player: Playerhand): readonly ScoutView[] {
  const destinations = new Map(scoutDestinationsOf(state, player).map((assignment) => [assignment.scoutPieceId, assignment]))
  const founding = new Set(foundingFiguresOf(state, player).map((piece) => piece.id))
  const gathering = new Set(gatheringFiguresOf(state, player).map((piece) => piece.id))
  const stopped = romansAdvanceStop(state, player)
  const centres = ownCityCentreKeys(state, player)
  const figures = state.board.pieces.filter((piece) => founding.has(piece.id) || gathering.has(piece.id))
  return figures.flatMap((piece): readonly ScoutView[] => {
    const cell = mapCellOf(state.board, piece)
    if (cell === null) return []
    const check = foundCityCheck(state, player, piece)
    return [
      {
        pieceId: piece.id,
        square: squareLabel(cell),
        terrain: terrainAt(
          state.board,
          (cell.column + 0.5) * state.board.squareSize,
          mapTop(state.board) + (cell.row + 0.5) * state.board.squareSize,
        ),
        figure: piece.assetId.endsWith('army') ? 'army' : 'scout',
        assignedTo: destinations.get(piece.id)?.cityPieceId ?? null,
        assignedByDefault: destinations.get(piece.id)?.chosen === false,
        canSend: gathering.has(piece.id) && !centres.has(`${cell.column}:${cell.row}`),
        found: {
          ok: founding.has(piece.id) && check.ok && stopped === undefined,
          reasons: founding.has(piece.id)
            ? [...check.reasons, ...(stopped === undefined ? [] : [stopped])]
            : ['Only a scout can found a city (an army can under the Republic).'],
          zuluHuts: check.zuluHuts,
          ...(check.cityStates.length === 0 ? {} : { cityStates: check.cityStates.map((one) => one.square) }),
        },
      },
    ]
  })
}

/** Cities left to found: the limit minus the cities there are. */
export const cityLimitView = (state: GameState, player: Playerhand): { readonly have: number; readonly max: number } => ({
  have: ownCityPieces(state, player).length,
  max: cityLimitOf(player),
})

export const CITY_ACTIONS: readonly AssistedActionDefinition[] = [foundCity, assignScout]
