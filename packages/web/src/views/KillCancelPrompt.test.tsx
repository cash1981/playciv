// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import type { Run } from './GameView.js'
import { KillCancelPrompt } from './KillCancelPrompt.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const kill = { recordId: 'strike', logId: 'line', card: 'Mass Defection', by: 'Bea', owner: 'Ada', marker: 'artist', square: 'D2', waitingFor: ['Ada', 'Cy'], yours: true }
const target = { logId: 'line', text: 'Bea played Mass Defection', blocked: null }

const viewWith = (yours: boolean, cancellations: unknown = { responseCards: [], techCancels: [] }): PlayerView =>
  ({ rev: 9, pendingKills: [{ ...kill, yours }], cancellations, you: { items: [] }, opponents: [] }) as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}
const show = (view: PlayerView) => render(<KillCancelPrompt gameId="game-1" view={view} busy={false} readOnly={false} run={run} />)

describe('the question before a Great Person is killed', () => {
  it('asks a player who holds nothing to cancel with for a no', () => {
    const pass = vi.spyOn(api, 'passKillCancel').mockResolvedValue({} as PlayerView)
    show(viewWith(true))
    expect(screen.getByText(/Bea played Mass Defection against Ada's artist great person on D2/)).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    // The same colours as an undo vote
    expect(screen.getByRole('button').className).toContain('danger')
    expect(screen.getByRole('button').closest('.vote-needed')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'No, do not cancel' }))
    expect(pass).toHaveBeenCalledWith('game-1', 'strike', 9)
  })

  it('cancels the card play with a cancel card that reaches it, after a confirmation', () => {
    const cancel = vi.spyOn(api, 'cancellation').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    show(viewWith(true, { techCancels: [], responseCards: [{ itemId: 'joust', name: 'Jousting Tourney', targets: [target] }] }))
    const yes = screen.getByRole('button', { name: 'Yes, cancel with Jousting Tourney' })
    expect(yes.className).toContain('success')
    fireEvent.click(yes)
    expect(cancel).toHaveBeenCalledWith('game-1', { logId: 'line', itemId: 'joust' }, 9, expect.any(String))
  })

  it('only says who is awaited to a player who is not asked', () => {
    const { container } = show(viewWith(false))
    expect(container.querySelector('.vote-needed')).toBeNull()
    expect(screen.getByText(/Waiting for Ada, Cy\./)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
