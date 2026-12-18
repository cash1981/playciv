// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { TechItem } from '@civ/engine'

import { ApiError, api } from '../lib/api.js'
import type { CityBuildOptions, CityProduction, PlayerView } from '../lib/api.js'
import { AssistedActionButton, hasActionsPanel, resetPendingRequestIds } from './AssistedActions.js'
import { AssistedActionsPanel } from './panelForTests.js'
import { useBuildFlow } from './buildFlow.js'
import type { Run } from './GameView.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { PhaseActionsPanel } from './PhaseTabs.js'
import { TechPanel } from './TechPanel.js'

beforeEach(() => {
  localStorage.setItem('civ.panel.actions', 'true')
  resetPendingRequestIds()
})
afterEach(() => {
  cleanup()
  localStorage.removeItem('civ.panel.actions')
  vi.restoreAllMocks()
})

type Action = NonNullable<PlayerView['you']>['availableActions'][number]

const chivalry = (status: Action['status'], reason: string): Action => ({
  action: 'chivalry',
  label: 'Chivalry',
  phase: 'CM',
  group: 'Resource abilities',
  status,
  reason,
  repeatable: true,
})

const READY = chivalry('ready', 'Ready to use.')

const tech = (name: string): TechItem => ({
  id: `tech-${name}`,
  name,
  level: 2,
  hidden: false,
  itemNumber: 1,
  description: null,
  used: false,
  ownerId: 'me',
  sheetName: 'LEVEL_2_TECH',
  kind: 'tech',
  type: null,
})

function viewWith(
  actions: readonly Action[],
  rev = 5,
  techsChosen: readonly TechItem[] = [],
  playerId = 'me',
): PlayerView {
  return {
    rev,
    you: {
      playerId,
      username: 'Alice',
      color: 'Red',
      civilization: { name: 'Rome' },
      techsChosen,
      pyramidPlacements: [],
      availableActions: actions,
    },
    opponents: [],
  } as unknown as PlayerView
}

const spectatorView = { rev: 5, you: null, opponents: [] } as unknown as PlayerView

const run: Run = async (action) => {
  // GameView's run reports a failure on screen instead of throwing; so does this.
  try {
    await action()
  } catch {
    /* shown by GameView in the real app */
  }
}

const renderPanel = (view: PlayerView, props: { busy?: boolean; readOnly?: boolean } = {}) =>
  render(
    <AssistedActionsPanel
      gameId="game-1"
      view={view}
      busy={props.busy ?? false}
      readOnly={props.readOnly ?? false}
      run={run}
    />,
  )

describe('AssistedActionsPanel', () => {
  it('shows a ready action with its status, and keeps the reason behind its help button', () => {
    renderPanel(viewWith([READY]))

    expect(screen.getByRole('heading', { name: /Your actions/ })).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('title')).toBe('Ready to use.')
    expect(screen.getByText('Ready')).toBeTruthy()
    expect(screen.queryByText('Ready to use.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Chivalry' }))
    expect(within(screen.getByRole('dialog')).getByText('Ready to use.')).toBeTruthy()
  })

  it.each([
    'needs-resource',
    'wrong-phase',
    'unavailable',
  ] as const)('leaves a %s action out until it can be pressed', (status) => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([chivalry(status, 'Not now.')]))

    expect(screen.queryByRole('button', { name: 'Use Chivalry' })).toBeNull()
    expect(screen.queryByText('Not now.')).toBeNull()
    expect(perform).not.toHaveBeenCalled()
  })

  it('leaves out an action for a card the viewer does not hold, and the whole panel when none is left', () => {
    const { container } = renderPanel(
      viewWith([chivalry('not-owned', 'You do not have Chivalry.')]),
    )

    expect(container.textContent).toBe('')
  })

  it('renders nothing for a spectator', () => {
    const { container } = renderPanel(spectatorView)

    expect(container.textContent).toBe('')
  })

  it('renders nothing when the viewer has no availableActions', () => {
    const { container } = renderPanel(viewWith([]))

    expect(container.textContent).toBe('')
  })

  it('disables the button while another write runs or the game is read-only', () => {
    renderPanel(viewWith([READY]), { busy: true })
    expect((screen.getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    renderPanel(viewWith([READY]), { readOnly: true })
    expect((screen.getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('does nothing on its own: rendering, and showing the card, never fires an action', () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const { rerender } = renderPanel(viewWith([READY]))
    rerender(
      <AssistedActionsPanel gameId="game-1" view={viewWith([READY], 6)} busy={false} readOnly={false} run={run} />,
    )

    expect(perform).not.toHaveBeenCalled()
  })
})

describe('AssistedActionButton requests', () => {
  it('sends the game, the action, a request id and the revision it saw', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([READY], 11))

    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    const [gameId, action, requestId, rev] = perform.mock.calls[0]!
    expect([gameId, action, rev]).toEqual(['game-1', 'chivalry', 11])
    expect(requestId.length).toBeGreaterThan(8)
  })

  it('a double click sends one request with one request id', async () => {
    let finish: (view: PlayerView) => void = () => {}
    const perform = vi
      .spyOn(api, 'performAction')
      .mockReturnValue(new Promise<PlayerView>((resolve) => (finish = resolve)))
    renderPanel(viewWith([READY]))

    const button = screen.getByRole('button', { name: 'Use Chivalry' })
    fireEvent.click(button)
    fireEvent.click(button)
    finish({} as PlayerView)

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    // Settled: the next press is a new press.
    await waitFor(() => {
      fireEvent.click(button)
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })
    expect(perform.mock.calls[1]![2]).not.toBe(perform.mock.calls[0]![2])
  })

  it('a retry after a failure reuses the request id, and a press after a success gets a new one', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([READY]))
    const button = screen.getByRole('button', { name: 'Use Chivalry' })

    fireEvent.click(button)
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    // The failed call has settled once the in-flight guard lets the retry through.
    await waitFor(() => {
      fireEvent.click(button)
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })
    expect(perform.mock.calls).toHaveLength(2)
    expect(perform.mock.calls[1]![2]).toBe(perform.mock.calls[0]![2])

    // That retry succeeded, so this is a new press with a new id.
    await waitFor(() => {
      fireEvent.click(button)
      expect(perform.mock.calls.length).toBeGreaterThan(2)
    })
    expect(perform.mock.calls[2]![2]).not.toBe(perform.mock.calls[1]![2])
  })

  it.each([
    [409, 'STALE_REVISION'],
    [400, 'ACTION_NOT_AVAILABLE'],
  ])('a %i answer frees the request id, so the next press is a new one', async (status, code) => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new ApiError(status, code, 'refused'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([READY]))
    const button = screen.getByRole('button', { name: 'Use Chivalry' })

    fireEvent.click(button)
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      fireEvent.click(button)
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).not.toBe(perform.mock.calls[0]![2])
  })

  it.each([
    [500, 'INTERNAL'],
    [502, 'BAD_GATEWAY'],
    [503, 'UNAVAILABLE'],
    [504, 'GATEWAY_TIMEOUT'],
    [408, 'REQUEST_TIMEOUT'],
    [429, 'TOO_MANY_REQUESTS'],
  ])('a %i answer does not prove the write was not applied, so the retry reuses the id', async (status, code) => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new ApiError(status, code, 'failed'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([READY]))
    const button = screen.getByRole('button', { name: 'Use Chivalry' })

    fireEvent.click(button)
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      fireEvent.click(button)
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).toBe(perform.mock.calls[0]![2])
  })

  it('a kept id is dropped once the projection shows that action as applied', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({} as PlayerView)
    const { rerender } = renderPanel(viewWith([advance('ready', 'Advance.')]))

    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    const lostId = perform.mock.calls[0]![2]
    // The response was lost, but the write landed: its record carries the same id.
    const landed = {
      ...viewWith([advance('ready', 'Advance.')], 6),
      assistedActions: [{ id: lostId, kind: 'cultureAdvance' }],
    } as unknown as PlayerView
    rerender(<AssistedActionsPanel gameId="game-1" view={landed} busy={false} readOnly={false} run={run} />)
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).not.toBe(lostId)
  })

  it('a kept id stays while the projection does not show it', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({} as PlayerView)
    const { rerender } = renderPanel(viewWith([advance('ready', 'Advance.')]))

    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    const other = {
      ...viewWith([advance('ready', 'Advance.')], 6),
      assistedActions: [{ id: 'some-other-id', kind: 'cultureAdvance' }],
    } as unknown as PlayerView
    rerender(<AssistedActionsPanel gameId="game-1" view={other} busy={false} readOnly={false} run={run} />)
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).toBe(perform.mock.calls[0]![2])
  })

  it('a network failure keeps the request id, and the retry reuses it', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([READY]))
    const button = screen.getByRole('button', { name: 'Use Chivalry' })

    for (const calls of [1, 2, 3]) {
      await waitFor(() => {
        fireEvent.click(button)
        expect(perform.mock.calls.length).toBeGreaterThanOrEqual(calls)
      })
    }

    expect(perform.mock.calls).toHaveLength(3)
    expect(perform.mock.calls[1]![2]).toBe(perform.mock.calls[0]![2])
    expect(perform.mock.calls[2]![2]).toBe(perform.mock.calls[0]![2])
  })

  it('a different viewer in the same tab gets a different id for the same game and action', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValue(new TypeError('Failed to fetch'))
    const { rerender } = renderPanel(viewWith([READY], 5, [], 'alice-id'))

    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    // The first press is unsettled in outcome, so its id is still kept for alice-id.
    rerender(
      <AssistedActionsPanel
        gameId="game-1"
        view={viewWith([READY], 5, [], 'bob-id')}
        busy={false}
        readOnly={false}
        run={run}
      />,
    )
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).not.toBe(perform.mock.calls[0]![2])
  })

  it('uses the revision of the render it was pressed in, so a retry after a reload is not stale', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new Error('409'))
      .mockResolvedValue({} as PlayerView)
    const { rerender } = renderPanel(viewWith([READY], 5))

    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    rerender(
      <AssistedActionsPanel gameId="game-1" view={viewWith([READY], 6)} busy={false} readOnly={false} run={run} />,
    )
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![3]).toBe(6)
    expect(perform.mock.calls[1]![2]).toBe(perform.mock.calls[0]![2])
  })

  it('renders its children as the button text and keeps the reason out of the page', () => {
    render(
      <AssistedActionButton
        action="democracy"
        gameId="game-1"
        view={viewWith([
          { action: 'democracy', label: 'Democracy', phase: 'CM', group: 'Coins', status: 'ready', reason: 'Spend 6 trade to add 1 coin to Democracy.', repeatable: true },
        ])}
        busy={false}
        readOnly={false}
        run={run}
        detail="blocked"
      >
        Spend 6 trade
      </AssistedActionButton>,
    )

    expect(screen.getByRole('button', { name: 'Spend 6 trade' })).toBeTruthy()
    expect(screen.queryByText(/Spend 6 trade to add/)).toBeNull()
  })
})

describe('a card that was already used this turn', () => {
  const USED = chivalry(
    'used',
    'Chivalry has already been used this turn. The rules allow it once per turn; you will be asked to confirm before using it again.',
  )
  const QUESTION =
    'You have already used Chivalry this turn. The rules allow it once per turn. Use it again?'
  const useButton = () => screen.getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement

  it('keeps its button pressable, with the Used tag and the reason behind help', () => {
    renderPanel(viewWith([USED]))

    expect(useButton().disabled).toBe(false)
    expect(useButton().getAttribute('title')).toBe(USED.reason)
    expect(screen.getByText('Used')).toBeTruthy()
    expect(screen.queryByText(USED.reason)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Chivalry' }))
    expect(within(screen.getByRole('dialog')).getByText(USED.reason)).toBeTruthy()
  })

  it('is still disabled while another write runs or the game is read-only', () => {
    renderPanel(viewWith([USED]), { busy: true })
    expect(useButton().disabled).toBe(true)
    cleanup()
    renderPanel(viewWith([USED]), { readOnly: true })
    expect(useButton().disabled).toBe(true)
  })

  it('asks a question that names the card, and sends nothing when the player cancels', () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPanel(viewWith([USED]))

    fireEvent.click(useButton())

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(QUESTION)
    expect(perform).not.toHaveBeenCalled()
  })

  it('sends confirmedRepeat after a yes, with the game, the action, an id and the revision', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPanel(viewWith([USED], 12))

    fireEvent.click(useButton())

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    const [gameId, action, requestId, rev, confirmedRepeat] = perform.mock.calls[0]!
    expect([gameId, action, rev, confirmedRepeat]).toEqual(['game-1', 'chivalry', 12, true])
    expect(requestId.length).toBeGreaterThan(8)
  })

  it('never asks, and never sends the flag, for a ready card', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm')
    renderPanel(viewWith([READY]))

    fireEvent.click(useButton())

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    expect(confirm).not.toHaveBeenCalled()
    expect(perform.mock.calls[0]).toHaveLength(4)
  })

  it('uses a new request id for the confirmed press after the first use succeeded', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { rerender } = renderPanel(viewWith([READY], 5))
    fireEvent.click(useButton())
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))

    // The first use landed: the next view says used
    rerender(
      <AssistedActionsPanel gameId="game-1" view={viewWith([USED], 6)} busy={false} readOnly={false} run={run} />,
    )
    await waitFor(() => {
      fireEvent.click(useButton())
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).not.toBe(perform.mock.calls[0]![2])
    expect(perform.mock.calls[1]![3]).toBe(6)
    expect(perform.mock.calls[1]![4]).toBe(true)
    expect(perform.mock.calls[0]).toHaveLength(4)
  })

  it('a cancel neither consumes nor changes a kept request id', async () => {
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    const { rerender } = renderPanel(viewWith([READY], 5))
    fireEvent.click(useButton())
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    const kept = perform.mock.calls[0]![2]

    // The response was lost; the view now says used (without the record of the kept id here)
    rerender(
      <AssistedActionsPanel gameId="game-1" view={viewWith([USED], 6)} busy={false} readOnly={false} run={run} />,
    )
    // Wait until the failed press has settled, then cancel the question once
    await waitFor(() => {
      fireEvent.click(useButton())
      expect(confirm).toHaveBeenCalledTimes(1)
    })
    expect(perform).toHaveBeenCalledTimes(1)

    fireEvent.click(useButton())
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(2))
    expect(perform.mock.calls[1]![2]).toBe(kept)
    expect(perform.mock.calls[1]![4]).toBe(true)
  })

  it('a second click while the confirmed press is on its way neither asks again nor sends again', async () => {
    let finish: (view: PlayerView) => void = () => {}
    const perform = vi
      .spyOn(api, 'performAction')
      .mockReturnValue(new Promise<PlayerView>((resolve) => (finish = resolve)))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    // The real run marks the page busy; this one does not, so the guard in the component is what is tested
    renderPanel(viewWith([USED]))

    fireEvent.click(useButton())
    fireEvent.click(useButton())
    finish({} as PlayerView)

    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['needs-resource', 'You need an Incense token.'],
    ['wrong-phase', 'Only available during your open City Management phase.'],
    ['not-owned', 'You do not have Chivalry.'],
    ['unavailable', 'Reveal Chivalry before using it.'],
  ] as const)('a %s card stays disabled, never asks and never sends', (status, reason) => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm')
    // The panel hides not-owned rows, so the button is rendered alone
    render(
      <AssistedActionButton
        action="chivalry"
        gameId="game-1"
        view={viewWith([chivalry(status, reason)])}
        busy={false}
        readOnly={false}
        run={run}
      />,
    )

    const button = useButton()
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(confirm).not.toHaveBeenCalled()
    expect(perform).not.toHaveBeenCalled()
  })
})

describe('an action whose rule allows one use this turn', () => {
  const strict = (action: 'expansionism' | 'sot:stonehenge', label: string, group: string): Action => ({
    action,
    label,
    phase: 'SOT',
    group,
    status: 'used',
    reason: `${label} has already been done this turn.`,
    repeatable: false,
  })

  it.each([
    ['a social policy', strict('expansionism', 'Expansionism', 'Social policies')],
    ['a wonder', strict('sot:stonehenge', 'Stonehenge', 'Wonders')],
  ] as const)('disables its used button for %s instead of asking to use it again', (_what, used) => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm')
    render(
      <PhaseActionsPanel
        gameId="game-1"
        view={viewWith([used])}
        busy={false}
        readOnly={false}
        run={run}
        initialPhase="SOT"
      />,
    )

    const button = screen.getByRole('button', { name: `Use ${used.label}` }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('title')).toBe(used.reason)
    expect(screen.getByText('Used')).toBeTruthy()
    fireEvent.click(button)
    expect(confirm).not.toHaveBeenCalled()
    expect(perform).not.toHaveBeenCalled()
  })
})

describe('the same action from two entry points', () => {
  it('shows the same state in the Your actions panel and in the Chivalry tech dialog', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const reason = 'You need an Incense token: an Incense hut in your hand or an Incense piece in your player area.'
    const view = viewWith([chivalry('needs-resource', reason)], 5, [tech('Chivalry')])
    render(
      <>
        <AssistedActionsPanel gameId="game-1" view={view} busy={false} readOnly={false} run={run} />
        <TechPanel gameId="game-1" busy={false} run={run} view={view} reloadCount={0} />
      </>,
    )

    const pyramid = document.querySelector<HTMLElement>('.tech-pyramid')!
    fireEvent.click(within(pyramid).getByText('Chivalry'))
    const dialog = screen.getByRole('dialog')

    const inDialog = within(dialog).getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement
    expect(inDialog.disabled).toBe(true)
    expect(inDialog.getAttribute('title')).toBe(reason)
    expect(within(dialog).getByText('Needs resource')).toBeTruthy()
    // The tech dialog already is the card reference, so the reason stays inline there
    expect(within(dialog).getByText(reason)).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Help: Chivalry' })).toBeNull()
    // The panel behind the dialog hides the action until it can be pressed.
    expect(screen.getAllByRole('button', { name: 'Use Chivalry', hidden: true })).toHaveLength(1)
  })

  it('presses the same action, with the same request id, from either entry point', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const perform = vi
      .spyOn(api, 'performAction')
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({} as PlayerView)
    const view = viewWith([READY], 5, [tech('Chivalry')])
    render(
      <>
        <AssistedActionsPanel gameId="game-1" view={view} busy={false} readOnly={false} run={run} />
        <TechPanel gameId="game-1" busy={false} run={run} view={view} reloadCount={0} />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    fireEvent.click(within(document.querySelector<HTMLElement>('.tech-pyramid')!).getByText('Chivalry'))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Use Chivalry' }))
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })

    expect(perform.mock.calls[1]![2]).toBe(perform.mock.calls[0]![2])
  })

  it('offers no Chivalry button in the dialog for a spectator or for another player\'s tech', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const view = {
      rev: 5,
      you: null,
      opponents: [
        {
          playerId: 'them',
          username: 'Bob',
          color: 'Blue',
          civilization: { name: 'Egypt' },
          revealedTechs: [tech('Chivalry')],
          numberOfTechsChosen: 1,
          pyramidPlacements: [],
        },
      ],
    } as unknown as PlayerView
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view} reloadCount={0} />)

    fireEvent.click(within(document.querySelector<HTMLElement>('.tech-pyramid')!).getByText('Chivalry'))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use Chivalry' })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The culture advance and its card choice
// ---------------------------------------------------------------------------

const advance = (status: Action['status'], reason: string): Action => ({
  action: 'cultureAdvance',
  label: 'Culture advance',
  phase: 'CM',
  group: 'Culture track',
  status,
  reason,
  repeatable: true,
})

type Reward = NonNullable<PlayerView['you']>['pendingRewards'][number]

const card = (id: string, name: string, kind: 'cultureII' | 'greatperson' = 'cultureII') =>
  ({
    id,
    name,
    kind,
    sheetName: kind === 'cultureII' ? 'CULTURE_2' : 'GREAT_PERSON',
    level: 2,
    hidden: false,
    itemNumber: 7,
    description: null,
    used: false,
    ownerId: 'me',
    type: null,
  }) as unknown as Reward['candidates'][number]

const reward = (kind: Reward['kind'] = 'event', id = 'adv-1'): Reward => ({
  id,
  kind,
  level: 2,
  step: 9,
  keep: 1,
  candidates:
    kind === 'event'
      ? [card('c1', 'Hanging Gardens Festival'), card('c2', 'Library Fire')]
      : [card('g1', 'Isaac Newton', 'greatperson'), card('g2', 'Sun Tzu', 'greatperson')],
})

const viewWithRewards = (
  rewards: readonly Reward[],
  actions: readonly Action[] = [],
  rev = 5,
): PlayerView => {
  const base = viewWith(actions, rev)
  return { ...base, you: { ...base.you!, pendingRewards: rewards } } as PlayerView
}

describe('the Advance culture button', () => {
  const READY_REASON = 'Advance to space 9 (culture II event): 5 culture and 3 trade.'

  it('shows when it is the only action in the panel, with its reason behind help', () => {
    renderPanel(viewWith([advance('ready', READY_REASON)]))

    const button = screen.getByRole('button', { name: 'Advance culture' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('title')).toBe(READY_REASON)
    expect(screen.queryByText(READY_REASON)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Culture advance' }))
    expect(within(screen.getByRole('dialog')).getByText(READY_REASON)).toBeTruthy()
  })

  it.each([
    'needs-resource',
    'wrong-phase',
    'unavailable',
  ] as const)('%s advance: shown disabled with its reason only when it is waiting for the player', (status) => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([advance(status, 'Not now.')]))

    const button = screen.queryByRole('button', { name: 'Advance culture' })
    if (status === 'needs-resource' || status === 'unavailable') {
      // Left on the list so the player can see why it cannot be pressed
      expect((button as HTMLButtonElement).disabled).toBe(true)
      expect(button?.getAttribute('title')).toBe('Not now.')
      expect(screen.getByRole('button', { name: /^Help: / })).toBeTruthy()
    } else {
      expect(button).toBeNull()
    }
    expect(perform).not.toHaveBeenCalled()
  })

  it('does not repeat the action name above its own button text', () => {
    const { container } = renderPanel(viewWith([advance('ready', READY_REASON), READY]))

    const names = Array.from(container.querySelectorAll('.assisted-name')).map((node) => node.textContent)
    // The card keeps its name line; the advance row is named by its button.
    expect(names).toEqual(['Chivalry'])
    expect(screen.getByRole('button', { name: 'Advance culture' })).toBeTruthy()
  })

  it('sends one request with a new id, and a second press after a success sends another id', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([advance('ready', READY_REASON)], 8))
    const button = screen.getByRole('button', { name: 'Advance culture' })

    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    expect(perform.mock.calls[0]!.slice(0, 2)).toEqual(['game-1', 'cultureAdvance'])
    expect(perform.mock.calls[0]![3]).toBe(8)

    await waitFor(() => {
      fireEvent.click(button)
      expect(perform.mock.calls.length).toBeGreaterThan(1)
    })
    expect(perform.mock.calls[1]![2]).not.toBe(perform.mock.calls[0]![2])
  })
})

describe('Shakespeare asks during the advance', () => {
  const READY_REASON = 'Advance to space 2 (culture I event): 3 culture.'
  const skip = (status: Action['status'], reason: string): Action => ({
    action: 'cultureAdvanceSkip',
    label: 'Skip occupied culture spaces',
    phase: 'CM',
    group: 'Culture track',
    status,
    reason,
    repeatable: true,
  })

  it('asks before the normal advance and sends the skip action when the player agrees', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPanel(viewWith([
      advance('ready', READY_REASON),
      skip('ready', 'Skip to space 3 (Great Person): 3 culture.'),
    ]))

    expect(screen.queryByRole('button', { name: 'Skip occupied culture spaces' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    expect(ask).toHaveBeenCalledWith(
      'William Shakespeare can skip the occupied culture space(s). Skip to space 3 (Great Person): 3 culture. Skip them?',
    )
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    expect(perform.mock.calls[0]!.slice(0, 2)).toEqual(['game-1', 'cultureAdvanceSkip'])
  })

  it('offers the skip when the normal advance is blocked, and declines to send anything', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPanel(viewWith([
      advance('unavailable', 'There are no culture I cards left to draw.'),
      skip('ready', 'Skip to space 3 (Great Person): 3 culture.'),
    ]))

    const button = screen.getByRole('button', { name: 'Advance culture' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('title')).toBe('Skip to space 3 (Great Person): 3 culture.')
    fireEvent.click(button)
    await waitFor(() => expect(perform).not.toHaveBeenCalled())
  })

  it('advances normally when the player declines the skip', async () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPanel(viewWith([
      advance('ready', READY_REASON),
      skip('ready', 'Skip to space 3 (Great Person): 3 culture.'),
    ]))

    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    expect(perform.mock.calls[0]!.slice(0, 2)).toEqual(['game-1', 'cultureAdvance'])
  })
})

describe('the culture hand limit warning', () => {
  const READY_REASON = 'Advance to space 9 (culture II event): 5 culture and 3 trade.'
  const WARNING = 'Culture hand limit: this card brings your hand to 3 culture cards, over your culture hand size of 2.'

  it('shows the warning beside the ready Advance culture button, which stays pressable', () => {
    renderPanel(viewWith([{ ...advance('ready', READY_REASON), warning: WARNING }]))
    expect(screen.getByText(WARNING)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Advance culture' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows no warning when the action has none', () => {
    const { container } = renderPanel(viewWith([advance('ready', READY_REASON)]))
    expect(container.querySelector('.assisted-warning')).toBeNull()
  })
})

describe('the pending card choice', () => {
  it('shows the candidate cards with their names and one Keep button each', () => {
    renderPanel(viewWithRewards([reward()]))

    expect(screen.getByRole('heading', { name: 'Choose a card to keep' })).toBeTruthy()
    expect(screen.getByText('Hanging Gardens Festival')).toBeTruthy()
    expect(screen.getByText('Library Fire')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Keep this card.*Hanging Gardens Festival/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Keep this card.*Library Fire/ })).toBeTruthy()
    expect(screen.getByText(/The other cards are discarded/)).toBeTruthy()
    // A culture event says nothing about Great Person tokens.
    expect(screen.queryByText(/Great Person tokens/)).toBeNull()
  })

  it('shows the same candidates again when the page is loaded afresh from the projection', () => {
    const perform = vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const choose = vi.spyOn(api, 'chooseReward').mockResolvedValue({} as PlayerView)
    const view = viewWithRewards([reward()])
    const first = renderPanel(view)
    const before = first.container.textContent
    first.unmount()
    localStorage.setItem('civ.panel.actions', 'true')
    const second = renderPanel(JSON.parse(JSON.stringify(view)) as PlayerView)

    expect(second.container.textContent).toBe(before)
    expect(screen.getAllByRole('button', { name: /Keep this card/ })).toHaveLength(2)
    // Showing the choice again draws and sends nothing.
    expect(perform).not.toHaveBeenCalled()
    expect(choose).not.toHaveBeenCalled()
  })

  it('says the Great Person marker goes next to the civilization sheet for a Great Person reward', () => {
    renderPanel(viewWithRewards([reward('greatPerson')]))

    expect(
      screen.getByText(/Keeping a card also puts its marker next to your civilization sheet\. Drag it onto the map when you place it\./),
    ).toBeTruthy()
    expect(screen.queryByText(/handled by hand/)).toBeNull()
    expect(screen.getByRole('button', { name: /Keep this card.*Isaac Newton/ })).toBeTruthy()
  })

  it('shows only the first pending reward', () => {
    renderPanel(viewWithRewards([reward('event', 'adv-1'), reward('greatPerson', 'adv-2')]))

    expect(screen.getByText('Library Fire')).toBeTruthy()
    expect(screen.queryByText('Isaac Newton')).toBeNull()
  })

  it('renders no choice for a view without pending rewards, and the panel stays away when nothing else is listed', () => {
    const { container } = renderPanel(viewWithRewards([]))
    expect(container.textContent).toBe('')
    cleanup()
    renderPanel(viewWith([advance('ready', 'Advance.')]))
    expect(screen.queryByText('Choose a card to keep')).toBeNull()
  })

  it('shows the choice, and the advance it blocks as disabled', () => {
    const reason = 'Advance to space 9 (culture II event): 5 culture and 3 trade. Choose the card to keep from your last advance first.'
    renderPanel(viewWithRewards([reward()], [advance('unavailable', reason)]))

    expect(screen.queryByText(reason)).toBeNull()
    // Disabled, with the reason on hover and behind its `?`
    const button = screen.getByRole('button', { name: 'Advance culture' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('title')).toBe(reason)
    expect(screen.getByRole('heading', { name: 'Choose a card to keep' })).toBeTruthy()
  })

  it('sends chooseReward with the game, reward, card, a request id and the revision', async () => {
    const choose = vi.spyOn(api, 'chooseReward').mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()], [], 12))

    fireEvent.click(screen.getByRole('button', { name: /Keep this card.*Library Fire/ }))

    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1))
    const [gameId, rewardId, itemId, requestId, rev] = choose.mock.calls[0]!
    expect([gameId, rewardId, itemId, rev]).toEqual(['game-1', 'adv-1', 'c2', 12])
    expect(requestId.length).toBeGreaterThan(8)
  })

  it('a double click sends one request, also when the second click is on the other card', async () => {
    let finish: (view: PlayerView) => void = () => {}
    const choose = vi
      .spyOn(api, 'chooseReward')
      .mockReturnValue(new Promise<PlayerView>((resolve) => (finish = resolve)))
    renderPanel(viewWithRewards([reward()]))
    const first = screen.getByRole('button', { name: /Keep this card.*Hanging Gardens/ })
    const second = screen.getByRole('button', { name: /Keep this card.*Library Fire/ })

    fireEvent.click(first)
    fireEvent.click(first)
    fireEvent.click(second)

    expect(choose).toHaveBeenCalledTimes(1)
    // Both buttons are disabled while the request is in flight.
    expect((first as HTMLButtonElement).disabled).toBe(true)
    expect((second as HTMLButtonElement).disabled).toBe(true)
    finish({} as PlayerView)
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false))
  })

  it('a 409 frees the id: the next press of the same card sends a new one', async () => {
    const choose = vi
      .spyOn(api, 'chooseReward')
      .mockRejectedValueOnce(new ApiError(409, 'STALE_REVISION', 'stale'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()]))
    const button = screen.getByRole('button', { name: /Keep this card.*Library Fire/ })

    fireEvent.click(button)
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      fireEvent.click(button)
      expect(choose.mock.calls.length).toBeGreaterThan(1)
    })

    expect(choose.mock.calls[1]![3]).not.toBe(choose.mock.calls[0]![3])
  })

  it('a refused card and then another card are two presses with two ids', async () => {
    const choose = vi
      .spyOn(api, 'chooseReward')
      .mockRejectedValueOnce(new ApiError(400, 'ACTION_NOT_AVAILABLE', 'no'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()]))

    fireEvent.click(screen.getByRole('button', { name: /Keep this card.*Library Fire/ }))
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: /Keep this card.*Hanging Gardens/ }))
      expect(choose.mock.calls.length).toBeGreaterThan(1)
    })

    expect(choose.mock.calls[1]![2]).toBe('c1')
    expect(choose.mock.calls[1]![3]).not.toBe(choose.mock.calls[0]![3])
  })

  it('a lost response (TypeError) keeps the id, and the retry of the same card reuses it', async () => {
    const choose = vi
      .spyOn(api, 'chooseReward')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()]))
    const button = screen.getByRole('button', { name: /Keep this card.*Library Fire/ })

    fireEvent.click(button)
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      fireEvent.click(button)
      expect(choose.mock.calls.length).toBeGreaterThan(1)
    })

    expect(choose.mock.calls[1]![3]).toBe(choose.mock.calls[0]![3])
  })

  it('renders no panel for a spectator, who has no you', () => {
    const { container } = renderPanel(spectatorView, { readOnly: true })

    expect(container.textContent).toBe('')
    expect(screen.queryByText('Choose a card to keep')).toBeNull()
  })

  it('shows the viewer\'s own candidates with disabled Keep buttons while the game is read-only', () => {
    const choose = vi.spyOn(api, 'chooseReward').mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()]), { readOnly: true })

    const buttons = screen.getAllByRole('button', { name: /Keep this card/ }) as HTMLButtonElement[]
    expect(buttons).toHaveLength(2)
    expect(buttons.every((button) => button.disabled)).toBe(true)
    fireEvent.click(buttons[0]!)
    expect(choose).not.toHaveBeenCalled()
  })

  it('disables the Keep buttons while another write is busy', () => {
    const choose = vi.spyOn(api, 'chooseReward').mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()]), { busy: true })

    const buttons = screen.getAllByRole('button', { name: /Keep this card/ }) as HTMLButtonElement[]
    expect(buttons.every((button) => button.disabled)).toBe(true)
    fireEvent.click(buttons[0]!)
    expect(choose).not.toHaveBeenCalled()
  })

  it('renders no cards, and does not throw, when the reward has no candidates list', () => {
    const odd = { ...reward(), candidates: undefined } as unknown as Reward
    renderPanel(viewWithRewards([odd]))

    expect(screen.getByRole('heading', { name: 'Choose a card to keep' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Keep this card/ })).toBeNull()
  })

  it('a 503 keeps the id: the retry of the same card reuses it', async () => {
    const choose = vi
      .spyOn(api, 'chooseReward')
      .mockRejectedValueOnce(new ApiError(503, 'UNAVAILABLE', 'error code: 1102'))
      .mockResolvedValue({} as PlayerView)
    renderPanel(viewWithRewards([reward()]))
    const button = screen.getByRole('button', { name: /Keep this card.*Library Fire/ })

    fireEvent.click(button)
    await waitFor(() => expect(choose).toHaveBeenCalledTimes(1))
    await waitFor(() => {
      fireEvent.click(button)
      expect(choose.mock.calls.length).toBeGreaterThan(1)
    })

    expect(choose.mock.calls[1]![3]).toBe(choose.mock.calls[0]![3])
  })

  it('names the waiting choice in the panel title, so a collapsed panel does not hide it', () => {
    renderPanel(viewWithRewards([reward()]))
    expect(screen.getByRole('heading', { name: 'Your actions (1 choice waiting)' })).toBeTruthy()
    cleanup()

    renderPanel(viewWithRewards([reward('event', 'adv-1'), reward('greatPerson', 'adv-2')]))
    expect(screen.getByRole('heading', { name: 'Your actions (2 choices waiting)' })).toBeTruthy()
    cleanup()

    renderPanel(viewWith([READY]))
    expect(screen.getByRole('heading', { name: 'Your actions' })).toBeTruthy()
  })

  it('shows the waiting choice in the title also when the panel is collapsed', () => {
    localStorage.setItem('civ.panel.actions', 'false')
    renderPanel(viewWithRewards([reward()]))

    const toggle = screen.getByRole('button', { name: /Your actions \(1 choice waiting\)/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('moves focus into the panel after a successful choice, when the cards are gone', async () => {
    vi.spyOn(api, 'chooseReward').mockResolvedValue({} as PlayerView)
    function Harness(): React.JSX.Element {
      const [view, setView] = useState(viewWithRewards([reward()], [advance('ready', 'Advance.')]))
      // Like GameView: the action, then a reload that no longer has the choice.
      const reloading: Run = async (action) => {
        await action()
        setView(viewWith([advance('ready', 'Advance.')], 6))
      }
      return <AssistedActionsPanel gameId="game-1" view={view} busy={false} readOnly={false} run={reloading} />
    }
    const { container } = render(<Harness />)

    fireEvent.click(screen.getByRole('button', { name: /Keep this card.*Library Fire/ }))

    await waitFor(() => expect(screen.queryByText('Choose a card to keep')).toBeNull())
    await waitFor(() => {
      const panel = container.querySelector('.collapsible-panel')!
      expect(panel.contains(document.activeElement)).toBe(true)
      expect(document.activeElement).not.toBe(document.body)
    })
  })

  it('keeps focus where it is after a failed choice', async () => {
    vi.spyOn(api, 'chooseReward').mockRejectedValue(new ApiError(400, 'ACTION_NOT_AVAILABLE', 'no'))
    renderPanel(viewWithRewards([reward()]))
    const button = screen.getByRole('button', { name: /Keep this card.*Library Fire/ })
    button.focus()

    fireEvent.click(button)
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))

    expect(document.activeElement).toBe(button)
  })
})

// --- Your cities (task cities-in-actions) -------------------------------------

const cityOf = (overrides: Partial<CityProduction> = {}): CityProduction => ({
  pieceId: 'city-1',
  label: 'Capital D5',
  outskirts: 4,
  outskirtsDetail: [],
  modifiers: [],
  buildingProgram: true,
  caravan: false,
  boost: 0,
  estimate: 4,
  withBuildingProgram: 8,
  override: null,
  effective: 4,
  notes: [],
  trade: { outskirts: 0, detail: [], notes: [] },
  ...overrides,
})

const buildOptionsOf = (overrides: Partial<CityBuildOptions> = {}): CityBuildOptions => ({
  cityPieceId: 'city-1',
  label: 'Capital D5',
  status: 'ready',
  reason: 'Ready to build.',
  production: 4,
  productionSource: 'estimate',
  caravan: false,
  boost: 0,
  hammerSources: { cards: [], boosts: [], wheat: 0 },
  choices: [
    {
      assetId: 'buildings/library',
      item: { kind: 'building', assetId: 'buildings/library' },
      placement: 'square',
      label: 'Library',
      cost: 4,
      tradeToPay: 0,
      payOptions: [{ id: 'none', cards: [], boosts: [], hammers: 0, tradeToPay: 0 }],
      squares: [{ column: 3, row: 4, label: 'D5' }],
    },
  ],
  unavailable: [],
  ...overrides,
})

/** A view with the given parts of `you` added. */
const withYou = (view: PlayerView, extra: Record<string, unknown>, opponents: readonly unknown[] = []): PlayerView =>
  ({ ...view, you: { ...view.you, ...extra }, opponents }) as unknown as PlayerView

/** A spectator's view, with opponents on the map that have cities. */
const spectatorWith = (opponents: readonly unknown[]): PlayerView =>
  ({ ...spectatorView, opponents }) as unknown as PlayerView

/** Your actions with the Build flow GameView shares with the board. */
function WithFlow({ view }: { readonly view: PlayerView }): React.JSX.Element {
  const flow = useBuildFlow(view.you?.buildOptions ?? null)
  return <AssistedActionsPanel gameId="game-1" view={view} busy={false} readOnly={false} run={run} build={flow} />
}

describe('hasActionsPanel', () => {
  it.each([
    ['a spectator', spectatorView, false],
    ['a player with nothing to show, in a game with no turn yet', viewWith([]), false],
    ['a player with only an action for a card they do not hold', viewWith([chivalry('not-owned', 'No.')]), false],
    ['a player with an action for a card they hold', viewWith([READY]), true],
    ['a player with a card choice waiting', viewWithRewards([reward()]), true],
    ['a player with a Spanish free building to place', withYou(viewWith([]), { startOfTurn: { spanish: { status: 'ready', reason: '', choices: [] } } }), true],
    ['a player whose Spanish free building is null', withYou(viewWith([]), { startOfTurn: { spanish: null } }), false],
    ['a player with a setup to do before turn 1', withYou(viewWith([]), { setup: { steps: [], blocksTurn: null } }), true],
    ['a player whose setup is null (done, or a save from before setup)', withYou(viewWith([]), { setup: null }), false],
    ['a player with a city on the map', withYou(viewWith([]), { cities: [cityOf()] }), true],
    ['a player whose view lists no cities', withYou(viewWith([]), { cities: [] }), false],
    ['a spectator, whatever cities are on the map', spectatorWith([{ playerId: 'x', cities: [cityOf()] }]), false],
  ])('is %s: %s', (_who, view, expected) => {
    expect(hasActionsPanel(view)).toBe(expected)
  })
})

describe('Your cities in the panel', () => {
  const viewWithCity = (extra: Record<string, unknown> = {}): PlayerView =>
    withYou(viewWith([]), { cities: [cityOf()], buildOptions: [buildOptionsOf()], ...extra })

  it('shows Build for a player with a city and no assisted action and no waiting choice', () => {
    render(<WithFlow view={viewWithCity()} />)

    expect(screen.getByRole('heading', { name: 'Your actions' })).toBeTruthy()
    const panel = screen.getByRole('group', { name: 'Your actions' })
    const cities = within(panel).getByRole('region', { name: 'Your cities' })
    expect(within(cities).getByRole('heading', { level: 3, name: 'Your cities' })).toBeTruthy()
    expect(within(cities).getByRole('heading', { name: 'Capital D5' })).toBeTruthy()
    expect((within(cities).getByRole('button', { name: 'Build in Capital D5' }) as HTMLButtonElement).disabled).toBe(false)
    // No action list and no card choice: nothing else is in the panel.
    expect(panel.querySelector('.assisted-actions')).toBeNull()
    expect(within(panel).queryByText('Choose a card to keep')).toBeNull()
  })

  it('opens the Build picker inside the panel', () => {
    render(<WithFlow view={viewWithCity()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Build in Capital D5' }))
    const picker = screen.getByRole('region', { name: 'Build in Capital D5' })
    expect(screen.getByRole('group', { name: 'Your actions' }).contains(picker)).toBe(true)
  })

  it('has the production figure with its popup, the Building Program line and the form to set it by hand', () => {
    render(<WithFlow view={viewWithCity()} />)
    const panel = within(screen.getByRole('group', { name: 'Your actions' }))
    expect(panel.getByText('Estimated production: 4')).toBeTruthy()
    expect(panel.getByText('Building Program in place: 8 if this city produces now')).toBeTruthy()
    expect(panel.getByRole('textbox', { name: 'Production override, Capital D5' })).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: 'Not a complete count: Capital D5' }))
    expect(screen.getByRole('dialog', { name: 'Capital D5: how the estimate is counted' })).toBeTruthy()
  })

  it('renders nothing for a spectator, even when players have cities on the map', () => {
    const crowded = spectatorWith([{ playerId: 'x', username: 'Bob', cities: [cityOf()] }])
    expect(renderPanel(crowded).container.textContent).toBe('')
  })

  it('is not rendered only to say that the viewer has no city', () => {
    const none = withYou(viewWith([]), { cities: [] })
    expect(renderPanel(none).container.textContent).toBe('')
    expect(screen.queryByText('No cities of yours on the map yet.')).toBeNull()
  })

  it('says that the viewer has no city when the panel is there for another reason', () => {
    renderPanel(withYou(viewWith([READY]), { cities: [] }))
    expect(screen.getByRole('region', { name: 'Your cities' })).toBeTruthy()
    expect(screen.getByText('No cities of yours on the map yet.')).toBeTruthy()
  })

  it('keeps the waiting choice in the title, and puts the choice above the action list and the cities', () => {
    const view = withYou(viewWithRewards([reward()], [READY]), { cities: [cityOf()], buildOptions: [buildOptionsOf()] })
    render(<WithFlow view={view} />)

    expect(screen.getByRole('heading', { name: 'Your actions (1 choice waiting)' })).toBeTruthy()
    const action = screen.getByRole('button', { name: 'Use Chivalry' })
    const choice = screen.getByRole('heading', { name: 'Choose a card to keep' })
    const cities = screen.getByRole('heading', { level: 3, name: 'Your cities' })
    const follows = (first: Node, second: Node): boolean =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
    // A choice that waits is above the tabs, so it cannot hide behind the tab that is not open
    expect(follows(choice, action)).toBe(true)
    expect(follows(action, cities)).toBe(true)
  })

  it('shows the cities with their controls hidden when the game is read only', () => {
    // With a Build flow and the options, so the Build button would be there if readOnly were ignored.
    const view = viewWithCity()
    function Panel({ readOnly }: { readonly readOnly: boolean }): React.JSX.Element {
      const flow = useBuildFlow(view.you?.buildOptions ?? null)
      return <AssistedActionsPanel gameId="game-1" view={view} busy={false} readOnly={readOnly} run={run} build={flow} />
    }
    render(<Panel readOnly />)
    expect(screen.getByRole('heading', { name: 'Capital D5' })).toBeTruthy()
    expect(screen.getByText('Estimated production: 4')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Build in/ })).toBeNull()
    cleanup()

    // The same view and flow without readOnly has the button, so the assertion above can fail.
    render(<Panel readOnly={false} />)
    expect(screen.getByRole('button', { name: 'Build in Capital D5' })).toBeTruthy()
  })
})

describe('The actions of the open phase', () => {
  it('puts the actions under the heading of their group, above Your cities', () => {
    const view = withYou(viewWith([advance('ready', 'You are missing 3 culture.'), READY]), {
      cities: [cityOf()],
      buildOptions: [buildOptionsOf()],
    })
    render(<WithFlow view={view} />)
    const panel = screen.getByRole('group', { name: 'Your actions' })
    // The groups sit in one box under "Possible actions", like a city card under "Your cities"
    const possible = within(panel).getByRole('region', { name: 'Possible actions' })
    expect(within(possible).getByRole('heading', { level: 3, name: 'Possible actions' })).toBeTruthy()
    expect(possible.querySelector('.assisted-possible-box')).not.toBeNull()
    const culture = within(possible).getByRole('region', { name: 'Culture track' })
    expect(within(culture).getByRole('heading', { level: 4, name: 'Culture track' })).toBeTruthy()
    expect(within(culture).getByRole('button', { name: 'Advance culture' })).toBeTruthy()
    expect(within(culture).queryByText('You are missing 3 culture.')).toBeNull()
    expect(within(possible).getByRole('region', { name: 'Resource abilities' })).toBeTruthy()
    const cities = within(panel).getByRole('region', { name: 'Your cities' })
    expect(possible.compareDocumentPosition(cities) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the card beside a tech action and none beside a policy action', () => {
    const policy: Action = { action: 'expansionism', label: 'Expansionism', phase: 'CM', group: 'Social policies', status: 'ready', reason: 'Gain 2 trade.', repeatable: false }
    const view = { ...viewWith([{ ...READY, techName: 'Chivalry' }, policy]), techs: [tech('Chivalry')] } as PlayerView
    renderPanel(view)
    expect(document.querySelectorAll('.action-card-thumb')).toHaveLength(1)
    expect(document.querySelector('.assisted-actions > li.has-card')?.textContent).toContain('Chivalry')
  })

  it('shows the card and its text for a Techs action without a techName, and for a hand card that is not playable', () => {
    const plastics: Action = { action: 'plastics', label: 'Plastics', phase: 'SOT', group: 'Techs', status: 'ready', reason: 'Ready.', repeatable: false } as unknown as Action
    const turing: Action = { action: 'alanTuring', label: 'Alan Turing', phase: 'SOT', group: 'Great Persons', status: 'ready', reason: 'Ready.', repeatable: false } as unknown as Action
    const turingCard = { kind: 'greatperson', sheetName: 'GREAT_PERSON', id: 'gp-turing', name: 'Alan Turing', itemNumber: 1, description: 'Start of Turn: look at a card.', used: false, hidden: false, ownerId: 'me', type: null }
    const base = viewWith([plastics, turing])
    const view = { ...base, techs: [{ ...tech('Plastics'), level: 4 }], you: { ...base.you, items: [turingCard] } } as unknown as PlayerView
    render(<PhaseActionsPanel gameId="game-1" view={view} initialPhase="SOT" busy={false} readOnly={false} run={run} />)
    expect(document.querySelectorAll('.action-card-thumb')).toHaveLength(2)
    // The Great Person has card text from its hand item; the tech has TECH_TEXT only for its own entry
    expect(document.querySelector('.action-card-help [aria-label="Help: Alan Turing"]')).not.toBeNull()
  })

  it('links a tech-backed action name to the Tech content in Research', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    try {
      renderPanel(viewWith([{ ...READY, techName: 'Chivalry' }]))
      expect(screen.getByRole('tab', { name: /^Research/ }).getAttribute('aria-selected')).toBe('false')
      fireEvent.click(screen.getByRole('button', { name: 'Show Chivalry in the tech panel' }))
      expect(screen.getByRole('tab', { name: /^Research/ }).getAttribute('aria-selected')).toBe('true')
      await waitFor(() => expect(scrolled).toContain(document.getElementById('techs')))
      // The content is not a collapsible panel, so there is nothing to open.
      expect(document.getElementById('techs-content')).toBeNull()
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('links a social-policy action name to the social policy panel, opening it', async () => {
    localStorage.setItem('civ.panel.social-policy', 'false')
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function () {}
    const expansionism: Action = {
      action: 'expansionism',
      label: 'Expansionism',
      phase: 'SOT',
      group: 'Social policies',
      status: 'ready',
      reason: 'Gain 2 trade.',
      repeatable: false,
    }
    try {
      render(
        <>
          <PhaseActionsPanel
            gameId="game-1"
            view={{
              ...viewWith([expansionism]),
              activeTurn: { turnNumber: 3, waitingFor: [{ username: 'Alice', phase: 'SOT' }] },
            } as unknown as PlayerView}
            busy={false}
            readOnly={false}
            run={run}
            initialPhase="SOT"
          />
          <CollapsiblePanel id="social-policy" title="Social policy">
            <p>The policy cards</p>
          </CollapsiblePanel>
        </>,
      )
      expect(document.getElementById('social-policy-content')?.hidden).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'Show Expansionism in the social policy panel' }))
      await waitFor(() => expect(document.getElementById('social-policy-content')?.hidden).toBe(false))
      expect(localStorage.getItem('civ.panel.social-policy')).toBe('true')
    } finally {
      Element.prototype.scrollIntoView = original
      localStorage.removeItem('civ.panel.social-policy')
    }
  })

  it('has no group and no box when no action is listed', () => {
    render(<WithFlow view={withYou(viewWith([]), { cities: [cityOf()], buildOptions: [buildOptionsOf()] })} />)
    expect(screen.queryByRole('region', { name: 'Possible actions' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Culture track' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Resource abilities' })).toBeNull()
  })
})

describe('Build and Start Building Program on a city card', () => {
  it('share one row of buttons, and the picker opens under it', () => {
    const view = withYou(viewWith([]), {
      cities: [cityOf()],
      buildOptions: [buildOptionsOf()],
      cityActions: [
        {
          cityPieceId: 'city-1',
          label: 'Capital D5',
          startBuildingProgram: { status: 'ready', reason: 'Ready.', hasMarker: false },
          devoteToTheArts: { status: 'ready', reason: 'Ready.', culture: 1, parts: [], notes: [], scouts: [] },
          harvest: { status: 'unavailable', reason: 'Nothing to harvest.', choices: [], notes: [] },
        },
      ],
    })
    render(<WithFlow view={view} />)
    const build = screen.getByRole('button', { name: 'Build in Capital D5' })
    const start = screen.getByRole('button', { name: 'Start Building Program in Capital D5' })
    const row = build.closest('.city-buttons')
    expect(row).not.toBeNull()
    expect(row?.contains(start)).toBe(true)

    fireEvent.click(build)
    const picker = screen.getByRole('region', { name: 'Build in Capital D5' })
    expect(row?.contains(picker)).toBe(false)
    expect(row?.compareDocumentPosition(picker)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

describe('after Advance culture', () => {
  const READY_ADVANCE = advance('ready', 'Advance to space 4 (culture I event): 3 culture.')
  const handSection = (): HTMLElement => {
    const section = document.getElementById('hand-content')?.closest('section')
    if (section === null || section === undefined) throw new Error('hand missing')
    return section
  }
  const scrolls = (): HTMLElement[] => {
    const scrolled: HTMLElement[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this as HTMLElement)
    }
    return scrolled
  }
  const page = (view: PlayerView): React.JSX.Element => (
    <>
      <AssistedActionsPanel gameId="game-1" view={view} busy={false} readOnly={false} run={run} />
      <CollapsiblePanel id="hand" title="Your hand (0)" defaultOpen>
        <p>cards</p>
      </CollapsiblePanel>
    </>
  )
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it('scrolls to Your hand once the advance has gone through', async () => {
    const scrolled = scrolls()
    vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    render(page(viewWith([READY_ADVANCE])))
    expect(scrolled).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    await waitFor(() => expect(scrolled).toEqual([handSection()]))
  })

  it('does not scroll when the advance is refused, or for another action', async () => {
    const scrolled = scrolls()
    const perform = vi.spyOn(api, 'performAction').mockRejectedValueOnce(new ApiError(422, 'REFUSED', 'No.'))
    perform.mockResolvedValue({} as PlayerView)
    render(page(viewWith([READY_ADVANCE, READY])))

    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(scrolled).toHaveLength(0)
  })

  it('waits while a card choice is open, and goes to Your hand when it has been kept', async () => {
    const scrolled = scrolls()
    vi.spyOn(api, 'performAction').mockResolvedValue({} as PlayerView)
    const { rerender } = render(page(viewWith([READY_ADVANCE])))
    fireEvent.click(screen.getByRole('button', { name: 'Advance culture' }))
    // The advance comes back with a choice to make, which is above the hand
    rerender(page(viewWithRewards([reward()], [READY_ADVANCE])))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(scrolled).toHaveLength(0)

    rerender(page(viewWithRewards([], [READY_ADVANCE], 6)))
    await waitFor(() => expect(scrolled).toEqual([handSection()]))
  })
})

describe('Friendly Workers (#421)', () => {
  const friendly: Action = {
    action: 'friendlyWorkers',
    label: 'Friendly Workers',
    phase: 'CM',
    group: 'Villages',
    buttonText: 'Use Friendly Workers (+4 production)',
    status: 'ready',
    reason: 'Discard the village: one city produces 4 extra production this turn.',
    repeatable: true,
  } as unknown as Action

  it('is listed under Villages, asks for a city and sends cityPieceId as args', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const view = withYou(viewWith([friendly]), { cities: [cityOf(), cityOf({ pieceId: 'city-2', label: 'City F6', estimate: 3 })] })
    renderPanel(view)
    expect(screen.getByRole('region', { name: 'Villages' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Use Friendly Workers/ }))
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'city-2' } })
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'OK' }))
    await waitFor(() => expect(send).toHaveBeenCalled())
    expect(send.mock.calls[0]?.slice(1, 5)).toEqual(['friendlyWorkers', expect.any(String), 5, { cityPieceId: 'city-2' }])
  })
})

describe('The Great Wall (#432)', () => {
  const greatWallAction: Action = {
    action: 'sot:greatWall',
    label: 'The Great Wall',
    phase: 'SOT',
    group: 'Wonders',
    status: 'ready',
    reason: 'Build City Walls in one of your unwalled cities for free, turning its marker over to its walled side.',
    repeatable: false,
  } as unknown as Action

  it('offers only unwalled cities in the picker, updates the summary, and sends cityPieceId as args', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const view = {
      ...withYou(viewWith([greatWallAction]), {
        cities: [
          cityOf({ pieceId: 'city-walled', label: 'Capital D5' }),
          cityOf({ pieceId: 'city-plain', label: 'City F6' }),
          cityOf({ pieceId: 'city-plain-2', label: 'Metropolis G7' }),
        ],
      }),
      board: {
        pieces: [
          { id: 'city-walled', category: 'city', assetId: 'cities/redcapitalwalled2' },
          { id: 'city-plain', category: 'city', assetId: 'cities/redcity2' },
          { id: 'city-plain-2', category: 'city', assetId: 'cities/redmetropolis2' },
        ],
      },
    } as unknown as PlayerView

    render(
      <AssistedActionButton
        gameId="game-1"
        view={view}
        action="sot:greatWall"
        busy={false}
        readOnly={false}
        run={run}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Use The Great Wall' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByRole('option').map((option) => option.textContent)).toEqual(['City F6', 'Metropolis G7'])
    expect(send).not.toHaveBeenCalled()

    fireEvent.change(within(dialog).getByLabelText('City'), { target: { value: 'city-plain-2' } })
    expect(within(dialog).getByText('Build City Walls in Metropolis G7')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'OK' }))
    await waitFor(() => expect(send).toHaveBeenCalled())
    expect(send.mock.calls[0]?.slice(1, 5)).toEqual(['sot:greatWall', expect.any(String), 5, { cityPieceId: 'city-plain-2' }])
  })

  it('shows an inline hint without opening a dialog when all cities already have walls', () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const view = {
      ...withYou(viewWith([greatWallAction]), {
        cities: [cityOf({ pieceId: 'city-walled', label: 'Capital D5' })],
      }),
      board: {
        pieces: [{ id: 'city-walled', category: 'city', assetId: 'cities/redcapitalwalled2' }],
      },
    } as unknown as PlayerView

    render(
      <AssistedActionButton
        gameId="game-1"
        view={view}
        action="sot:greatWall"
        busy={false}
        readOnly={false}
        run={run}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Use The Great Wall' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByText('None of your cities on the map can receive City Walls.')).toBeTruthy()
  })
})
