// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TechItem } from '@civ/engine'

import { api } from '../lib/api.js'
import type { GameRevisionView, PlayerView } from '../lib/api.js'
import { DEFAULT_DISPLAY_SETTINGS, DISPLAY_SETTINGS_KEY } from '../lib/displaySettings.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { PANEL_TAB_KEY, PanelStack } from './PanelStack.js'
import { goToPanel } from './PhaseSummary.js'
import { TechPanel } from './TechPanel.js'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

const tech = (name: string, hidden: boolean, level: 1 | 2 | 3 | 4 | 5 = 1): TechItem => ({
  id: `tech-${name}`,
  name,
  level,
  hidden,
  itemNumber: 1,
  description: null,
  used: false,
  ownerId: 'me',
  sheetName: 'LEVEL_1_TECH',
  kind: 'tech',
  type: null,
})

/** One opponent exactly as `toPlayerView` sends them: revealed techs, count only. */
const opponent = (
  playerId: string,
  username: string,
  options: {
    readonly color?: string
    readonly civilization?: string | null
    readonly revealedTechs?: readonly TechItem[]
    readonly numberOfTechsChosen?: number
    /** Mirrors `OpaquePlayerhand.pyramidPlacements`: slot only, no name. */
    readonly pyramidPlacements?: readonly { readonly slot: number }[]
  } = {},
) => ({
  playerId,
  username,
  color: options.color ?? 'Blue',
  civilization:
    options.civilization === null
      ? null
      : { name: options.civilization ?? `${username}land` },
  revealedTechs: options.revealedTechs ?? [],
  numberOfTechsChosen: options.numberOfTechsChosen ?? options.revealedTechs?.length ?? 0,
  pyramidPlacements: options.pyramidPlacements ?? [],
})

const view = (
  techsChosen: readonly TechItem[],
  opponents: readonly unknown[] = [],
  pyramidPlacements: readonly { readonly name: string; readonly slot: number }[] = [],
): PlayerView =>
  ({
    you: {
      playerId: 'me',
      username: 'cash1981',
      color: 'Red',
      civilization: { name: 'Rome' },
      techsChosen,
      pyramidPlacements,
    },
    opponents,
  }) as unknown as PlayerView

/** A signed-out spectator: no `you`, so no tab of their own. */
const spectatorView = (opponents: readonly unknown[] = []): PlayerView =>
  ({ you: null, opponents }) as unknown as PlayerView

const run = async (action: () => Promise<unknown>): Promise<void> => {
  await action()
}

interface PanelOptions {
  readonly techsChosen?: readonly TechItem[]
  readonly opponents?: readonly unknown[]
  readonly spectator?: boolean
  readonly pyramidPlacements?: readonly { readonly name: string; readonly slot: number }[]
}

function renderPanel({
  techsChosen = [],
  opponents = [],
  spectator = false,
  pyramidPlacements = [],
}: PanelOptions = {}): HTMLElement {
  vi.spyOn(api, 'availableTechs').mockResolvedValue([])
  const { container } = render(
    <TechPanel
      gameId="game-1"
      busy={false}
      run={run}
      view={spectator ? spectatorView(opponents) : view(techsChosen, opponents, pyramidPlacements)}
      reloadCount={0}
    />,
  )
  return container
}

function tabNames(): (string | null)[] {
  return screen.getAllByRole('tab').map((tab) => tab.textContent)
}

function selectedTab(): HTMLElement {
  const tab = screen
    .getAllByRole('tab')
    .find((candidate) => candidate.getAttribute('aria-selected') === 'true')
  if (tab === undefined) throw new Error('no tab is selected')
  return tab
}

function activePanel(container: HTMLElement): HTMLElement {
  const panel = container.querySelector<HTMLElement>('[role="tabpanel"]')
  if (panel === null) throw new Error('the tab panel is not rendered')
  return panel
}

describe('TechPanel framing', () => {
  it('has no Techs heading in Research, and a plain heading when it stands alone', () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const props = {
      gameId: 'game-1',
      busy: false,
      run,
      view: view([]),
      reloadCount: 0,
    }
    const { container, rerender } = render(<TechPanel {...props} />)
    expect(container.querySelector('#techs')).not.toBeNull()
    expect(within(container).queryByRole('heading', { name: 'Techs' })).toBeNull()
    expect(container.querySelector('#techs-content')).toBeNull()

    rerender(<TechPanel {...props} standalone />)
    expect(within(container).getByRole('heading', { name: 'Techs' })).toBeTruthy()
  })
})

describe('TechPanel as a tab of the panel stack (#423)', () => {
  const standaloneInStack = () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'tabs' }))
    localStorage.setItem(PANEL_TAB_KEY, 'log')
    return render(
      <PanelStack>
        <TechPanel gameId="game-1" busy={false} run={run} view={spectatorView([])} reloadCount={0} standalone />
        <CollapsiblePanel id="log" title="Log">
          <p>log text</p>
        </CollapsiblePanel>
      </PanelStack>,
    )
  }
  const stackTab = (name: string): HTMLElement =>
    within(screen.getByRole('tablist', { name: 'Game panels' })).getByRole('tab', { name })

  it('is the Techs tab, before Log, hidden until selected, with no heading of its own', () => {
    const { container } = standaloneInStack()
    expect(within(screen.getByRole('tablist', { name: 'Game panels' })).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Techs', 'Log'])
    const panel = container.querySelector<HTMLElement>('section#techs')
    expect(panel?.getAttribute('role')).toBe('tabpanel')
    expect(panel?.getAttribute('aria-labelledby')).toBe('techs-tab')
    expect(stackTab('Techs').getAttribute('aria-controls')).toBe('techs')
    expect(panel?.hidden).toBe(true)
    expect(within(container).queryByRole('heading', { name: 'Techs' })).toBeNull()

    fireEvent.click(stackTab('Techs'))
    expect(panel?.hidden).toBe(false)
  })

  it('is selected by goToPanel("techs") from another tab, and scrolled to', () => {
    vi.useFakeTimers()
    Element.prototype.scrollIntoView = vi.fn()
    try {
      const { container } = standaloneInStack()
      act(() => goToPanel('techs'))
      act(() => {
        vi.runAllTimers()
      })
      expect(container.querySelector<HTMLElement>('section#techs')?.hidden).toBe(false)
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(stackTab('Techs'))
    } finally {
      vi.useRealTimers()
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })
})

describe('TechPanel tabs', () => {
  it('opens on the viewer\'s own tab: pyramid in full, list without revealed techs', () => {
    const container = renderPanel({
      techsChosen: [tech('Horseback Riding', true), tech('Agriculture', false)],
    })

    expect(tabNames()).toEqual(['cash1981'])
    expect(selectedTab().textContent).toBe('cash1981')

    const panel = activePanel(container)
    expect(panel.querySelector('.tech-pyramid')?.textContent).toContain('Agriculture')
    expect(panel.querySelector('.tech-pyramid')?.textContent).toContain('Horseback Riding')
    const list = panel.querySelector('ul.list.scroll')
    expect(list?.textContent).toContain('Horseback Riding')
    expect(list?.textContent).not.toContain('Agriculture')
  })

  it('says all researched techs are revealed when no hidden one is left', () => {
    const container = renderPanel({ techsChosen: [tech('Writing', false)] })

    expect(activePanel(container).querySelector('ul.list.scroll')?.textContent).toContain(
      'All researched techs are revealed.',
    )
  })

  it('says none chosen when nothing has been researched', () => {
    const container = renderPanel()

    expect(activePanel(container).querySelector('ul.list.scroll')?.textContent).toContain(
      'None chosen.',
    )
  })

  it('shows one tab per player and swaps the pyramid when another is selected', () => {
    const container = renderPanel({
      techsChosen: [tech('Writing', false)],
      opponents: [
        opponent('p2', 'Egil', { color: 'Blue', revealedTechs: [tech('Masonry', false)] }),
        opponent('p3', 'Kari', { color: 'Green', revealedTechs: [tech('Archery', false)] }),
      ],
    })

    expect(tabNames()).toEqual(['cash1981', 'Egil', 'Kari'])
    expect(activePanel(container).textContent).toContain('Writing')

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))

    expect(selectedTab().textContent).toBe('Egil')
    expect(activePanel(container).textContent).toContain('Masonry')
    // The viewer's own pyramid is not stacked below any more (issue #140).
    expect(activePanel(container).textContent).not.toContain('Writing')

    fireEvent.click(screen.getByRole('tab', { name: 'Kari' }))
    expect(activePanel(container).textContent).toContain('Archery')
  })

  it('offers no reveal or remove controls on another player\'s tab', () => {
    renderPanel({
      opponents: [opponent('p2', 'Egil', { revealedTechs: [tech('Masonry', false, 2)] })],
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))

    expect(screen.queryByRole('button', { name: 'Reveal now' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('says an opponent has researched but not revealed, using only the public count', () => {
    const container = renderPanel({
      opponents: [opponent('p2', 'Egil', { numberOfTechsChosen: 2 })],
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))

    expect(activePanel(container).textContent).toContain(
      'Has researched technologies, but not revealed any.',
    )
    // No hidden tech exists in the data, and the panel never invents one.
    expect(activePanel(container).querySelector('.tech-slot.researched.hidden')).toBeNull()
  })

  it('gives a spectator a tab per player and keeps the picker', () => {
    renderPanel({
      spectator: true,
      opponents: [opponent('p2', 'Egil'), opponent('p3', 'Kari')],
    })

    expect(tabNames()).toEqual(['Egil', 'Kari'])
    expect(screen.getByRole('button', { name: 'Level 1' })).toBeTruthy()
  })

  it('moves between tabs with the arrow keys', () => {
    renderPanel({
      opponents: [opponent('p2', 'Egil'), opponent('p3', 'Kari')],
    })

    fireEvent.keyDown(screen.getByRole('tab', { name: 'cash1981' }), { key: 'ArrowRight' })

    expect(selectedTab().textContent).toBe('Egil')
  })
})

/**
 * New in this port — see the pyramid-reposition task brief. The stepper is
 * rendered only on the viewer's own tab, never an opponent's, because
 * `onTechSlotChange`/`onPlacementSlotChange` are only passed when `active.own`.
 */
describe('TechPanel research cost per player tab (Japanese discount, #368)', () => {
  const slotCosts = (container: HTMLElement): (string | null)[] =>
    [...container.querySelectorAll('.tech-pyramid-row')].map((row) => row.querySelector('.tech-slot.available')?.textContent ?? null)

  it('shows each tab the cost of its own civilization: the viewer is Roman, an opponent Japanese', () => {
    const container = renderPanel({ opponents: [opponent('p2', 'hiro', { civilization: 'Japanese' })] })
    // The viewer's own tab opens first: the base costs, level 5 at the top
    expect(slotCosts(container)).toEqual(['26', '21', '16', '11', '6'])
    fireEvent.click(screen.getByRole('tab', { name: 'hiro' }))
    expect(slotCosts(container)).toEqual(['23', '18', '13', '8', '3'])
  })
})

describe('TechPanel pyramid repositioning (#168 follow-up)', () => {
  it('shows the stepper control on the own tab and calls setTechSlot with the new slot', () => {
    const setTechSlot = vi.spyOn(api, 'setTechSlot').mockResolvedValue({} as PlayerView)
    const container = renderPanel({ techsChosen: [tech('Writing', false)] })

    const buttons = activePanel(container).querySelectorAll('.tech-slot-move button')
    expect(buttons.length).toBeGreaterThan(0)
    fireEvent.click(buttons[1] as Element) // ▲, move to a higher row

    expect(setTechSlot).toHaveBeenCalledWith('game-1', 'Writing', 2)
  })

  it('does not show the stepper on an opponent\'s tab', () => {
    const container = renderPanel({
      opponents: [opponent('p2', 'Egil', { revealedTechs: [tech('Masonry', false)] })],
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))

    expect(activePanel(container).querySelector('.tech-slot-move')).toBeNull()
  })

  it('renders a placed Great Person with its real name on the owner\'s own tab', () => {
    const ownContainer = renderPanel({
      pyramidPlacements: [{ name: 'Sir Isaac Newton', slot: 2 }],
    })
    const ownPlacement = activePanel(ownContainer).querySelector('.tech-slot.placement')
    expect(ownPlacement?.textContent).toContain('Sir Isaac Newton')
    expect(ownPlacement?.querySelector('img')?.getAttribute('src')).toBe('/items/greatperson_back.jpg')
  })

  it('renders a placed Great Person as a generic blank occupant on an opponent\'s tab, never the real name', () => {
    const opponentContainer = renderPanel({
      opponents: [opponent('p2', 'Egil', { pyramidPlacements: [{ slot: 2 }] })],
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))
    const opponentPlacement = activePanel(opponentContainer).querySelector('.tech-slot.placement')
    expect(opponentPlacement?.textContent).not.toContain('Sir Isaac Newton')
    expect(opponentPlacement?.textContent).toContain('Blank tech card')
    expect(opponentContainer.innerHTML).not.toContain('Sir Isaac Newton')
    expect(opponentPlacement?.querySelector('img')?.getAttribute('src')).toBe('/items/greatperson_back.jpg')
  })

  it('moves a placed Great Person via the same stepper control, calling setPyramidPlacementSlot', () => {
    const setPyramidPlacementSlot = vi
      .spyOn(api, 'setPyramidPlacementSlot')
      .mockResolvedValue({} as PlayerView)
    const container = renderPanel({
      pyramidPlacements: [{ name: 'Sir Isaac Newton', slot: 2 }],
    })

    const buttons = activePanel(container).querySelectorAll('.tech-slot-move button')
    fireEvent.click(buttons[0] as Element) // ▼, move to a lower row

    expect(setPyramidPlacementSlot).toHaveBeenCalledWith('game-1', 'Sir Isaac Newton', 1)
  })
})

describe('TechPanel picker', () => {
  it('shows level tabs 1-5 with no level selected until clicked, then filters the card grid', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([
      tech('Writing', false, 1),
      tech('Sailing', false, 2),
    ])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    await screen.findByRole('button', { name: 'Level 1' })
    for (const level of [1, 2, 3, 4, 5]) {
      expect(screen.getByRole('button', { name: `Level ${level}` })).toBeTruthy()
    }
    // Nothing is picked by default — the player sees their pyramid first.
    expect(screen.queryByText('Writing')).toBeNull()
    expect(screen.queryByText('Sailing')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }))

    expect(screen.getByText('Writing')).toBeTruthy()
    expect(screen.queryByText('Sailing')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Level 2' }))

    expect(screen.queryByText('Writing')).toBeNull()
    expect(screen.getByText('Sailing')).toBeTruthy()
  })

  it('clicking the active level tab again hides the grid', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 1' }))
    expect(screen.getByText('Writing')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }))
    expect(screen.queryByText('Writing')).toBeNull()

    // Toggles back open on a third click, same as picking it fresh.
    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }))
    expect(screen.getByText('Writing')).toBeTruthy()
  })

  it('says nothing is available at a level with no techs left, once that level is picked', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    expect(screen.queryByText('No level 1 techs available to research.')).toBeNull()

    fireEvent.click(await screen.findByRole('button', { name: 'Level 1' }))

    await screen.findByText('No level 1 techs available to research.')
  })

  it('opens a detail dialog with the card art, level and effect text on click', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 1' }))
    fireEvent.click(screen.getByText('Writing'))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Writing — Level 1')
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('/items/Writing.jpg')
    // Writing has an entry in TECH_TEXT — spot check a fragment of it rather
    // than the whole transcribed paragraph.
    expect(dialog.textContent).toContain('Library building')
  })

  it('shows Military Science as unlocking the Military dock and the Academy', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Military Science', false, 3)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 3' }))
    fireEvent.click(screen.getByText('Military Science'))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Military dock building')
    expect(dialog.textContent).toContain('Academy building')
  })

  it("shows Space Flight's own effect text, and never falls back to tech.description", async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([
      { ...tech('Space Flight', false, 5), description: 'should never be shown' },
    ])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    await screen.findByRole('button', { name: 'Level 1' })
    fireEvent.click(screen.getByRole('button', { name: 'Level 5' }))
    fireEvent.click(screen.getByText('Space Flight'))

    const dialog = screen.getByRole('dialog')
    // Space Flight has no entry on the printed tech reference sheet (it is
    // added in code, not from the spreadsheet), so this line is the human's
    // own text, not a transcription — see techText.ts.
    expect(dialog.textContent).toContain('Immediately win the game with a Tech victory.')
    expect(dialog.textContent).not.toContain('should never be shown')
  })

  it('researches the chosen tech through the shared runner and closes the dialog', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 1' }))
    fireEvent.click(screen.getByText('Writing'))
    fireEvent.click(screen.getByRole('button', { name: 'Research' }))

    await waitFor(() => expect(choose).toHaveBeenCalledWith('game-1', 'Writing'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers Notre-Dame\'s second research for a tech of the allowed level, and sends it as its own action', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1), tech('Banking', false, 3)])
    const notreDame = { status: 'ready', reason: 'Spend 6 extra trade to learn a second tech of level 2 or lower (Notre-Dame).', maxLevel: 2, tradeNeeded: 17 }
    const withWonder = { ...view([]), rev: 4, you: { ...view([]).you, notreDame } } as unknown as PlayerView
    render(<TechPanel gameId="game-1" busy={false} run={run} view={withWonder} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 3' }))
    fireEvent.click(screen.getByText('Banking'))
    const tooHigh = screen.getByRole('button', { name: /Notre-Dame, 6 extra trade/ }) as HTMLButtonElement
    expect(tooHigh.disabled).toBe(true)
    expect(screen.getByText('Notre-Dame: the second tech must be of level 2 or lower.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }))
    fireEvent.click(screen.getByText('Writing'))
    fireEvent.click(screen.getByRole('button', { name: /Notre-Dame, 6 extra trade/ }))
    await waitFor(() => expect(send).toHaveBeenCalledWith('game-1', 'notreDameResearch', expect.any(String), 4, { techName: 'Writing' }))
  })

  it('disables Research for a refused tech and says why on the page', async () => {
    const send = vi.spyOn(api, 'chooseTech')
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1), tech('Banking', false, 3)])
    const researchRefusals = { Banking: 'Banking needs 16 trade to research. You have 9.' }
    const refused = { ...view([]), you: { ...view([]).you, researchRefusals } } as unknown as PlayerView
    render(<TechPanel gameId="game-1" busy={false} run={run} view={refused} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 3' }))
    fireEvent.click(screen.getByText('Banking'))
    const button = screen.getByRole('button', { name: 'Research' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByText(researchRefusals.Banking)).toBeTruthy()
    fireEvent.click(button)
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }))
    fireEvent.click(screen.getByText('Writing'))
    expect((screen.getByRole('button', { name: 'Research' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(researchRefusals.Banking)).toBeNull()
  })

  it('shows no Notre-Dame button without the wonder', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([])} reloadCount={0} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Level 1' }))
    fireEvent.click(screen.getByText('Writing'))
    expect(screen.queryByRole('button', { name: /Notre-Dame/ })).toBeNull()
  })

  it('asks before researching a tech the pyramid has no room for, and researches it only on a yes', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Banking', false, 3)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([tech('Writing', false, 1)])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 3' }))
    fireEvent.click(screen.getByText('Banking'))
    fireEvent.click(screen.getByRole('button', { name: 'Research' }))
    expect(confirm.mock.calls[0]?.[0]).toContain('no room for a level 3 tech')
    expect(choose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Research' }))
    await waitFor(() => expect(choose).toHaveBeenCalledWith('game-1', 'Banking'))
  })

  it('does not ask when the pyramid has room', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Bronze Working', false, 2)])
    render(<TechPanel gameId="game-1" busy={false} run={run} view={view([tech('Writing', false, 1), tech('Pottery', false, 1)])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 2' }))
    fireEvent.click(screen.getByText('Bronze Working'))
    fireEvent.click(screen.getByRole('button', { name: 'Research' }))
    await waitFor(() => expect(choose).toHaveBeenCalledWith('game-1', 'Bronze Working'))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('disables Research while busy', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1)])
    render(<TechPanel gameId="game-1" busy={true} run={run} view={view([])} reloadCount={0} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Level 1' }))
    fireEvent.click(screen.getByText('Writing'))

    expect((screen.getByRole('button', { name: 'Research' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('opens the same detail dialog for a tech already in the pyramid, with no Research button', async () => {
    // The same tech, same id, also sits in `available` (as it would for any
    // OTHER player who has not chosen it yet) — proves the Research button is
    // gated on how the dialog was opened, not on an id lookup that a shared
    // catalogue id would satisfy either way.
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Writing', false, 1)])
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', false, 1)])}
        reloadCount={0}
      />,
    )

    fireEvent.click(await screen.findByText('Writing'))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Writing — Level 1')
    expect(dialog.textContent).toContain('Library building')
    expect(screen.queryByRole('button', { name: 'Research' })).toBeNull()
  })

  it('offers Remove on the dialog of the viewer\'s own revealed tech and calls removeTech', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const remove = vi.spyOn(api, 'removeTech').mockResolvedValue({} as PlayerView)
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', false, 1)])}
        reloadCount={0}
      />,
    )

    fireEvent.click(await screen.findByText('Writing'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    expect(remove).toHaveBeenCalledWith('game-1', 'Writing')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("offers no Remove on an opponent's tech dialog", async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([], [opponent('p2', 'Egil', { revealedTechs: [tech('Masonry', false, 1)] })])}
        reloadCount={0}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))
    fireEvent.click(screen.getByText('Masonry'))

    expect(screen.getByRole('dialog').textContent).toContain('Masonry — Level 1')
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('offers Remove on an own hidden tech from the dialog, and not on a replayed revision', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const remove = vi.spyOn(api, 'removeTech').mockResolvedValue({} as PlayerView)
    const live = render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', true, 1)])}
        reloadCount={0}
      />,
    )
    fireEvent.click(screen.getAllByText('Writing')[0] as HTMLElement)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    expect(remove).toHaveBeenCalledWith('game-1', 'Writing')
    live.unmount()

    const historical = { availableTechs: [] } as unknown as GameRevisionView
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', false, 1)])}
        reloadCount={0}
        historical={historical}
      />,
    )
    fireEvent.click(screen.getAllByText('Writing')[0] as HTMLElement)
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it("opens the detail dialog for a tech read from an opponent's revealed pyramid, still with no Research button", async () => {
    // Masonry is also in `available` for the viewer, same id `chooseTech`
    // would copy verbatim — the failure case this guards against is opening
    // Egil's pyramid card and being offered Research for HIS tech.
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Masonry', false, 1)])
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([], [opponent('p2', 'Egil', { revealedTechs: [tech('Masonry', false, 1)] })])}
        reloadCount={0}
      />,
    )

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))
    fireEvent.click(screen.getByText('Masonry'))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Masonry — Level 1')
    expect(screen.queryByRole('button', { name: 'Research' })).toBeNull()
  })

  it("moving a researched tech's pyramid row with the mouse does not also open its detail dialog", async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    vi.spyOn(api, 'setTechSlot').mockResolvedValue({} as PlayerView)
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', false, 1)])}
        reloadCount={0}
      />,
    )

    await screen.findByText('Writing')
    fireEvent.click(screen.getByRole('button', { name: 'Move Writing to a higher pyramid row' }))

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("pressing Enter on the stepper button does not open the tech's detail dialog", async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    vi.spyOn(api, 'setTechSlot').mockResolvedValue({} as PlayerView)
    render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', false, 1)])}
        reloadCount={0}
      />,
    )

    await screen.findByText('Writing')
    const moveButton = screen.getByRole('button', { name: 'Move Writing to a higher pyramid row' })
    // A keydown on a focused descendant button bubbles to the pyramid slot's
    // own onKeyDown regardless of whether the button's native Enter-activates-
    // click behaviour also fires (jsdom does not simulate that browser default
    // action) — the bug this guards against is the slot's handler treating the
    // bubbled event as if the slot itself had been activated.
    fireEvent.keyDown(moveButton, { key: 'Enter' })

    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the detail dialog when Enter is pressed on the tech slot itself', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const { container } = render(
      <TechPanel
        gameId="game-1"
        busy={false}
        run={run}
        view={view([tech('Writing', false, 1)])}
        reloadCount={0}
      />,
    )

    await screen.findByText('Writing')
    // Fired on the slot div itself (not a nested stepper button) — proves the
    // `event.target !== event.currentTarget` guard does not also suppress a
    // keypress that genuinely targets the slot.
    const slot = container.querySelector('.tech-slot.researched')
    if (slot === null) throw new Error('the researched tech slot is not rendered')
    fireEvent.keyDown(slot, { key: 'Enter' })

    expect(screen.getByRole('dialog').textContent).toContain('Writing — Level 1')
  })
})

describe('the read-only Tech tree panel', () => {
  it('shows the pyramids in a panel that can be minimized, with nothing that changes the game', () => {
    const available = vi.spyOn(api, 'availableTechs').mockResolvedValue([])
    const { container } = render(
      <TechPanel gameId="game-1" busy={false} run={run} view={view([tech('Pottery', true)], [opponent('p2', 'rival')])} reloadCount={0} copy />,
    )
    expect(screen.getByRole('button', { name: /Tech tree/ }).getAttribute('aria-expanded')).toBe('true')
    expect(tabNames()).toEqual(['cash1981', 'rival'])
    expect(container.textContent).toContain('Pottery')
    expect(screen.queryByRole('button', { name: 'Reveal now' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Level 1' })).toBeNull()
    expect(container.querySelector('#techs')).toBeNull()
    expect(available).not.toHaveBeenCalled()
  })
})
