// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { resetPendingRequestIds } from './AssistedActions.js'
import { BarbarianPrompt } from './BarbarianPrompt.js'
import type { Run } from './GameView.js'

beforeEach(() => resetPendingRequestIds())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const view = {
  rev: 4,
  you: {
    playerId: 'me',
    barbarianOffers: [
      {
        id: 'offer-1',
        square: 'D2',
        choices: [
          { choice: 'army', label: 'A free army on the square', blocked: 'D2 is full: your stacking limit is 2. Take a unit instead.' },
          { choice: 'infantry', label: 'A free infantry unit', blocked: null },
          { choice: 'none', label: 'No thanks', blocked: null },
        ],
      },
    ],
  },
} as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}

describe('the Friendly Barbarian prompt', () => {
  it('disables a blocked choice with its reason and sends the chosen answer', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    render(<BarbarianPrompt gameId="game-1" view={view} busy={false} readOnly={false} run={run} />)
    expect((screen.getByRole('button', { name: 'A free army on the square' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/stacking limit is 2/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'A free infantry unit' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('game-1', 'claimBarbarian', expect.any(String), 4, { offerId: 'offer-1', choice: 'infantry' })
  })

  it('shows nothing without an offer', () => {
    const none = { rev: 1, you: { playerId: 'me', barbarianOffers: [] } } as unknown as PlayerView
    const { container } = render(<BarbarianPrompt gameId="game-1" view={none} busy={false} readOnly={false} run={run} />)
    expect(container.innerHTML).toBe('')
  })
})
