// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { hasActionsPanel, resetPendingRequestIds } from './AssistedActions.js'
import type { Run } from './GameView.js'
import { goToPanel } from './PhaseSummary.js'
import { PHASE_GUIDE, PhaseActionsPanel, currentPhaseOf, phaseStatusText } from './PhaseTabs.js'

const originalScrollIntoView = Element.prototype.scrollIntoView

beforeEach(() => {
  localStorage.setItem('civ.panel.actions', 'true')
  vi.spyOn(api, 'availableTechs').mockResolvedValue([])
  resetPendingRequestIds()
})
afterEach(() => {
  cleanup()
  Element.prototype.scrollIntoView = originalScrollIntoView
  localStorage.removeItem('civ.panel.actions')
  vi.restoreAllMocks()
})

type Action = NonNullable<PlayerView['you']>['availableActions'][number]

const chivalry: Action = {
  action: 'chivalry',
  label: 'Chivalry',
  phase: 'CM',
  group: 'Resource abilities',
  status: 'ready',
  reason: 'Ready to use.',
  repeatable: true,
}
const advance: Action = {
  action: 'cultureAdvance',
  label: 'Culture advance',
  phase: 'CM',
  group: 'Culture track',
  status: 'ready',
  reason: 'Advance to space 1.',
  repeatable: true,
}

type Phase = 'SOT' | 'TRADE' | 'CM' | 'MOVEMENT' | 'RESEARCH'

function viewIn(
  phase: Phase | null,
  actions: readonly Action[] = [chivalry, advance],
  extra: Record<string, unknown> = {},
): PlayerView {
  return {
    rev: 4,
    you: {
      playerId: 'me',
      username: 'Alice',
      civilization: { name: 'Romans' },
      cities: [],
      tradeEstimate: { current: 0, cities: 0, collected: false, ceiling: 27, total: 0, set: true },
      stats: { trade: 0 },
      availableActions: actions,
      pendingRewards: [],
      techsChosen: [],
      pyramidPlacements: [],
      socialPolicies: [],
      ...extra,
    },
    activeTurn: {
      turnNumber: 3,
      waitingFor: phase === null ? [] : [{ username: 'Alice', phase }],
    },
    opponents: [],
  } as unknown as PlayerView
}

const run: Run = async (action) => {
  await action()
}

const renderPanel = (view: PlayerView, props: { readOnly?: boolean } = {}) =>
  render(
    <PhaseActionsPanel
      gameId="g1"
      view={view}
      busy={false}
      readOnly={props.readOnly ?? false}
      run={run}
    />,
  )

const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name })
const selected = (): string =>
  within(screen.getByRole('tablist', { name: 'Phases of the turn' }))
    .getAllByRole('tab')
    .filter((candidate) => candidate.getAttribute('aria-selected') === 'true')
    .map((candidate) => candidate.textContent)
    .join('|')

describe('the phase tabs', () => {
  it('has one tab for each of the five phases, in turn order', () => {
    renderPanel(viewIn('SOT'))
    expect(screen.getAllByRole('tab').map((candidate) => candidate.textContent?.replace(/ \((now|done)\)/g, ''))).toEqual([
      'Start of turn',
      'Trade',
      'City management',
      'Movement',
      'Research',
    ])
    expect(screen.getByRole('tablist', { name: 'Phases of the turn' })).toBeTruthy()
  })

  it('opens the tab of the phase the viewer is in, and says which ones are done', () => {
    renderPanel(viewIn('CM'))
    expect(selected()).toBe('City management (now)')
    expect(tab(/^Start of turn/).textContent).toContain('(done)')
    expect(tab(/^Trade/).textContent).toContain('(done)')
    expect(tab(/^Movement/).textContent).not.toContain('(done)')
    expect(screen.getByText('This is your current phase.')).toBeTruthy()
  })

  it('opens Start of turn when the viewer has no phase waiting, and says every phase is finished', () => {
    renderPanel(viewIn(null))
    expect(selected()).toBe('Start of turn (done)')
    expect(screen.getByText('You have finished every phase of this turn.')).toBeTruthy()
  })

  it('shows what the open phase is for', () => {
    renderPanel(viewIn('SOT'))
    expect(screen.getByText(PHASE_GUIDE.SOT)).toBeTruthy()
    fireEvent.click(tab(/^Movement/))
    expect(screen.getByText(PHASE_GUIDE.MOVEMENT)).toBeTruthy()
    expect(screen.queryByText(PHASE_GUIDE.SOT)).toBeNull()
  })

  it('lets any tab be opened, and says whether the phase is over or still to come', () => {
    renderPanel(viewIn('TRADE'))
    fireEvent.click(tab(/^Start of turn/))
    expect(screen.getByText('You have finished this phase.')).toBeTruthy()
    fireEvent.click(tab(/^Research/))
    expect(
      screen.getByText('Not yet: you are in trade. This phase opens when you mark the earlier ones done.'),
    ).toBeTruthy()
  })

  it('keeps the existing actions in City Management and nowhere else', () => {
    renderPanel(viewIn('CM'))
    expect(screen.getByRole('button', { name: 'Use Chivalry' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Advance culture' })).toBeTruthy()
    for (const name of [/^Start of turn/, /^Trade/, /^Movement/, /^Research/]) {
      fireEvent.click(tab(name))
      expect(screen.queryByRole('button', { name: 'Use Chivalry' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Advance culture' })).toBeNull()
    }
    fireEvent.click(tab(/^City management/))
    expect(screen.getByRole('button', { name: 'Use Chivalry' })).toBeTruthy()
  })

  it('groups the City Management actions under their headings', () => {
    renderPanel(viewIn('CM'))
    const tabPanel = screen.getByRole('tabpanel')
    expect(within(tabPanel).getByRole('heading', { name: 'Resource abilities' })).toBeTruthy()
    expect(within(tabPanel).getByRole('heading', { name: 'Culture track' })).toBeTruthy()
    expect(within(tabPanel).getByRole('heading', { name: 'Your cities' })).toBeTruthy()
  })

  it('follows the viewer to the next phase, and stays where it is when the phase does not change', () => {
    const { rerender } = renderPanel(viewIn('SOT'))
    expect(selected()).toBe('Start of turn (now)')
    fireEvent.click(tab(/^Research/))
    rerender(
      <PhaseActionsPanel gameId="g1" view={viewIn('SOT', [], { rev: 5 })} busy={false} readOnly={false} run={run} />,
    )
    expect(selected()).toBe('Research')

    rerender(<PhaseActionsPanel gameId="g1" view={viewIn('TRADE')} busy={false} readOnly={false} run={run} />)
    expect(selected()).toBe('Trade (now)')
  })

  it('moves between tabs with the arrow keys, Home and End', () => {
    renderPanel(viewIn('SOT'))
    fireEvent.keyDown(tab(/^Start of turn/), { key: 'ArrowRight' })
    expect(selected()).toBe('Trade')
    expect(document.activeElement).toBe(tab(/^Trade/))
    fireEvent.keyDown(tab(/^Trade/), { key: 'End' })
    expect(selected()).toBe('Research')
    fireEvent.keyDown(tab(/^Research/), { key: 'ArrowRight' })
    expect(selected()).toBe('Start of turn (now)')
    fireEvent.keyDown(tab(/^Start of turn/), { key: 'ArrowLeft' })
    expect(selected()).toBe('Research')
    fireEvent.keyDown(tab(/^Research/), { key: 'Home' })
    expect(selected()).toBe('Start of turn (now)')
  })

  it('has exactly one tab in the tab order, the selected one', () => {
    renderPanel(viewIn('CM'))
    const focusable = screen.getAllByRole('tab').filter((candidate) => candidate.getAttribute('tabindex') === '0')
    expect(focusable).toHaveLength(1)
    expect(focusable[0]).toBe(tab(/^City management/))
  })

  it('links each tab to its panel', () => {
    renderPanel(viewIn('CM'))
    const open = tab(/^City management/)
    const panel = screen.getByRole('tabpanel')
    expect(open.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.getAttribute('aria-labelledby')).toBe(open.id)
  })

  it('shows the waiting card choice above the tabs, whichever tab is open', () => {
    const reward = {
      id: 'adv-1',
      kind: 'event',
      level: 1,
      step: 2,
      keep: 1,
      candidates: [
        { id: 'c1', kind: 'cultureI', name: 'Library Fire', hidden: false, sheetName: 'CULTURE_1', itemNumber: 1, description: null, used: false, ownerId: 'me' },
      ],
    }
    renderPanel(viewIn('SOT', [], { pendingRewards: [reward] }))
    expect(selected()).toBe('Start of turn (now)')
    expect(screen.getByRole('heading', { name: 'Choose a card to keep' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Your actions \(1 choice waiting\)/ })).toBeTruthy()
  })

  it('asks for the Spanish free building above the tabs, in any phase, and counts it as a choice waiting', () => {
    const spanish = {
      status: 'ready',
      reason: 'Build one basic building in one of your cities for free, unlocked or not (1 of 1 left).',
      choices: [{ assetId: 'buildings/bank', label: 'Bank', squares: [{ cityPieceId: 'c1', cityLabel: 'Capital B3', column: 2, row: 2, label: 'C3' }] }],
    }
    const startOfTurn = {
      government: { status: 'ready', reason: 'You may change government once in your Start of Turn.', current: 'Despotism', options: [], canEnterAnarchy: true },
      feudalism: null,
      giannini: null,
      spanish,
      tajMahal: null,
      greatWall: null,
      hangingGardens: null,
      invest: { status: 'ready', reason: 'Invest one coin token this turn.', coins: [], cards: [], totalCoins: 0 },
      cityLimit: { have: 2, max: 2 },
      cities: [],
      scouts: [],
      techGrants: [],
    }
    renderPanel(viewIn('MOVEMENT', [], { startOfTurn }))
    expect(selected()).toMatch(/^Movement/)
    expect(screen.getAllByRole('region', { name: 'Spanish: a free building' })).toHaveLength(1)
    expect(screen.getByRole('heading', { name: /Your actions \(1 choice waiting\)/ })).toBeTruthy()
    // Not repeated in the Start of Turn tab
    fireEvent.click(tab(/^Start of turn/))
    expect(screen.getAllByRole('region', { name: 'Spanish: a free building' })).toHaveLength(1)
  })

  it('lists the cards that can be played in the open phase, and the any-time ones in every tab', () => {
    const counterfeiters = {
      itemId: 'c1',
      name: 'Counterfeiters',
      kind: 'culture',
      description: 'Start of Turn: Choose another player.',
      timings: ['SOT'],
      targets: { kind: 'players', min: 1, max: 1 },
      prompt: 'Which player discards a coin token?',
      resources: [],
      passive: false,
      discards: true,
      coinSources: [],
      substituteResources: [],
      status: 'ready',
      reason: 'Can be played in start of turn, which you are in.',
    }
    const bread = {
      ...counterfeiters,
      itemId: 'c2',
      name: 'Bread and Circuses',
      description: 'Any Time: Cancel a culture event targeting you.',
      timings: ['ANY'],
    }
    renderPanel(viewIn('SOT', [], { playableCards: [counterfeiters, bread] }))
    expect(screen.getByRole('button', { name: 'Play Counterfeiters' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Play Bread and Circuses' })).toBeTruthy()
    for (const name of [/^Trade/, /^City management/, /^Movement/, /^Research/]) {
      fireEvent.click(tab(name))
      expect(screen.queryByRole('button', { name: 'Play Counterfeiters' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Play Bread and Circuses' })).toBeTruthy()
    }
  })

  it('puts the policy buttons and the government and investment choices in Start of turn only', () => {
    const expansionism: Action = {
      action: 'expansionism',
      label: 'Expansionism',
      phase: 'SOT',
      group: 'Social policies',
      status: 'ready',
      reason: 'Gain 2 trade: 1 for each of your 2 cities and 1 for each of your 0 city-states.',
      repeatable: false,
    }
    const startOfTurn = {
      government: { status: 'ready', reason: 'You may change government once in your Start of Turn.', current: 'Despotism', options: [], canEnterAnarchy: true },
      feudalism: null,
      giannini: null,
      spanish: null,
      tajMahal: null,
      greatWall: null,
      hangingGardens: null,
      invest: {
        status: 'ready',
        reason: 'Invest one coin token this turn.',
        coins: [{ key: 'sheet', label: 'Sheet', coins: 1 }],
        cards: [{ key: 'infra', label: 'Infrastructure', ability: 'Your cities produce +1/+2/+3 production.', thresholds: [1, 2, 3], markers: 0 }],
        totalCoins: 1,
      },
      cityLimit: { have: 2, max: 2 },
      cities: [],
      scouts: [],
      techGrants: [],
    }
    renderPanel(viewIn('SOT', [expansionism, chivalry], { startOfTurn }))
    expect(screen.getByRole('button', { name: 'Use Expansionism' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Social policies' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Change government' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Invest a coin' })).toBeTruthy()
    // The City Management ability is not in this tab
    expect(screen.queryByRole('button', { name: 'Use Chivalry' })).toBeNull()
    fireEvent.click(tab(/^City management/))
    expect(screen.queryByRole('button', { name: 'Use Expansionism' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Change government' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Invest a coin' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Use Chivalry' })).toBeTruthy()
  })

  it('renders nothing for a spectator', () => {
    const { container } = renderPanel({ rev: 1, you: null, activeTurn: null, opponents: [] } as unknown as PlayerView)
    expect(container.textContent).toBe('')
  })

  it('keeps a replay or a locked game from ordering anything in the cities or pressing an action', () => {
    renderPanel(viewIn('CM'), { readOnly: true })
    expect(screen.getByRole('heading', { name: 'Your cities' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Build/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Start Building Program/ })).toBeNull()
    expect((screen.getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    renderPanel(viewIn('CM'))
    expect((screen.getByRole('button', { name: 'Use Chivalry' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('marks no phase done before the game has started', () => {
    renderPanel({ ...viewIn('SOT'), activeTurn: null } as unknown as PlayerView)
    expect(screen.getByText('Waiting for players')).toBeTruthy()
    expect(screen.queryByText('(done)', { exact: false })).toBeNull()
    expect(screen.getByText('The game has not started yet. The phases open when it does.')).toBeTruthy()
  })

  it('names whose turn it is under the title', () => {
    renderPanel(viewIn('CM'))
    expect(screen.getByText('Turn 3 · Your turn — city management phase')).toBeTruthy()
    cleanup()
    const behind = viewIn('CM')
    ;(behind.activeTurn as { waitingFor: unknown }).waitingFor = [
      { username: 'Bob', phase: 'SOT' },
      { username: 'Alice', phase: 'CM' },
    ]
    renderPanel(behind)
    expect(screen.getByText("Turn 3 · Bob's turn — start of turn phase")).toBeTruthy()
  })

  it('asks before an action out of turn, and a no sends nothing', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const behind = viewIn('CM')
    ;(behind.activeTurn as { waitingFor: unknown }).waitingFor = [
      { username: 'Bob', phase: 'SOT' },
      { username: 'Alice', phase: 'CM' },
    ]
    renderPanel(behind)
    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
    expect(confirm).toHaveBeenCalledWith('It is not your turn. Bob is up. Do it anyway?')
    expect(fetchSpy).not.toHaveBeenCalled()
    cleanup()
    confirm.mockClear()
    renderPanel(viewIn('CM'))
    fireEvent.click(screen.getByRole('button', { name: 'Use Chivalry' }))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('says it is not your turn, but not in an ended game or on your own turn', () => {
    const behind = viewIn('CM')
    ;(behind.activeTurn as { waitingFor: unknown }).waitingFor = [
      { username: 'Bob', phase: 'SOT' },
      { username: 'Alice', phase: 'CM' },
    ]
    const line = 'It is not your turn. Bob is up.'
    renderPanel(behind)
    expect(screen.getByText(line)).toBeTruthy()
    cleanup()
    renderPanel({ ...behind, active: false })
    expect(screen.queryByText(line)).toBeNull()
    cleanup()
    renderPanel(viewIn('CM'))
    expect(screen.queryByText(/^It is not your turn/)).toBeNull()
  })

  it('does not ask "not your turn" for a card that is ready in any player\'s movement', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const play = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as never)
    const behind = viewIn('CM')
    ;(behind.activeTurn as { waitingFor: unknown }).waitingFor = [
      { username: 'Bob', phase: 'SOT' },
      { username: 'Alice', phase: 'CM' },
    ]
    ;(behind.you as unknown as { playableCards: unknown }).playableCards = [
      {
        itemId: 'd1', name: 'Defection', kind: 'culture', description: 'Movement: Kill the chosen figure.', inEffect: false,
        timings: ['MOVEMENT'], targets: { kind: 'none' }, prompt: '', resources: [], automatic: null, passive: false,
        discards: true, coinSources: [], substituteResources: [], status: 'ready', reason: 'Ready.', anyPlayersMovement: true,
      },
    ]
    renderPanel(behind)
    const list = screen.getByRole('region', { name: 'Cards you can play' })
    fireEvent.click(within(list).getByRole('button', { name: /^Play/ }))
    const second = within(list).queryByRole('button', { name: 'Confirm play' })
    if (second !== null) fireEvent.click(second)
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('puts focus on the panel when the control that had it goes away', () => {
    const { rerender } = renderPanel(viewIn('CM'))
    const again = (view: PlayerView) =>
      rerender(<PhaseActionsPanel gameId="g1" view={view} busy={false} readOnly={false} run={run} />)
    const button = screen.getByRole('button', { name: 'Use Chivalry' })
    button.focus()
    // A press changes the page before the answer comes (the button is disabled while busy): that is a render
    again(viewIn('CM', [chivalry, advance], { rev: 5 }))
    expect(document.activeElement).toBe(button)
    again(viewIn('CM', [advance], { rev: 6 }))
    expect(screen.queryByRole('button', { name: 'Use Chivalry' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Your actions' }))
  })

  it('does not take focus after a click elsewhere on the page ended it in the panel', () => {
    const { rerender } = renderPanel(viewIn('CM'))
    screen.getByRole('button', { name: 'Use Chivalry' }).focus()
    fireEvent.pointerDown(document.body)
    ;(document.activeElement as HTMLElement).blur()
    rerender(<PhaseActionsPanel gameId="g1" view={viewIn('CM', [advance], { rev: 6 })} busy={false} readOnly={false} run={run} />)
    expect(document.activeElement).toBe(document.body)
  })

  it('leaves focus alone when it was not in the panel', () => {
    const { rerender } = renderPanel(viewIn('CM'))
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    rerender(<PhaseActionsPanel gameId="g1" view={viewIn('CM', [advance], { rev: 6 })} busy={false} readOnly={false} run={run} />)
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })
})

describe('a free tech arriving', () => {
  // Trade is the open tab, so the Research tab (and its Tech panel) is initially unmounted.
  const withGrants = (count: number): PlayerView =>
    viewIn('TRADE', [], {
      startOfTurn: {
        techGrants: Array.from({ length: count }, (_, index) => ({ id: `g${index}`, source: 'Atlantis', level: null, usableNow: true })),
      },
    })

  const renderGrants = (view: PlayerView) => {
    const rendered = render(
      <PhaseActionsPanel gameId="g1" view={view} busy={false} readOnly={false} run={run} />,
    )
    return { ...rendered, again: (next: PlayerView) => rendered.rerender(
      <PhaseActionsPanel gameId="g1" view={next} busy={false} readOnly={false} run={run} />,
    ) }
  }

  it('opens the popup to choose the tech when a grant arrives, and not for one that was already there', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const { again } = renderGrants(withGrants(1))
    expect(selected()).toBe('Trade (now)')
    expect(screen.queryByRole('dialog')).toBeNull()

    again(withGrants(2))
    expect(await screen.findByRole('dialog', { name: 'Learn a free tech (Atlantis)' })).toBeTruthy()
    // The page stays where it was: no jump to the tech tree
    expect(selected()).toBe('Trade (now)')
    expect(scroll).not.toHaveBeenCalled()

    // Closing it keeps it closed on a refresh with the same grants, and using one up does not open it again
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    again(withGrants(2))
    again(withGrants(1))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the next popup when the first is closed if two free techs arrive together, and not for one that went away', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const grantsOf = (...ids: string[]): PlayerView =>
      viewIn('TRADE', [], { startOfTurn: { techGrants: ids.map((id) => ({ id, source: `Source ${id}`, level: null, usableNow: true })) } })
    const { again } = renderGrants(grantsOf('a'))
    again(grantsOf('a', 'b', 'c'))
    expect(await screen.findByRole('dialog', { name: 'Learn a free tech (Source b)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('dialog', { name: 'Learn a free tech (Source c)' })).toBeTruthy()
    // c is used up while its popup is open: the popup goes, and nothing is left waiting
    again(grantsOf('a'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    again(grantsOf('a'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(screen.queryByRole('dialog')).toBeNull()
    // A free tech that comes back (an undo) is a new arrival and opens its popup once
    again(grantsOf('a', 'c'))
    expect(await screen.findByRole('dialog', { name: 'Learn a free tech (Source c)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the next popup open when the learn that closed the first one has already refreshed the grants', async () => {
    const pottery = {
      id: 'tech-Pottery', name: 'Pottery', level: 1, hidden: false, itemNumber: 1, description: null, used: false, ownerId: 'me',
      sheetName: 'LEVEL_1_TECH', kind: 'tech', type: null,
    }
    vi.spyOn(api, 'availableTechs').mockResolvedValue([pottery] as never)
    vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    vi.spyOn(api, 'revealTech').mockResolvedValue({} as PlayerView)
    const grantsOf = (...ids: string[]): PlayerView =>
      viewIn('TRADE', [], { startOfTurn: { techGrants: ids.map((id) => ({ id, source: `Source ${id}`, level: null, usableNow: true })) } })
    const rendered = render(<PhaseActionsPanel gameId="g1" view={grantsOf('a')} busy={false} readOnly={false} run={run} />)
    // The page's run reloads the view (the spent grant is gone) before it returns, as GameView.run does
    const reloading: Run = async (action) => {
      await action()
      rendered.rerender(<PhaseActionsPanel gameId="g1" view={grantsOf('a', 'c')} busy={false} readOnly={false} run={reloading} />)
    }
    rendered.rerender(<PhaseActionsPanel gameId="g1" view={grantsOf('a', 'b', 'c')} busy={false} readOnly={false} run={reloading} />)
    await screen.findByRole('dialog', { name: 'Learn a free tech (Source b)' })
    fireEvent.click(await screen.findByText('Pottery'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    // b is learned and gone: c is next, and stays open
    expect(await screen.findByRole('dialog', { name: 'Learn a free tech (Source c)' })).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getByRole('dialog', { name: 'Learn a free tech (Source c)' })).toBeTruthy()
  })

  it('does not open it for a free tech that cannot be used up now', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const { again } = renderGrants(withGrants(1))
    again(
      viewIn('TRADE', [], {
        startOfTurn: { techGrants: [{ id: 'g0', source: 'Atlantis', level: null }, { id: 'cm', source: 'Education', level: null, phase: 'CM', usableNow: false }] },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('does not take the page there when the viewer returns from a replayed revision', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const replay = viewIn('TRADE', [], { startOfTurn: null })
    const { again } = renderGrants(withGrants(1))
    again(replay)
    again(withGrants(1))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(scroll).not.toHaveBeenCalled()
  })
})

describe('the Tech panel in Research', () => {
  it('sits inside the Research tab below the cards that can be played there', () => {
    const card = {
      itemId: 'c1',
      name: 'Counterfeiters',
      kind: 'culture',
      description: 'Research: draw a card.',
      timings: ['RESEARCH'],
      targets: { kind: 'none' },
      prompt: '',
      resources: [],
      passive: false,
      discards: true,
      coinSources: [],
      substituteResources: [],
      status: 'ready',
      reason: 'Can be played in Research.',
    }
    renderPanel(viewIn('RESEARCH', [], { playableCards: [card] }))

    const panel = document.getElementById('phase-panel-RESEARCH') as HTMLElement
    const cards = within(panel).getByRole('heading', { name: 'Cards you can play' })
    const techs = document.getElementById('techs') as HTMLElement
    expect(techs.closest('#phase-panel-RESEARCH')).toBe(panel)
    expect(cards.compareDocumentPosition(techs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The tech panel's own content, without a collapsible wrapper or its title.
    expect(within(techs).getByRole('button', { name: 'Level 1' })).toBeTruthy()
    expect(within(techs).queryByRole('button', { name: /^Techs/ })).toBeNull()
    expect(document.getElementById('techs-content')).toBeNull()
  })

  it('is not on the page while another tab is open', () => {
    renderPanel(viewIn('SOT'))
    expect(document.getElementById('techs')).toBeNull()
    fireEvent.click(tab(/^Research/))
    expect(document.getElementById('techs')).toBeTruthy()
    fireEvent.click(tab(/^Start of turn/))
    expect(document.getElementById('techs')).toBeNull()
  })

  it('opens Your actions and Research from a tech link when both are closed or on another phase', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    localStorage.setItem('civ.panel.actions', 'false')
    renderPanel(viewIn('SOT'))
    expect(document.getElementById('actions-content')?.hidden).toBe(true)
    goToPanel('techs')

    await waitFor(() => expect(document.getElementById('actions-content')?.hidden).toBe(false))
    expect(selected()).toBe('Research')
    expect(localStorage.getItem('civ.panel.actions')).toBe('true')
    await waitFor(() => expect(scroll).toHaveBeenCalled())
  })

  it('waits for Your actions to open before scrolling when Research is already selected', async () => {
    const scroll = vi.fn(function (this: Element) {
      expect(document.getElementById('actions-content')?.hidden).toBe(false)
      return this
    })
    Element.prototype.scrollIntoView = scroll
    localStorage.setItem('civ.panel.actions', 'false')
    renderPanel(viewIn('RESEARCH'))
    expect(document.getElementById('phase-tab-RESEARCH')?.getAttribute('aria-selected')).toBe('true')
    expect(document.getElementById('actions-content')?.hidden).toBe(true)

    goToPanel('techs')

    expect(scroll).not.toHaveBeenCalled()
    await waitFor(() => expect(scroll).toHaveBeenCalledOnce())
  })
})

describe('buttons with their own text', () => {
  it('says what the button does when the action names it, without a second name beside it', () => {
    const cristo: Action = {
      action: 'sot:cristoRedentor:2',
      label: 'Cristo Redentor, level II events',
      buttonText: 'Cristo Redentor: draw two level II events',
      phase: 'SOT',
      group: 'Wonders',
      status: 'ready',
      reason: 'Draw two culture II cards. You keep both.',
      repeatable: false,
    }
    renderPanel(viewIn('SOT', [cristo]))
    expect(screen.getByRole('button', { name: 'Cristo Redentor: draw two level II events' })).toBeTruthy()
    expect(screen.queryByText('Cristo Redentor, level II events')).toBeNull()
  })
})

describe('Military Tradition\'s free unit', () => {
  const free: Action = {
    action: 'militaryTradition:infantry',
    label: 'Military Tradition: free infantry unit',
    buttonText: 'Military Tradition: draw a free infantry unit',
    phase: 'ANY',
    group: 'Social policies',
    status: 'ready',
    reason: 'Ready to use.',
    repeatable: false,
  }
  const name = 'Military Tradition: draw a free infantry unit'

  it('is asked for once, above the tabs, and counted as a waiting choice', () => {
    renderPanel(viewIn('SOT', [free]))
    expect(within(screen.getByRole('region', { name: 'Free unit' })).getByRole('button', { name })).toBeTruthy()
    expect(screen.getAllByRole('button', { name })).toHaveLength(1)
    expect(screen.getByText('Your actions (1 choice waiting)')).toBeTruthy()
  })

  it('is not there when no army was just built', () => {
    renderPanel(viewIn('SOT', [{ ...free, status: 'unavailable' }]))
    expect(screen.queryByRole('region', { name: 'Free unit' })).toBeNull()
    expect(screen.queryByRole('button', { name })).toBeNull()
  })
})

describe('currentPhaseOf and phaseStatusText', () => {
  it('reads the viewer from the waiting list by username', () => {
    const view = {
      you: { username: 'Alice' },
      activeTurn: {
        waitingFor: [
          { username: 'Bob', phase: 'SOT' },
          { username: 'Alice', phase: 'MOVEMENT' },
        ],
      },
    } as unknown as PlayerView
    expect(currentPhaseOf(view)).toBe('MOVEMENT')
  })

  it('is null for a spectator, without an active turn, and when the viewer is not waited for', () => {
    expect(currentPhaseOf({ you: null, activeTurn: { waitingFor: [] } } as unknown as PlayerView)).toBeNull()
    expect(currentPhaseOf({ you: { username: 'Alice' }, activeTurn: null } as unknown as PlayerView)).toBeNull()
    expect(
      currentPhaseOf({
        you: { username: 'Alice' },
        activeTurn: { waitingFor: [{ username: 'Bob', phase: 'SOT' }] },
      } as unknown as PlayerView),
    ).toBeNull()
  })

  it('words the three cases', () => {
    expect(phaseStatusText('CM', 'CM')).toBe('This is your current phase.')
    expect(phaseStatusText('SOT', 'CM')).toBe('You have finished this phase.')
    expect(phaseStatusText('RESEARCH', 'CM')).toMatch(/^Not yet: you are in city management/)
    expect(phaseStatusText('SOT', null)).toBe('You have finished every phase of this turn.')
  })
})

describe('the Setup tab (#374)', () => {
  type Setup = NonNullable<NonNullable<PlayerView['you']>['setup']>
  const GATE = 'Finish your setup before Start of Turn can be marked done: still to do: capital. Open the Setup tab.'
  const setupOf = (blocksTurn: string | null = GATE, steps: Setup['steps'] = [], passed = false): Setup => ({
    blocksTurn,
    passed,
    steps: [
      { id: 'capital', label: 'Capital', status: 'todo', reason: 'Place your capital.', squares: [], canUndo: false, undoReason: null, items: [] },
      { id: 'government', label: 'Government', status: 'auto', reason: 'Romans start with Despotism.', squares: [], canUndo: false, undoReason: null, items: [] },
      ...steps,
    ],
  })
  const withSetup = (phase: Phase | null, setup: Setup | null, extra: Record<string, unknown> = {}): PlayerView =>
    viewIn(phase, [chivalry, advance], { setup, ...extra })
  const tabLabels = (): (string | null | undefined)[] => screen.getAllByRole('tab').map((candidate) => candidate.textContent?.replace(/ \((now|done|to do)\)/g, ''))

  it('is the first tab, open first, while the engine projects a setup', () => {
    renderPanel(withSetup('SOT', setupOf()))

    expect(tabLabels()).toEqual(['Setup', 'Start of turn', 'Trade', 'City management', 'Movement', 'Research'])
    expect(selected()).toBe('Setup (to do)')
    expect(tab(/^Setup/).getAttribute('aria-controls')).toBe('phase-panel-SETUP')
    const panel = screen.getByRole('tabpanel')
    expect(panel.id).toBe('phase-panel-SETUP')
    expect(within(panel).getByRole('region', { name: 'Setup' })).toBeTruthy()
    expect(within(panel).getByText('Place your capital.')).toBeTruthy()
    // The phase text and the phase actions are not on this tab
    expect(within(panel).queryByText('This is your current phase.')).toBeNull()
    expect(within(panel).queryByRole('region', { name: 'Possible actions' })).toBeNull()
  })

  it.each([
    ['there is no setup (null)', withSetup('SOT', null)],
    ['the view carries none (a game saved before setup)', viewIn('SOT')],
  ])('is not there when %s', (_what, view) => {
    renderPanel(view)
    expect(tabLabels()).toEqual(['Start of turn', 'Trade', 'City management', 'Movement', 'Research'])
    expect(screen.queryByRole('region', { name: 'Setup' })).toBeNull()
    expect(selected()).toBe('Start of turn (now)')
  })

  it('is marked to do while End turn is held back, and not once every step is done', () => {
    const held = renderPanel(withSetup('SOT', setupOf()))
    expect(tab(/^Setup/).textContent).toContain('(to do)')
    held.unmount()
    renderPanel(withSetup('SOT', setupOf(null)))
    expect(tab(/^Setup/).textContent).toBe('Setup')
  })

  it('can be left for a phase and come back to', () => {
    renderPanel(withSetup('SOT', setupOf()))
    fireEvent.click(tab(/^Trade/))
    expect(selected()).toBe('Trade')
    expect(screen.queryByRole('region', { name: 'Setup' })).toBeNull()
    fireEvent.click(tab(/^Setup/))
    expect(selected()).toMatch(/^Setup/)
    expect(screen.getByRole('region', { name: 'Setup' })).toBeTruthy()
  })

  it('takes part in the arrow keys: Home is Setup, Left from it wraps to Research, Right goes to Start of turn', () => {
    renderPanel(withSetup('SOT', setupOf()))
    fireEvent.keyDown(tab(/^Setup/), { key: 'ArrowRight' })
    expect(selected()).toBe('Start of turn (now)')
    fireEvent.keyDown(tab(/^Start of turn/), { key: 'ArrowLeft' })
    expect(selected()).toMatch(/^Setup/)
    expect(document.activeElement).toBe(tab(/^Setup/))
    fireEvent.keyDown(tab(/^Setup/), { key: 'ArrowLeft' })
    expect(selected()).toBe('Research')
    fireEvent.keyDown(tab(/^Research/), { key: 'ArrowRight' })
    expect(selected()).toMatch(/^Setup/)
    fireEvent.keyDown(tab(/^Setup/), { key: 'End' })
    expect(selected()).toBe('Research')
    fireEvent.keyDown(tab(/^Research/), { key: 'Home' })
    expect(selected()).toMatch(/^Setup/)
  })

  it('has exactly one tab in the tab order, the selected one', () => {
    renderPanel(withSetup('SOT', setupOf()))
    const focusable = screen.getAllByRole('tab').filter((candidate) => candidate.getAttribute('tabindex') === '0')
    expect(focusable.map((candidate) => candidate.textContent)).toEqual(['Setup (to do)'])
  })

  it('is not left by the game starting or the viewer moving to a phase while the setup is open', () => {
    // The civilization is revealed before the game starts: no turn, so no current phase
    const { rerender } = renderPanel(withSetup(null, setupOf()))
    expect(selected()).toMatch(/^Setup/)
    rerender(<PhaseActionsPanel gameId="g1" view={withSetup('SOT', setupOf())} busy={false} readOnly={false} run={run} />)
    expect(selected()).toMatch(/^Setup/)
    expect(screen.getByRole('region', { name: 'Setup' })).toBeTruthy()
  })

  it('goes away with the setup, and the tab shown is then the viewer’s phase (the tab disappearing after turn 1 starts)', () => {
    const { rerender } = renderPanel(withSetup('SOT', setupOf(null)))
    expect(selected()).toMatch(/^Setup/)
    // Start of turn is ended: the setup is finished (null) and the viewer is in Trade
    rerender(<PhaseActionsPanel gameId="g1" view={withSetup('TRADE', null)} busy={false} readOnly={false} run={run} />)
    expect(tabLabels()).toEqual(['Start of turn', 'Trade', 'City management', 'Movement', 'Research'])
    expect(selected()).toBe('Trade (now)')
    expect(screen.queryByRole('region', { name: 'Setup' })).toBeNull()
  })

  it('falls back to the viewer’s phase when the setup ends and the phase did not change', () => {
    const { rerender } = renderPanel(withSetup('SOT', setupOf()))
    rerender(<PhaseActionsPanel gameId="g1" view={withSetup('SOT', null)} busy={false} readOnly={false} run={run} />)
    expect(selected()).toBe('Start of turn (now)')
  })

  it('opens when a setup appears for a viewer who is on a phase', () => {
    const { rerender } = renderPanel(withSetup('SOT', null))
    expect(selected()).toBe('Start of turn (now)')
    rerender(<PhaseActionsPanel gameId="g1" view={withSetup('SOT', setupOf())} busy={false} readOnly={false} run={run} />)
    expect(selected()).toMatch(/^Setup/)
  })

  it('is enough for the panel to show, in a game that has not started', () => {
    expect(hasActionsPanel(withSetup(null, setupOf()))).toBe(true)
    renderPanel({ ...withSetup(null, setupOf()), activeTurn: null } as PlayerView)
    expect(screen.getByRole('region', { name: 'Setup' })).toBeTruthy()
  })

  it('shows End turn held back with the reason, above the tabs, whichever tab is open', () => {
    renderPanel(withSetup('SOT', setupOf()))
    fireEvent.click(tab(/^Trade/))
    const endTurn = screen.getByRole('button', { name: /^End turn/ }) as HTMLButtonElement
    expect(endTurn.disabled).toBe(true)
    expect(screen.getAllByText(GATE).length).toBeGreaterThan(0)
  })

  describe('End turn and Finish setup on the Setup tab', () => {
    const passedView = (passed: boolean, blocksTurn: string | null = GATE): PlayerView => withSetup('SOT', setupOf(blocksTurn, [], passed))

    it('passes the turn on from the Setup tab: End turn calls setupPass with the revision it saw and never marks a phase', async () => {
      const markDone = vi.spyOn(api, 'markDone').mockResolvedValue({} as PlayerView)
      const setupPass = vi.spyOn(api, 'setupPass').mockResolvedValue({} as PlayerView)
      renderPanel(passedView(false))

      const endTurn = screen.getByRole('button', { name: 'End turn: pass the turn on without finishing setup' }) as HTMLButtonElement
      // Held back on the other tabs by the setup, but not here: passing needs no completed step
      expect(endTurn.disabled).toBe(false)
      expect(endTurn.textContent).toBe('End turn')
      expect(endTurn.getAttribute('aria-label')?.startsWith(endTurn.textContent ?? '')).toBe(true)
      fireEvent.click(endTurn)

      await waitFor(() => expect(setupPass).toHaveBeenCalledTimes(1))
      expect(setupPass.mock.calls[0]?.[0]).toBe('g1')
      expect(typeof setupPass.mock.calls[0]?.[1]).toBe('string')
      expect(setupPass.mock.calls[0]?.[2]).toBe(4)
      expect(markDone).not.toHaveBeenCalled()
    })

    it('says the turn has been passed on and disables End turn, while Finish setup stays', () => {
      renderPanel(passedView(true, null))

      expect(screen.getByRole('status').textContent).toBe('You have passed the turn on. You can still finish your setup.')
      expect((screen.getByRole('button', { name: /^End turn/ }) as HTMLButtonElement).disabled).toBe(true)
      expect((screen.getByRole('button', { name: /^Finish setup/ }) as HTMLButtonElement).disabled).toBe(false)
    })

    it('leaves End turn on every other tab as it was: it marks the phase and is held back by the setup', () => {
      const markDone = vi.spyOn(api, 'markDone').mockResolvedValue({} as PlayerView)
      const setupPass = vi.spyOn(api, 'setupPass').mockResolvedValue({} as PlayerView)
      renderPanel(passedView(false))
      fireEvent.click(tab(/^Trade/))

      const endTurn = screen.getByRole('button', { name: 'End turn: mark Start of turn as done' }) as HTMLButtonElement
      expect(endTurn.disabled).toBe(true)
      expect(endTurn.getAttribute('title')).toBe(GATE)
      fireEvent.click(endTurn)
      expect(markDone).not.toHaveBeenCalled()
      expect(setupPass).not.toHaveBeenCalled()
    })

    it('marks Start of Turn done from another tab once setup is complete, and back on the Setup tab it passes again', async () => {
      const markDone = vi.spyOn(api, 'markDone').mockResolvedValue({} as PlayerView)
      renderPanel(passedView(false, null))
      fireEvent.click(tab(/^Trade/))
      fireEvent.click(screen.getByRole('button', { name: 'End turn: mark Start of turn as done' }))
      await waitFor(() => expect(markDone).toHaveBeenCalledTimes(1))
      fireEvent.click(tab(/^Setup/))
      expect(screen.getByRole('button', { name: 'End turn: pass the turn on without finishing setup' })).toBeTruthy()
    })

    it('has a primary Finish setup button, disabled with the reason while a step is missing', () => {
      const setupFinish = vi.spyOn(api, 'setupFinish').mockResolvedValue({} as PlayerView)
      renderPanel(passedView(false))

      const finish = screen.getByRole('button', { name: /^Finish setup/ }) as HTMLButtonElement
      expect(finish.className).toContain('primary')
      expect(finish.disabled).toBe(true)
      expect(finish.getAttribute('title')).toBe(GATE)
      expect(finish.getAttribute('aria-label')?.startsWith(finish.textContent ?? '')).toBe(true)
      fireEvent.click(finish)
      expect(setupFinish).not.toHaveBeenCalled()
    })

    it('sends Finish setup once no step is missing', async () => {
      const setupFinish = vi.spyOn(api, 'setupFinish').mockResolvedValue({} as PlayerView)
      renderPanel(passedView(false, null))

      const finish = screen.getByRole('button', { name: /^Finish setup/ }) as HTMLButtonElement
      expect(finish.disabled).toBe(false)
      fireEvent.click(finish)
      await waitFor(() => expect(setupFinish).toHaveBeenCalledTimes(1))
      expect(setupFinish.mock.calls[0]?.[0]).toBe('g1')
      expect(setupFinish.mock.calls[0]?.[2]).toBe(4)
    })

    it('moves focus to the passed line when the pressed End turn button is disabled by the pass, and not when focus is elsewhere', () => {
      const { rerender } = renderPanel(passedView(false))
      const endTurn = screen.getByRole('button', { name: /^End turn/ })
      endTurn.focus()
      expect(document.activeElement).toBe(endTurn)

      rerender(<PhaseActionsPanel gameId="g1" view={passedView(true)} busy={false} readOnly={false} run={run} />)
      expect(document.activeElement).toBe(screen.getByText(/^You have passed the turn on/))

      // A pass seen while the viewer is working elsewhere does not take focus
      cleanup()
      const second = renderPanel(passedView(false, null))
      const finish = screen.getByRole('button', { name: /^Finish setup/ })
      finish.focus()
      second.rerender(<PhaseActionsPanel gameId="g1" view={passedView(true, null)} busy={false} readOnly={false} run={run} />)
      expect(document.activeElement).toBe(finish)
    })

    it('does not take focus on the first render of a setup that was already passed (a reload)', () => {
      renderPanel(passedView(true, null))
      expect(screen.getByRole('status').textContent).toContain('You have passed the turn on')
      expect(document.activeElement).toBe(document.body)
    })

    it('falls back to the viewer’s phase when setup finishes while the Setup tab is selected', () => {
      const { rerender } = renderPanel(passedView(true, null))
      expect(selected()).toMatch(/^Setup/)
      rerender(<PhaseActionsPanel gameId="g1" view={withSetup('SOT', null)} busy={false} readOnly={false} run={run} />)
      expect(selected()).toBe('Start of turn (now)')
      expect(screen.queryByRole('region', { name: 'Setup' })).toBeNull()
      // End turn is the ordinary one again
      expect(screen.getByRole('button', { name: 'End turn: mark Start of turn as done' })).toBeTruthy()
    })

    it('cannot be pressed on a replay (read only)', () => {
      const setupPass = vi.spyOn(api, 'setupPass').mockResolvedValue({} as PlayerView)
      renderPanel(passedView(false), { readOnly: true })
      const endTurn = screen.getByRole('button', { name: /^End turn/ }) as HTMLButtonElement
      expect(endTurn.disabled).toBe(true)
      fireEvent.click(endTurn)
      expect(setupPass).not.toHaveBeenCalled()
    })
  })

  it('names no card before a great person is projected to the viewer, and only in the choice above the tabs after', () => {
    const greatPerson: Setup['steps'] = [
      { id: 'greatPerson', label: 'Great person', status: 'todo', reason: 'Draw 1 great person card and keep one.', squares: [], canUndo: false, undoReason: null, items: [] },
    ]
    const before = renderPanel(withSetup('SOT', setupOf(GATE, greatPerson)))
    expect(document.body.textContent).not.toContain('Euclid the Secret')
    before.unmount()

    const reward = { id: 'gp-1', kind: 'greatPerson', level: 1, step: 0, keep: 1, candidates: [{ id: 'c1', kind: 'greatperson', name: 'Euclid the Secret', hidden: false }] }
    renderPanel(withSetup('SOT', setupOf(GATE, greatPerson), { pendingRewards: [reward] }))
    const setup = screen.getByRole('region', { name: 'Setup' })
    // The card to keep is in the box above the tabs; the setup list itself names none
    expect(setup.textContent).not.toContain('Euclid the Secret')
    expect(within(setup).queryByRole('button', { name: 'Draw great person' })).toBeNull()
    expect(screen.getByRole('button', { name: /Keep this card: / })).toBeTruthy()
  })
})

describe('loot in Your actions', () => {
  const lootClaim = {
    id: 'claim-1', winnerId: 'me', loserId: 'them', winner: 'Alice', loser: 'Bob', total: 2, remaining: 2, source: 'battle', square: 'K7', mongolBonus: false,
    open: true, taken: [], options: [{ kind: 'trade', cost: 1, max: 3 }],
  }

  it('offers the winner\'s loot above the tabs, with the amount at its maximum, and counts it as a choice waiting', () => {
    const view = viewIn('MOVEMENT', [], { lootClaims: [lootClaim] })
    const withPublic = { ...view, lootClaims: [lootClaim] } as unknown as PlayerView
    expect(hasActionsPanel(withPublic)).toBe(true)
    render(<PhaseActionsPanel gameId="g1" view={withPublic} busy={false} readOnly={false} run={run} />)
    expect(screen.getByText(/Your actions \(1 choice waiting\)/)).toBeTruthy()
    expect((screen.getByLabelText('Amount of trade to take') as HTMLInputElement).value).toBe('3')
    expect(screen.getByRole('button', { name: 'Take 3 trade' })).toBeTruthy()
  })
})
