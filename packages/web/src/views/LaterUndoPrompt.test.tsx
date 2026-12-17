// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { hasActionsPanel, resetPendingRequestIds } from './AssistedActions.js'
import type { Run } from './GameView.js'
import { LaterUndoPrompt } from './LaterUndoPrompt.js'

beforeEach(() => {
  vi.spyOn(api, 'availableTechs').mockResolvedValue([])
  resetPendingRequestIds()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const question = { eventId: 'cancel-1', by: 'donk', card: 'Bread and Circuses', action: 'cash played Mass Defection item number #101 (movement)' }
const viewWith = (laterUndo: typeof question | null, rev = 9): PlayerView =>
  ({
    rev,
    cancellations: { laterUndo, responseCards: [], techCancels: [] },
    you: { playerId: 'me', username: 'cash', cities: [], stats: { trade: 0 }, availableActions: [], pendingRewards: [], conquestOffers: [], techsChosen: [], pyramidPlacements: [] },
    activeTurn: null,
    opponents: [],
  }) as unknown as PlayerView

const calls: { options: unknown }[] = []
const run: Run = async (action, options) => {
  calls.push({ options })
  await action()
}
const renderPrompt = (view: PlayerView, props: { busy?: boolean } = {}) =>
  render(<LaterUndoPrompt gameId="game-1" view={view} busy={props.busy ?? false} readOnly={false} run={run} />)

describe('the question about what was played after a cancelled action', () => {
  beforeEach(() => {
    calls.length = 0
  })

  it('says who cancelled what, and offers undo and keep', () => {
    renderPrompt(viewWith(question))
    expect(screen.getByText(/donk cancelled .*Mass Defection item number #101 \(movement\).* with Bread and Circuses/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Undo everything after it' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Keep what was played' })).toBeTruthy()
    expect(screen.getByText('Playing something else without answering counts as keeping it.')).toBeTruthy()
  })

  it('shows nothing when no cancellation is waiting', () => {
    const { container } = renderPrompt(viewWith(null))
    expect(container.textContent).toBe('')
  })

  it('keeps with one press, as a request that is not play', () => {
    const answer = vi.spyOn(api, 'cancellationAnswer').mockResolvedValue(viewWith(null))
    renderPrompt(viewWith(question, 12))
    fireEvent.click(screen.getByRole('button', { name: 'Keep what was played' }))
    expect(answer).toHaveBeenCalledWith('game-1', false, 12, expect.any(String))
    expect(calls).toEqual([{ options: { playsOn: false } }])
  })

  it('undoes only after a confirmation', () => {
    const answer = vi.spyOn(api, 'cancellationAnswer').mockResolvedValue(viewWith(null))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    renderPrompt(viewWith(question, 12))
    fireEvent.click(screen.getByRole('button', { name: 'Undo everything after it' }))
    expect(answer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Undo everything after it' }))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(answer).toHaveBeenCalledWith('game-1', true, 12, expect.any(String))
  })

  it('disables the answers while busy', () => {
    renderPrompt(viewWith(question), { busy: true })
    expect((screen.getByRole('button', { name: 'Keep what was played' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('puts "Your actions" on the page for a viewer whose only reason is the question', () => {
    expect(hasActionsPanel(viewWith(question))).toBe(true)
    expect(hasActionsPanel(viewWith(null))).toBe(false)
  })
})
