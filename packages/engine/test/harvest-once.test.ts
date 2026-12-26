/**
 * A resource icon is harvested once a turn (human, 2026-12-26), except by the extra action of a Great Person or culture
 * card, and by Angkor Wat. The scene: America in the first slot (iron on A1, incense on C3), a red capital on B2.
 */

import { describe, expect, it } from 'vitest'

import { setWonderOwner } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { LOVELACE_NAME } from '../src/assisted-core.js'
import { cityActionsOf } from '../src/city-actions.js'
import { describeError } from '../src/errors.js'
import { iconLeftFor } from '../src/harvest-squares.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { toPlayerView } from '../src/state.js'
import type { AssistedActionKind, AssistedActionRecord, GameState } from '../src/state.js'

import { AT, me, put, sotTurn, withAmerica } from './sot-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1 } from './fixture.js'

const scene = (): GameState => put(withAmerica(sotTurn({ government: 'Feudalism' })), CASH1981, 'cities/redcapital2', 1, 1)
const management = (state: GameState): GameState => unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
const city = (state: GameState, assetId = 'cities/redcapital2'): string => state.board.pieces.find((piece) => piece.assetId === assetId)!.id

const act = (state: GameState, action: AssistedActionKind, requestId: string, cityPieceId: string, resource: string) =>
  performAssistedAction(state, { playerId: CASH1981, action, requestId, at: AT, payload: { cityPieceId, resource } as never })
const harvest = (state: GameState, resource: string, requestId = 'h-1', cityPieceId = city(state)) => act(state, 'harvest', requestId, cityPieceId, resource)

const choiceOf = (state: GameState, resource: string, assetId = 'cities/redcapital2') =>
  cityActionsOf(state, me(state)).find((entry) => entry.cityPieceId === city(state, assetId))?.harvest.choices.find((choice) => choice.resource === resource)

const withLovelace = (state: GameState): GameState => ({
  ...state,
  assistedActions: [...state.assistedActions, {
    id: 'lovelace', kind: 'playCard', playerId: CASH1981, turnNumber: 1, phase: 'CM', usageKey: null, at: null, logId: 'card',
    status: 'applied', effect: { kind: 'playCard', name: LOVELACE_NAME },
  } as unknown as AssistedActionRecord],
})

describe('a resource icon once a turn', () => {
  it('refuses the city what Feudalism already harvested, and shows it as taken', () => {
    const state = scene()
    const used = management(unwrap(act(state, 'feudalismHarvest', 'f-1', city(state), 'iron')))
    expect(choiceOf(used, 'iron')).toMatchObject({ available: false, unavailableReason: expect.stringContaining('Already harvested') })
    expect(describeError(unwrapErr(harvest(used, 'iron')))).toContain('Already harvested')
    expect(unwrap(harvest(used, 'incense')).assistedActions.at(-1)?.effect).toMatchObject({ resource: 'incense', squares: ['C3'] })
  })

  it('does not let a second city take the icon the first one took', () => {
    const state = management(put(scene(), CASH1981, 'cities/redcity2', 3, 3))
    const first = unwrap(harvest(state, 'incense'))
    expect(choiceOf(first, 'incense', 'cities/redcity2')?.available).toBe(false)
    expect(harvest(first, 'incense', 'h-2', city(first, 'cities/redcity2')).ok).toBe(false)
  })

  it('frees the icon again when the harvest is undone', () => {
    const state = management(put(scene(), CASH1981, 'cities/redcity2', 3, 3))
    const first = unwrap(harvest(state, 'incense'))
    const logId = first.log.find((entry) => entry.assistedActionId === 'h-1')!.id
    let undone = unwrap(initiateUndo(first, { logId, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) undone = unwrap(vote(undone, { logId, playerId, vote: true, at: AT }))
    expect(harvest(undone, 'incense', 'h-2', city(undone, 'cities/redcity2')).ok).toBe(true)
  })

  it('lets the extra action of Ada Lovelace take it again, after the city’s first action', () => {
    const state = scene()
    const used = withLovelace(management(unwrap(act(state, 'feudalismHarvest', 'f-1', city(state), 'iron'))))
    expect(harvest(used, 'iron').ok).toBe(false)
    const first = unwrap(harvest(used, 'incense'))
    expect(choiceOf(first, 'iron')?.available).toBe(true)
    const second = unwrap(harvest(first, 'iron', 'h-2'))
    expect(second.assistedActions.at(-1)).toMatchObject({ lovelaceCreditId: 'lovelace', effect: { again: true } })
    expect(second.log.at(-1)?.publicLog).toContain('again, with an extra city action from Ada Lovelace')
    // The card is spent: nothing takes the icon a third time
    expect(harvest(second, 'iron', 'h-3').ok).toBe(false)
  })

  it('lets Angkor Wat repeat its own city’s square, not one another city harvested', () => {
    const two = put(put(scene(), CASH1981, 'cities/redcity2', 3, 3), CASH1981, 'wonders/angkorwat', 8, 8)
    const wonder = two.board.pieces.at(-1)!
    const state = management(unwrap(setWonderOwner(two, { playerId: CASH1981, pieceId: wonder.id, ownerId: CASH1981 })))
    const other = unwrap(harvest(state, 'incense', 'h-0', city(state, 'cities/redcity2')))
    const first = unwrap(harvest(other, 'iron'))
    expect(act(first, 'angkorWatHarvest', 'a-1', city(first), 'incense').ok).toBe(false)
    expect(act(first, 'angkorWatHarvest', 'a-2', city(first), 'iron').ok).toBe(true)
  })

  it('keeps the icons from the other choices of the Feudalism list in view', () => {
    const state = scene()
    const view = toPlayerView(unwrap(act(state, 'feudalismHarvest', 'f-1', city(state), 'iron')), CASH1981).you?.startOfTurn?.feudalism
    expect(view?.cities[0]?.choices.find((choice) => choice.resource === 'iron')).toMatchObject({ available: false })
  })

  it('takes any square for a choice that covers several, as long as each harvest can have its own', () => {
    const state = scene()
    const after = (...squares: readonly (readonly string[])[]): GameState => ({
      ...state,
      assistedActions: squares.map((entry, index) => ({
        id: `r-${index}`, kind: 'harvest', playerId: CASH1981, turnNumber: 1, status: 'applied',
        effect: { kind: 'harvest', resource: 'wheat', squares: entry },
      }) as unknown as AssistedActionRecord),
    })
    const fits = (history: GameState, ...squares: string[]) => iconLeftFor(history, me(history), { resource: 'wheat', squares })
    expect(fits(after(['C4', 'D5']), 'D5')).toBe(true)
    expect(fits(after(['C4', 'D5'], ['D5']), 'C4')).toBe(false)
    expect(fits(after(['C4', 'D5']), 'C4', 'D5')).toBe(true)
    expect(fits(after(['C4', 'D5'], ['C4', 'D5']), 'C4', 'D5')).toBe(false)
  })

  it('lets a card’s extra action share an icon, whichever square it was free to take', () => {
    const harvested = (id: string, cityPieceId: string, squares: string[], lovelaceCreditId?: string) => ({
      id, kind: 'harvest', playerId: CASH1981, turnNumber: 1, phase: 'CM', usageKey: null, at: null, logId: id,
      status: 'applied', effect: { kind: 'harvest', cityPieceId, resource: 'wheat', squares },
      ...(lovelaceCreditId === undefined ? {} : { lovelaceCreditId }),
    } as unknown as AssistedActionRecord)
    const after = (...records: AssistedActionRecord[]): GameState => ({ ...scene(), assistedActions: records })
    const wheat = (state: GameState, squares: string[]) => iconLeftFor(state, me(state), { resource: 'wheat', squares, city: 'two' })

    // City one has two wheat squares and took one of them again with Ada Lovelace: D5 is left for city two
    expect(wheat(after(harvested('a', 'one', ['C4', 'D5']), harvested('b', 'one', ['C4', 'D5'], 'ada')), ['D5'])).toBe(true)
    // Without a card both harvests need an icon of their own
    expect(wheat(after(harvested('a', 'one', ['C4', 'D5']), harvested('b', 'one', ['C4', 'D5'])), ['D5'])).toBe(false)
    // The card's harvest shares nothing with a harvest made after it, which is no extra action
    expect(wheat(after(harvested('b', 'one', ['C4'], 'ada')), ['C4'])).toBe(false)
  })

  it('lets Angkor Wat repeat what its city took again with a card', () => {
    const record = (id: string, effect: object, lovelaceCreditId?: string) => ({
      id, kind: 'harvest', playerId: CASH1981, turnNumber: 1, phase: 'CM', usageKey: null, at: null, logId: id, status: 'applied', effect,
      ...(lovelaceCreditId === undefined ? {} : { lovelaceCreditId }),
    } as unknown as AssistedActionRecord)
    // Feudalism took the only iron, and city one took it again with Ada Lovelace
    const state: GameState = {
      ...scene(),
      assistedActions: [
        record('f', { kind: 'feudalismHarvest', resource: 'iron', squares: ['A1'] }),
        record('a', { kind: 'harvest', cityPieceId: 'one', resource: 'iron', squares: ['A1'] }, 'ada'),
      ],
    }
    const angkor = (cityPieceId: string) => iconLeftFor(state, me(state), { resource: 'iron', squares: ['A1'], city: cityPieceId, second: true })
    expect(angkor('one')).toBe(true)
    expect(angkor('two')).toBe(false)
  })
})
