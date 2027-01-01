// @vitest-environment jsdom
/** What End turn asks before it sends: a social policy still face down, and Research with nothing chosen. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PlayerView } from '../lib/api.js'
import { api } from '../lib/api.js'
import { EndTurn } from './EndTurn.js'
import { NoResearch } from './NoResearch.js'
import { SetupPanel } from './SetupPanel.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const view = (phase: string, you: Record<string, unknown> = {}): PlayerView =>
  ({
    active: true, rev: 1,
    activeTurn: { turnNumber: 2, waitingFor: [{ username: 'anna', phase }] },
    you: { username: 'anna', playerId: 'id-anna', socialPolicies: [], researchTurns: {}, playerTurns: [], stats: { trade: 7 }, ...you },
  }) as unknown as PlayerView

const hidden = { socialPolicies: [{ name: 'Rationalism', hidden: true }] }

/** Presses End turn and returns what was asked, revealed and ended. */
function press(shown: PlayerView, ...answers: boolean[]) {
  const confirm = vi.spyOn(window, 'confirm')
  for (const answer of answers) confirm.mockReturnValueOnce(answer)
  const order: string[] = []
  const reveal = vi.spyOn(api, 'revealSocialPolicy').mockImplementation(async (_game, name) => { order.push(`reveal ${name}`); return shown })
  const done = vi.spyOn(api, 'markDone').mockImplementation(async (_game, phase, _turn, noResearch) => { order.push(`done ${phase}${noResearch === true ? ' no research' : ''}`); return shown })
  render(<EndTurn gameId="g" view={shown} busy={false} readOnly={false} run={async (action) => { await action() }} />)
  fireEvent.click(screen.getByRole('button', { name: /^End turn/ }))
  return { confirm, reveal, done, order }
}

describe('End turn with a social policy still face down', () => {
  it('says so, reveals it on OK and then ends the turn', async () => {
    const { confirm, order } = press(view('SOT', hidden), true)
    expect(confirm.mock.calls[0]![0]).toContain('You have not revealed your social policy Rationalism. You have to reveal it before you can end your turn.')
    await waitFor(() => expect(order).toEqual(['reveal Rationalism', 'done SOT']))
  })

  it('does nothing on Cancel', () => {
    const { reveal, done } = press(view('SOT', hidden), false)
    expect(reveal).not.toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })
})

describe('End turn in Research with no tech chosen', () => {
  it('asks, and on OK ends it as no research', async () => {
    const { confirm, order } = press(view('RESEARCH'), true)
    expect(confirm.mock.calls[0]![0]).toContain('without researching and keep your 7 trade?')
    await waitFor(() => expect(order).toEqual(['done RESEARCH no research']))
  })

  it('does nothing on Cancel, and reveals nothing either', () => {
    const { reveal, done } = press(view('RESEARCH', hidden), true, false)
    expect(reveal).not.toHaveBeenCalled()
    expect(done).not.toHaveBeenCalled()
  })

  it('asks nothing once a tech is chosen', async () => {
    const { confirm, order } = press(view('RESEARCH', { researchTurns: { Pottery: 2 } }))
    await waitFor(() => expect(order).toEqual(['done RESEARCH']))
    expect(confirm).not.toHaveBeenCalled()
  })
})

describe('the other presses that ask for the reveal first', () => {
  const run = async (action: () => Promise<unknown>): Promise<void> => { await action() }
  const answerYes = () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    return vi.spyOn(api, 'revealSocialPolicy').mockResolvedValue({ rev: 9 } as PlayerView)
  }

  it('No research', async () => {
    const reveal = answerYes()
    const done = vi.spyOn(api, 'markDone').mockResolvedValue({} as PlayerView)
    render(<NoResearch gameId="g" view={view('RESEARCH', hidden)} busy={false} readOnly={false} run={run} />)
    fireEvent.click(screen.getByRole('button', { name: /^No research/ }))
    await waitFor(() => expect(done).toHaveBeenCalledWith('g', 'RESEARCH', 2, true))
    expect(reveal).toHaveBeenCalledWith('g', 'Rationalism')
  })

  it('the pass on the Setup tab, with the revision the reveal returned', async () => {
    answerYes()
    const pass = vi.spyOn(api, 'setupPass').mockResolvedValue({} as PlayerView)
    render(<EndTurn gameId="g" view={view('SOT', { ...hidden, setup: { steps: [], blocksTurn: null, passed: false } })} busy={false} readOnly={false} run={run} onSetupTab />)
    fireEvent.click(screen.getByRole('button', { name: /^End turn/ }))
    await waitFor(() => expect(pass).toHaveBeenCalledWith('g', expect.any(String), 9))
  })

  it('Finish setup, with the revision the reveal returned', async () => {
    answerYes()
    const finish = vi.spyOn(api, 'setupFinish').mockResolvedValue({} as PlayerView)
    render(<SetupPanel gameId="g2" view={view('SOT', { ...hidden, setup: { steps: [], blocksTurn: null } })} busy={false} readOnly={false} run={run} />)
    fireEvent.click(screen.getByRole('button', { name: /^Finish setup/ }))
    await waitFor(() => expect(finish).toHaveBeenCalledWith('g2', expect.any(String), 9))
  })
})
