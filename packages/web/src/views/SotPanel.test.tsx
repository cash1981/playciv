// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest'

import { createBoard, mapTop } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { resetPendingRequestIds } from './AssistedActions.js'
import type { Run } from './GameView.js'
import { MapPickerContext } from './mapPick.js'
import type { MapPicker } from './mapPick.js'
import { HouseFreeBuilds, PyramidsGovernmentChoice, SpanishFreeBuild, StartOfTurnChoices } from './SotPanel.js'
import { ToastRegion } from './ToastRegion.js'

beforeEach(() => {
  resetPendingRequestIds()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type StartOfTurn = NonNullable<NonNullable<PlayerView['you']>['startOfTurn']>


type PickCell = { column: number; row: number; label: string; cityPieceId?: string; note?: string }

/** A board picker whose picks the test answers: `pick(label)` taps a square, `cancel()` is Escape on the board. */
function boardPicker() {
  const open: Array<(cell: PickCell | null) => void> = []
  const begin = vi.fn(
    (_request: { title: string; cells: readonly PickCell[] }) =>
      new Promise<PickCell | null>((resolve) => {
        open.push(resolve)
      }),
  )
  const cancel = vi.fn(() => open.pop()?.(null))
  const picker = { begin, cancel } as unknown as MapPicker
  const cells = (): readonly PickCell[] => begin.mock.calls.at(-1)?.[0].cells ?? []
  return {
    picker,
    begin,
    cancel,
    cells,
    pick: async (label: string) => {
      const cell = cells().find((candidate) => candidate.label === label)
      if (cell === undefined) throw new Error(`no square ${label}`)
      await act(async () => open.pop()?.(cell))
    },
    escape: () => act(async () => open.pop()?.(null)),
  }
}

const READY = { status: 'ready', reason: 'You may change government once in your Start of Turn.' } as const

function sotWith(overrides: Partial<StartOfTurn> = {}): StartOfTurn {
  return {
    government: {
      ...READY,
      current: 'Despotism',
      options: [],
      canEnterAnarchy: true,
    },
    feudalism: null,
    invest: {
      status: 'ready',
      reason: 'Invest one coin token this turn, and put the marker on one of your investment cards.',
      coins: [{ key: 'sheet', label: 'Sheet', coins: 2 }],
      cards: [
        { key: 'infra', label: 'Infrastructure', ability: 'Your cities produce +1/+2/+3 production.', thresholds: [1, 2, 3], markers: 1 },
        { key: 'efta', label: 'Endowment for the Arts', ability: 'Pay 0/1/2 less culture to advance; +1 culture hand size.', thresholds: [1, 2, 4], markers: 0 },
        { key: 'mic', label: 'Military-Industrial Complex', ability: 'Combat bonus +4/+8/+12.', thresholds: [2, 4, 6], markers: 0 },
        { key: 'pe', label: 'Public Education', ability: 'Each time an ability activates, learn a tech for free.', thresholds: [3, 6, 9], markers: 2 },
      ],
      totalCoins: 2,
    },
    giannini: null,
    spanish: null,
    tajMahal: null,
    greatWall: null,
    hangingGardens: null,
    cityLimit: { have: 2, max: 2 },
    cities: [
      { pieceId: 'c1', label: 'Capital B3' },
      { pieceId: 'c2', label: 'City F6' },
    ],
    scoutsNow: { status: 'ready', reason: 'Founding a city and sending a square can be done now.' },
    scouts: [],
    techGrants: [],
    ...overrides,
  } as StartOfTurn
}

const viewOf = (sot: StartOfTurn | null): PlayerView =>
  ({ rev: 6, activeTurn: { turnNumber: 1, waitingFor: [] }, you: { playerId: 'me', username: 'Alice', civilization: { name: 'Romans' }, startOfTurn: sot, techsChosen: [], pyramidPlacements: [] }, opponents: [] }) as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}

const renderChoices = (view: PlayerView, props: { busy?: boolean; readOnly?: boolean } = {}) =>
  render(
    <StartOfTurnChoices
      gameId="g1"
      view={view}
      busy={props.busy ?? false}
      readOnly={props.readOnly ?? false}
      run={run}
    />,
  )

describe('StartOfTurnChoices', () => {
  it('renders nothing for a spectator, a replay or a view without the choices', () => {
    const spectator = renderChoices({ rev: 1, you: null, opponents: [] } as unknown as PlayerView)
    expect(spectator.container.textContent).toBe('')
    cleanup()
    expect(renderChoices(viewOf(null)).container.textContent).toBe('')
    cleanup()
    const old = { rev: 1, you: { playerId: 'me', username: 'Alice' }, opponents: [] } as unknown as PlayerView
    expect(renderChoices(old).container.textContent).toBe('')
  })

  it('has a section for the government and one for the investment, and none for Feudalism by default', () => {
    renderChoices(viewOf(sotWith()))
    expect(screen.getByRole('region', { name: 'Change government' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Invest a coin' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Feudalism harvest' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Free techs' })).toBeNull()
  })
})

describe('free techs', () => {
  it('lists each free tech with where it came from, and points at the tech tree', () => {
    const sot = sotWith({
      techGrants: [
        { id: 'a', source: 'Rationalism', level: 1, usableNow: true },
        { id: 'b', source: 'Public Education', level: null, usableNow: true },
      ],
    })
    renderChoices(viewOf(sot))
    const section = screen.getByRole('region', { name: 'Free techs' })
    expect(within(section).getByText('You may learn a level I tech for free (Rationalism).')).toBeTruthy()
    expect(within(section).getByText('You may learn a tech of your choice for free (Public Education).')).toBeTruthy()
    expect(within(section).getByRole('button', { name: 'Go to the tech tree' })).toBeTruthy()
  })

  it('lists the techs Edison allows instead of promising an unrestricted choice', () => {
    const sot = sotWith({
      techGrants: [
        { id: 'edison', source: 'Thomas Edison', level: null, usableNow: true, allowedTechNames: ['Code of Laws', 'Pottery'] },
      ],
    })
    renderChoices(viewOf(sot))
    const section = screen.getByRole('region', { name: 'Free techs' })
    expect(within(section).getByText('You may learn one of Code of Laws or Pottery for free (Thomas Edison).')).toBeTruthy()
    expect(within(section).queryByText(/a tech of your choice/)).toBeNull()
  })
})

describe('the free tech popup', () => {
  it('opens from a Choose a tech button on the free tech, and not for a view with no free tech', async () => {
    vi.spyOn(api, 'availableTechs').mockResolvedValue([
      { id: 't1', name: 'Code of Laws', level: 1, hidden: false, itemNumber: 1, description: null, used: false, ownerId: 'me', sheetName: 'LEVEL_1_TECH', kind: 'tech', type: null },
    ])
    const sot = sotWith({ techGrants: [{ id: 'edison', source: 'Thomas Edison', level: null, usableNow: true, allowedTechNames: ['Code of Laws'] }] })
    renderChoices(viewOf(sot))
    const section = screen.getByRole('region', { name: 'Free techs' })
    fireEvent.click(within(section).getByRole('button', { name: 'Choose a tech' }))
    expect(await screen.findByRole('dialog', { name: 'Learn a free tech (Thomas Edison)' })).toBeTruthy()
    expect(await screen.findByRole('radiogroup', { name: 'Techs you may learn' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('a free tech that cannot be used up now', () => {
  it('has no Choose a tech button, and says why', () => {
    const sot = sotWith({
      techGrants: [{ id: 'cm', source: 'Education', level: null, phase: 'CM', usableNow: false }, { id: 'ok', source: 'Rationalism', level: 1, usableNow: true }],
    })
    renderChoices(viewOf(sot))
    const section = screen.getByRole('region', { name: 'Free techs' })
    const buttons = within(section).getAllByRole('button', { name: 'Choose a tech' }) as HTMLButtonElement[]
    expect(buttons.map((button) => button.disabled)).toEqual([true, false])
    expect(within(section).getByText(/not open now/)).toBeTruthy()
  })
})

describe('changing government', () => {
  const direct = { government: 'Democracy', route: 'direct', reason: 'You learned Democracy recently, so you can change at once.' }
  const anarchy = { government: 'Feudalism', route: 'anarchy', reason: 'Changing to Feudalism now goes through Anarchy.' }

  it('names the government and offers a button for each one that can be taken at once', () => {
    const sot = sotWith({ government: { ...READY, current: 'Despotism', options: [direct, anarchy], canEnterAnarchy: true } as never })
    renderChoices(viewOf(sot))
    const button = screen.getByRole('button', { name: 'Change to Democracy' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('title')).toBe('You learned Democracy recently, so you can change at once.')
    expect(screen.queryByText(/You can change once in your Start of Turn/)).toBeNull()
  })

  it('shows no text or button for a government that needs Anarchy, and offers Anarchy itself', () => {
    const sot = sotWith({ government: { ...READY, current: 'Despotism', options: [direct, anarchy], canEnterAnarchy: true } as never })
    renderChoices(viewOf(sot))
    expect(screen.queryByRole('button', { name: 'Change to Feudalism' })).toBeNull()
    expect(screen.queryByText(/Only through Anarchy/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Change to Anarchy' }).getAttribute('title')).toMatch(/Your capital takes no action this turn/)
  })

  it('offers no Anarchy to a player who is in it or immune to it', () => {
    const sot = sotWith({ government: { ...READY, current: 'Anarchy', options: [direct], canEnterAnarchy: false } as never })
    renderChoices(viewOf(sot))
    expect(screen.queryByRole('button', { name: 'Change to Anarchy' })).toBeNull()
  })

  it('sends the change with the revision and one request for a double click', async () => {
    let release: (view: PlayerView) => void = () => undefined
    const send = vi.spyOn(api, 'actionWithArgs').mockImplementation(() => new Promise<PlayerView>((resolve) => (release = resolve)))
    const sot = sotWith({ government: { ...READY, current: 'Despotism', options: [direct], canEnterAnarchy: true } as never })
    renderChoices(viewOf(sot))
    fireEvent.click(screen.getByRole('button', { name: 'Change to Democracy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Change to Democracy' }))
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('g1', 'switchGovernment', expect.any(String), 6, { government: 'Democracy' })
    release({} as PlayerView)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  })

  it('sends Anarchy for the Anarchy button', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith()))
    fireEvent.click(screen.getByRole('button', { name: 'Change to Anarchy' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'switchGovernment', expect.any(String), 6, { government: 'Anarchy' })
  })

  it('disables every button and tags it Used when the change was made this turn', () => {
    const used = {
      status: 'used',
      reason: 'Changing government has already been done this turn.',
      current: 'Democracy',
      options: [direct],
      canEnterAnarchy: true,
    }
    renderChoices(viewOf(sotWith({ government: used as never })))
    const button = screen.getByRole('button', { name: 'Change to Democracy' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByText('Used')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Change to Anarchy' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('is hidden when the change cannot be made, or there is nothing to change to', () => {
    const blockedNow = { status: 'wrong-phase', reason: 'Not now.', current: 'Democracy', options: [direct], canEnterAnarchy: true }
    renderChoices(viewOf(sotWith({ government: blockedNow as never })))
    expect(screen.queryByRole('region', { name: 'Change government' })).toBeNull()
    cleanup()
    const none = { ...READY, current: 'Despotism', options: [anarchy], canEnterAnarchy: false }
    renderChoices(viewOf(sotWith({ government: none as never })))
    expect(screen.queryByRole('region', { name: 'Change government' })).toBeNull()
  })

  it('opens the government card reference from the ? next to the buttons', () => {
    const opened = vi.fn()
    window.addEventListener('civ:open-government-reference', opened)
    const sot = sotWith({ government: { ...READY, current: 'Despotism', options: [direct], canEnterAnarchy: true } as never })
    renderChoices(viewOf(sot))
    fireEvent.click(screen.getByRole('button', { name: 'Show government card reference' }))
    window.removeEventListener('civ:open-government-reference', opened)
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('is disabled while the page is busy or read only', () => {
    const sot = sotWith({ government: { ...READY, current: 'Despotism', options: [direct], canEnterAnarchy: true } as never })
    renderChoices(viewOf(sot), { busy: true })
    expect((screen.getByRole('button', { name: 'Change to Democracy' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    renderChoices(viewOf(sot), { readOnly: true })
    expect((screen.getByRole('button', { name: 'Change to Democracy' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('the Feudalism harvest', () => {
  const choice = (resource: string, label: string, available = true, unavailableReason: string | null = null) => ({
    resource,
    label,
    available,
    unavailableReason,
  })
  const feudalism = {
    status: 'ready',
    reason: 'Harvest a resource from the outskirts of one of your cities, as the Start of Turn ability of Feudalism.',
    cities: [
      { pieceId: 'c1', label: 'Capital B3', choices: [choice('iron', 'Iron at A1')] },
      {
        pieceId: 'c2',
        label: 'City F6',
        choices: [choice('silk', 'Silk at E5'), choice('wheat', 'Wheat at G7 and G6'), choice('iron', 'Iron at F7', false, 'The market has no iron token left.')],
      },
    ],
  }

  it('lists what the map shows around every city in one list, and sends the city and the resource', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith({ feudalism: feudalism as never })))
    const section = screen.getByRole('region', { name: 'Feudalism harvest' })
    const button = within(section).getByRole('button', { name: 'Harvest' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(within(section).queryByRole('combobox', { name: 'City' })).toBeNull()
    const resources = within(section).getByRole('combobox', { name: 'Resource' }) as HTMLSelectElement
    expect(resources.disabled).toBe(false)
    // Iron is near both cities, so the city tells the two apart; the others name their square
    expect(within(resources).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose a resource',
      'Iron at A1 (Capital B3)',
      'Silk at E5',
      'Wheat at G7 and G6',
      'Iron at F7 (City F6): The market has no iron token left.',
    ])
    expect((within(resources).getByRole('option', { name: /Iron at F7/ }) as HTMLOptionElement).disabled).toBe(true)
    fireEvent.change(resources, { target: { value: 'c2:silk' } })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'feudalismHarvest', expect.any(String), 6, { cityPieceId: 'c2', resource: 'silk' })
  })

  it('harvests with the city that holds the chosen square when two cities share a resource', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const both = {
      ...feudalism,
      cities: [
        { pieceId: 'c1', label: 'Capital B3', choices: [choice('iron', 'Iron at A1')] },
        { pieceId: 'c2', label: 'City F6', choices: [choice('iron', 'Iron at F7')] },
      ],
    }
    renderChoices(viewOf(sotWith({ feudalism: both as never })))
    fireEvent.change(screen.getByRole('combobox', { name: 'Resource' }), { target: { value: 'c2:iron' } })
    fireEvent.click(screen.getByRole('button', { name: 'Harvest' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'feudalismHarvest', expect.any(String), 6, { cityPieceId: 'c2', resource: 'iron' })
  })

  it('names the city when two cities show the same square', () => {
    const scout = { ...feudalism, cities: [
      { pieceId: 'c1', label: 'Capital B3', choices: [choice('iron', 'Iron under a scout at D4')] },
      { pieceId: 'c2', label: 'City F6', choices: [choice('iron', 'Iron under a scout at D4')] },
    ] }
    renderChoices(viewOf(sotWith({ feudalism: scout as never })))
    expect(within(screen.getByRole('combobox', { name: 'Resource' })).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Choose a resource',
      'Iron under a scout at D4 (Capital B3)',
      'Iron under a scout at D4 (City F6)',
    ])
  })

  it('goes back to the placeholder after a harvest', async () => {
    vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith({ feudalism: feudalism as never })))
    const resources = screen.getByRole('combobox', { name: 'Resource' }) as HTMLSelectElement
    fireEvent.change(resources, { target: { value: 'c2:silk' } })
    fireEvent.click(screen.getByRole('button', { name: 'Harvest' }))
    await waitFor(() => expect(resources.value).toBe(''))
  })

  it('forgets a choice that disappears, so it is not selected again if it returns', () => {
    const view = viewOf(sotWith({ feudalism: feudalism as never }))
    const { rerender } = renderChoices(view)
    fireEvent.change(screen.getByRole('combobox', { name: 'Resource' }), { target: { value: 'c2:silk' } })
    const gone = { ...feudalism, cities: [feudalism.cities[0]] }
    const props = { gameId: 'g1', busy: false, readOnly: false, run }
    rerender(<StartOfTurnChoices {...props} view={viewOf(sotWith({ feudalism: gone as never }))} />)
    rerender(<StartOfTurnChoices {...props} view={view} />)
    expect((screen.getByRole('combobox', { name: 'Resource' }) as HTMLSelectElement).value).toBe('')
  })

  it('is disabled while the page is busy or read only', () => {
    const view = viewOf(sotWith({ feudalism: feudalism as never }))
    for (const props of [{ busy: true }, { readOnly: true }]) {
      renderChoices(view, props)
      expect((screen.getByRole('combobox', { name: 'Resource' }) as HTMLSelectElement).disabled).toBe(true)
      cleanup()
    }
  })

  it('does not enable Harvest for a resource that is not available', () => {
    renderChoices(viewOf(sotWith({ feudalism: feudalism as never })))
    fireEvent.change(screen.getByRole('combobox', { name: 'Resource' }), { target: { value: 'c2:iron' } })
    expect((screen.getByRole('button', { name: 'Harvest' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says so behind help when the map shows no resource around the cities', () => {
    const none = { ...feudalism, cities: [{ pieceId: 'c1', label: 'Capital B3', choices: [] }] }
    renderChoices(viewOf(sotWith({ feudalism: none as never })))
    fireEvent.click(screen.getByRole('button', { name: 'Help: Feudalism: harvest a resource' }))
    expect(within(screen.getByRole('dialog')).getByText('The map shows no resource in the outskirts of your cities.')).toBeTruthy()
  })

  it('is disabled and tagged Used when it was used, with the reason behind help', () => {
    const used = { ...feudalism, status: 'used', reason: 'Feudalism government has already been used this turn.' }
    renderChoices(viewOf(sotWith({ feudalism: used as never })))
    expect((screen.getByRole('button', { name: 'Harvest' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Used')).toBeTruthy()
    expect(screen.queryByText(/Take one resource token from the market/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Feudalism: harvest a resource' }))
    expect(within(screen.getByRole('dialog')).getByText('Feudalism government has already been used this turn.')).toBeTruthy()
  })

  it('is hidden when it cannot be done now', () => {
    const blockedNow = { ...feudalism, status: 'wrong-phase', reason: 'Not now.' }
    renderChoices(viewOf(sotWith({ feudalism: blockedNow as never })))
    expect(screen.queryByRole('region', { name: 'Feudalism harvest' })).toBeNull()
  })
})

describe('investing', () => {
  it('puts each investment card, its markers and its active steps behind help', () => {
    renderChoices(viewOf(sotWith()))
    expect(screen.queryByRole('list', { name: 'Investment cards' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Investment cards' }))
    const cards = within(screen.getByRole('dialog')).getByRole('list', { name: 'Investment cards' })
    const items = within(cards).getAllByRole('listitem')
    expect(items).toHaveLength(4)
    expect(items[0]?.textContent).toContain('Infrastructure: 1 marker.')
    expect(items[3]?.textContent).toContain('Public Education: 2 markers.')
    expect(items[3]?.textContent).toContain('Active at 3, 6, 9.')
  })

  it('needs a card, and chooses the only coin source by itself', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith()))
    const section = screen.getByRole('region', { name: 'Invest a coin' })
    const button = within(section).getByRole('button', { name: 'Invest' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.change(within(section).getByRole('combobox', { name: 'Marker on' }), { target: { value: 'mic' } })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'invest', expect.any(String), 6, { source: 'sheet', card: 'mic' })
  })

  it('makes the player choose between several sources of coins', () => {
    const sot = sotWith()
    const two = {
      ...sot,
      invest: {
        ...sot.invest,
        coins: [
          { key: 'sheet', label: 'Sheet', coins: 1 },
          { key: 'codeOfLaws', label: 'Code of Laws (I)', coins: 2 },
        ],
      },
    } as StartOfTurn
    renderChoices(viewOf(two))
    const section = screen.getByRole('region', { name: 'Invest a coin' })
    fireEvent.change(within(section).getByRole('combobox', { name: 'Marker on' }), { target: { value: 'pe' } })
    expect((within(section).getByRole('button', { name: 'Invest' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(section).getByRole('option', { name: 'Code of Laws (I) (2)' })).toBeTruthy()
    fireEvent.change(within(section).getByRole('combobox', { name: 'Coin from' }), { target: { value: 'codeOfLaws' } })
    expect((within(section).getByRole('button', { name: 'Invest' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('is hidden when there is no coin to invest', () => {
    const sot = sotWith()
    const none = {
      ...sot,
      invest: {
        ...sot.invest,
        status: 'needs-resource',
        reason: 'You have no coin token to invest. Only coins on your sheet and on tech cards can be invested, not printed coins.',
        coins: [],
      },
    } as StartOfTurn
    renderChoices(viewOf(none))
    expect(screen.queryByRole('region', { name: 'Invest a coin' })).toBeNull()
    expect(screen.queryByText(/^You have no coin token to invest\./)).toBeNull()
  })

  it('stays as a compact disabled row after the coin was invested', () => {
    const sot = sotWith()
    const used = {
      ...sot,
      invest: {
        ...sot.invest,
        status: 'used',
        reason: 'Investing has already been done this turn.',
      },
    } as StartOfTurn
    renderChoices(viewOf(used))
    const section = screen.getByRole('region', { name: 'Invest a coin' })
    const button = within(section).getByRole('button', { name: 'Invest' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('title')).toBe('Investing has already been done this turn.')
    expect(within(section).queryByRole('combobox')).toBeNull()
    expect(within(section).queryByRole('list')).toBeNull()
    expect(within(section).getByText('Used')).toBeTruthy()
    fireEvent.click(within(section).getByRole('button', { name: 'Help: Invest a coin' }))
    expect(within(screen.getByRole('dialog')).getByText('Investing has already been done this turn.')).toBeTruthy()
  })

  it('explains in the help that printed coins cannot be invested', () => {
    renderChoices(viewOf(sotWith()))
    fireEvent.click(screen.getByRole('button', { name: 'Help: Investment cards' }))
    expect(screen.getByText(/not coins printed on the map, a building, a government or a card/)).toBeTruthy()
  })
})

describe('scouts and cities', () => {
  const scout = (overrides: Record<string, unknown> = {}) => ({
    pieceId: 's1',
    square: 'E5',
    terrain: 'forest',
    figure: 'scout',
    assignedTo: null,
    assignedByDefault: false,
    canSend: true,
    found: { ok: true, reasons: [], zuluHuts: [] },
    ...overrides,
  })

  it('is left out when there is no scout, whatever the city limit', () => {
    renderChoices(viewOf(sotWith()))
    expect(screen.queryByRole('region', { name: 'Scouts and cities' })).toBeNull()
  })

  it('keeps the city limit and the gathering rules behind help', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout()] as never, cityLimit: { have: 1, max: 2 } as never })))
    const section = screen.getByRole('region', { name: 'Scouts and cities' })
    expect(within(section).queryByText(/You have 1 of the 2 cities you may have/)).toBeNull()
    fireEvent.click(within(section).getByRole('button', { name: 'Help: Scouts and cities' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/You have 1 of the 2 cities you may have/)).toBeTruthy()
    expect(dialog.getByText(/A scout gathers for its city alone/)).toBeTruthy()
    expect(dialog.getByText(/A scout you do not send goes to your capital/)).toBeTruthy()
    expect(dialog.getByText(/Any other figure of yours on the square of a new city must be put on a square next to it/)).toBeTruthy()
  })

  it('lists each scout with its square and terrain', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout()] as never })))
    expect(screen.getByText('Scout on E5')).toBeTruthy()
    expect(screen.getByText('(forest)')).toBeTruthy()
  })

  it('sends the square to the chosen city, and “No city” stops it', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith({ scouts: [scout()] as never })))
    const button = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.change(screen.getByRole('combobox', { name: /Send the square of E5 to/ }), { target: { value: 'c2' } })
    expect(button.disabled).toBe(false)
    fireEvent.click(button)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'assignScout', expect.any(String), 6, { scoutPieceId: 's1', cityPieceId: 'c2' })
  })

  it('shows the capital a scout goes to when it was not sent, and sends the other city chosen', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith({ scouts: [scout({ assignedTo: 'c1', assignedByDefault: true })] as never })))
    const select = screen.getByRole('combobox', { name: /Send the square of E5 to/ }) as HTMLSelectElement
    expect(select.value).toBe('c1')
    expect(screen.getByText('Capital')).toBeTruthy()
    expect(within(select).queryByRole('option', { name: 'No city' })).toBeNull()
    // Sending is allowed even for the city already in effect, so the choice can be logged
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(select, { target: { value: 'c2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ scoutPieceId: 's1', cityPieceId: 'c2' })
  })

  it('lets the player send the square to the capital it already goes to by default, to have it logged', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderChoices(viewOf(sotWith({ scouts: [scout({ assignedTo: 'c1', assignedByDefault: true })] as never })))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ scoutPieceId: 's1', cityPieceId: 'c1' })
  })

  it('offers No city for a scout that sends nothing', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout({ assignedTo: null })] as never })))
    const select = screen.getByRole('combobox', { name: /Send the square of E5 to/ })
    expect(within(select).getByRole('option', { name: 'No city' })).toBeTruthy()
    expect(screen.queryByText(/because you did not send it anywhere/)).toBeNull()
  })

  it('offers a way back to the default for a square that was sent, whether or not there is a capital', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout({ assignedTo: 'c2', assignedByDefault: false })] as never })))
    const select = screen.getByRole('combobox', { name: /Send the square of E5 to/ })
    expect(within(select).getByRole('option', { name: 'Back to the default' })).toBeTruthy()
  })

  it('does not bring a choice back after the answer returns to what it was', async () => {
    vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const first = viewOf(sotWith({ scouts: [scout({ assignedTo: 'c1', assignedByDefault: true })] as never }))
    const { rerender } = renderChoices(first)
    const select = () => screen.getByRole('combobox', { name: /Send the square of E5 to/ }) as HTMLSelectElement
    fireEvent.change(select(), { target: { value: 'c2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(api.actionWithArgs).toHaveBeenCalledTimes(1))
    // An undo, or another device, puts the scout back with the capital
    rerender(<StartOfTurnChoices gameId="g1" view={first} busy={false} readOnly={false} run={run} />)
    expect(select().value).toBe('c1')
  })

  it('offers no sending for a figure that cannot gather', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout({ figure: 'army', canSend: false })] as never })))
    expect(screen.getByText('Army on E5')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: /Send the square/ })).toBeNull()
  })

  it('leaves out an army that can neither found a city nor send a square', () => {
    const idle = scout({ pieceId: 'a1', square: 'O5', figure: 'army', canSend: false, found: { ok: false, reasons: ['A hut is next to O5.'], zuluHuts: [] } })
    renderChoices(viewOf(sotWith({ scouts: [scout(), idle] as never })))
    expect(screen.getByText('Scout on E5')).toBeTruthy()
    expect(screen.queryByText('Army on O5')).toBeNull()
    cleanup()
    renderChoices(viewOf(sotWith({ scouts: [idle] as never })))
    expect(screen.queryByRole('region', { name: 'Scouts and cities' })).toBeNull()
  })

  it('says why a scout on a city centre has no sending', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout({ canSend: false })] as never })))
    expect(screen.getByText(/sends no square: it stands on a city centre/)).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: /Send the square/ })).toBeNull()
  })

  it('founds a city where the scout stands, once', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    render(
      <>
        <StartOfTurnChoices
          gameId="g1"
          view={viewOf(sotWith({ scouts: [scout()] as never, cityLimit: { have: 1, max: 2 } as never }))}
          busy={false}
          readOnly={false}
          run={run}
        />
        <section id="game-board">the map</section>
      </>,
    )
    try {
      const button = screen.getByRole('button', { name: 'Found a city here on E5' }) as HTMLButtonElement
      expect(button.disabled).toBe(false)
      fireEvent.click(button)
      fireEvent.click(button)
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      expect(send).toHaveBeenCalledWith('g1', 'foundCity', expect.any(String), 6, { figurePieceId: 's1' })
      // The new-city card, not a jump to the board, leads on from here (a jump would hide the social policy panel)
      expect(scrolled).toEqual([])
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('has no found button for a square where no city can go, and gives every reason behind help', () => {
    const reasons = ['E5 is a water square.', 'A hut is next to E5 (F5). Take it first.']
    renderChoices(viewOf(sotWith({ scouts: [scout({ found: { ok: false, reasons, zuluHuts: [] } })] as never })))
    expect(screen.queryByRole('button', { name: 'Found a city here on E5' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Scouts and cities' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/E5 is a water square\. A hut is next to E5/)).toBeTruthy()
  })

  it('tells a Zulu player about the hut next to the new city', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout({ found: { ok: true, reasons: [], zuluHuts: ['F5'] } })] as never })))
    expect(screen.getByText(/The Zulu explore the huts next to the city \(F5\) at once, when a hut card is left/)).toBeTruthy()
  })

  it('says which city-states founding disbands', () => {
    renderChoices(viewOf(sotWith({ scouts: [scout({ found: { ok: true, reasons: [], zuluHuts: [], cityStates: ['F5'] } })] as never })))
    expect(screen.getByText('Founding here disbands the city-state on F5 for 3 culture.')).toBeTruthy()
  })

  it('is hidden outside the Start of Turn', () => {
    const reason = 'Only available during your open Start of Turn phase.'
    renderChoices(viewOf(sotWith({ scouts: [scout()] as never, scoutsNow: { status: 'wrong-phase', reason } as never })))
    expect(screen.queryByRole('region', { name: 'Scouts and cities' })).toBeNull()
  })

  it('is disabled while the page is busy or read only', () => {
    const sot = sotWith({ scouts: [scout()] as never })
    renderChoices(viewOf(sot), { busy: true })
    expect((screen.getByRole('button', { name: 'Found a city here on E5' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    renderChoices(viewOf(sot), { readOnly: true })
    expect((screen.getByRole('button', { name: 'Found a city here on E5' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('changing government before the game has started or a civilization is chosen', () => {
  it('is not offered', () => {
    const sot = sotWith({ government: { status: 'ready', reason: '', current: 'Despotism', options: [], canEnterAnarchy: true } as never })
    renderChoices(viewOf(sot))
    expect(screen.getByRole('region', { name: 'Change government' })).toBeTruthy()
    cleanup()
    renderChoices({ ...viewOf(sot), activeTurn: null })
    expect(screen.queryByRole('region', { name: 'Change government' })).toBeNull()
    cleanup()
    renderChoices({ ...viewOf(sot), you: { ...viewOf(sot).you!, civilization: null } })
    expect(screen.queryByRole('region', { name: 'Change government' })).toBeNull()
  })
})

describe('what a new city leaves to do', () => {
  const withYou = (extra: Record<string, unknown>): PlayerView =>
    ({
      rev: 6,
      activeTurn: { turnNumber: 1, waitingFor: [] },
      you: { playerId: 'me', username: 'Alice', civilization: { name: 'Romans' }, startOfTurn: sotWith(), setup: null, ...extra },
      board: { pieces: [{ id: 'army1', label: 'Red army' }] },
      opponents: [],
    }) as unknown as PlayerView

  const scrollSpy = () => {
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    return { scrolled, restore: () => void (Element.prototype.scrollIntoView = original) }
  }

  it('says nothing when no figure waits and no policy is free', () => {
    renderChoices(withYou({ repositionableFigures: [], socialPolicySlots: { maximum: 1, held: 1, free: 0 } }))
    expect(screen.queryByRole('region', { name: 'Still to do' })).toBeNull()
  })

  it('says nothing before the game has started', () => {
    const view = withYou({ repositionableFigures: [], socialPolicySlots: { maximum: 1, held: 0, free: 1 } })
    renderChoices({ ...view, activeTurn: null })
    expect(screen.queryByRole('region', { name: 'Still to do' })).toBeNull()
  })

  it('asks for no policy before the civilization is chosen', () => {
    renderChoices(withYou({ civilization: null, repositionableFigures: [], socialPolicySlots: { maximum: 1, held: 0, free: 1 } }))
    expect(screen.queryByRole('region', { name: 'Still to do' })).toBeNull()
  })

  it('asks for the figure on the new city, and takes the player to the board when it starts to wait, not on every mount', () => {
    const spy = scrollSpy()
    const waiting = withYou({ repositionableFigures: [{ pieceId: 'army1', required: true, squares: [{ column: 0, row: 0, label: 'A1' }] }] })
    const choices = (view: PlayerView) => (
      <>
        <StartOfTurnChoices gameId="g1" view={view} busy={false} readOnly={false} run={run} />
        <section id="game-board">the map</section>
      </>
    )
    try {
      // Opened with a figure already waiting (the tab was reopened, the page reloaded): the player stays on the card
      const first = render(choices(waiting))
      const section = screen.getByRole('region', { name: 'Still to do' })
      expect(within(section).getByText(/Put Red army next to the new city/)).toBeTruthy()
      expect(spy.scrolled).toEqual([])
      first.unmount()
      // The city is founded while the tab is open: the board comes into view
      const second = render(choices(withYou({ repositionableFigures: [] })))
      expect(spy.scrolled).toEqual([])
      second.rerender(choices(waiting))
      expect(spy.scrolled.map((element) => element.id)).toContain('game-board')
      fireEvent.click(within(screen.getByRole('region', { name: 'Still to do' })).getByRole('button', { name: 'Show on the board' }))
    } finally {
      spy.restore()
    }
  })

  it('does not ask for a figure that is not required, and says when no square can take it', () => {
    renderChoices(withYou({ repositionableFigures: [{ pieceId: 'army1', squares: [{ column: 0, row: 0, label: 'A1' }] }] }))
    expect(screen.queryByRole('region', { name: 'Still to do' })).toBeNull()
    cleanup()
    renderChoices(withYou({ repositionableFigures: [{ pieceId: 'army1', required: true, squares: [] }] }))
    expect(screen.getByText(/No square next to the new city can take Red army now/)).toBeTruthy()
  })

  it('offers a button to the social policy panel when a policy is free, and not during setup', () => {
    const spy = scrollSpy()
    try {
      render(
        <>
          <StartOfTurnChoices
            gameId="g1"
            view={withYou({ repositionableFigures: [], socialPolicySlots: { maximum: 2, held: 1, free: 1 } })}
            busy={false}
            readOnly={false}
            run={run}
          />
          <section id="social-policy">
            <button type="button" aria-controls="social-policy-content" aria-expanded="true">
              Social policy
            </button>
            <div id="social-policy-content">panel</div>
          </section>
        </>,
      )
      const section = screen.getByRole('region', { name: 'Still to do' })
      expect(within(section).getByText('Adopt a social policy.')).toBeTruthy()
      fireEvent.click(within(section).getByRole('button', { name: 'Choose a social policy' }))
      expect(spy.scrolled.length).toBeGreaterThan(0)
    } finally {
      spy.restore()
    }
    cleanup()
    renderChoices(withYou({ setup: { steps: [] }, repositionableFigures: [], socialPolicySlots: { maximum: 1, held: 0, free: 1 } }))
    expect(screen.queryByRole('region', { name: 'Still to do' })).toBeNull()
  })
})

describe('growing a capital into a metropolis (Agriculture)', () => {
  const board = createBoard()
  const size = board.squareSize
  const tile = (assetId: string, slotColumn: number, slotRow: number) => ({
    id: `tile-${assetId}`, assetId, category: 'tile', label: assetId, rotation: 0,
    x: slotColumn * size, y: mapTop(board) + slotRow * size, width: 4 * size, height: 4 * size,
  })
  const piece = (id: string, assetId: string, category: string, column: number, row: number) => ({
    id, assetId, category, label: assetId, rotation: 0, width: 80, height: 80,
    x: column * size + 7, y: mapTop(board) + row * size + 7,
  })
  /** An 8 x 8 corner of land with a capital on D4, so all four neighbours are legal; `extra` pieces stand on the map. */
  const ready = (extra: readonly object[] = [], options: { revealed?: boolean; label?: string; status?: string; reason?: string } = {}): PlayerView =>
    ({
      rev: 6,
      board: {
        ...board,
        pieces: [
          tile('tiles/tile12', 0, 0), tile('tiles/tile23b', 4, 0), tile('tiles/america', 0, 4), tile('tiles/china', 4, 4),
          piece('cap', 'cities/redcapital2', 'city', 3, 3),
          ...extra,
        ],
      },
      you: {
        playerId: 'me',
        username: 'Alice',
        color: 'Red',
        civilization: null,
        stackingLimit: 2,
        stats: { stacking: 2 },
        items: [],
        startOfTurn: sotWith(),
        techsChosen: [{ name: 'Agriculture', hidden: options.revealed === false }],
        cities: [{ pieceId: 'cap', label: options.label ?? 'Capital D4' }],
        availableActions: [
          { action: 'agriculture', label: 'Agriculture', status: options.status ?? 'ready', reason: options.reason ?? 'Ready to use.', group: 'Cities', phase: 'ANY', buttonText: 'Grow your capital into a metropolis' },
        ],
      },
      opponents: [],
    }) as unknown as PlayerView

  const withPicker = (view: PlayerView, picked: (cells: readonly { column: number; row: number; label: string }[]) => { column: number; row: number; label: string } | null) => {
    const begin = vi.fn(async (request: { cells: readonly { column: number; row: number; label: string }[] }) => picked(request.cells))
    const picker: MapPicker = { begin: begin as unknown as MapPicker['begin'], cancel: vi.fn() }
    render(
      <MapPickerContext.Provider value={picker}>
        <StartOfTurnChoices gameId="g1" view={view} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>,
    )
    return begin
  }

  it('offers the button to a player with Agriculture and a capital, and highlights the four legal squares on the map', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(ready())
    const begin = withPicker(ready(), (cells) => cells.find((cell) => cell.label === 'E4') ?? null)
    const section = screen.getByRole('region', { name: 'Metropolis' })
    fireEvent.click(within(section).getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    const request = begin.mock.calls[0]?.[0] as unknown as { cells: readonly { label: string }[]; describeCell: (cell: { column: number; row: number; label: string }) => string }
    expect(request.cells.map((cell) => cell.label).sort()).toEqual(['C4', 'D3', 'D5', 'E4'])
    expect(request.describeCell({ column: 3, row: 2, label: 'D3' })).toBe('Grow your capital north onto D3')
    expect(request.describeCell({ column: 2, row: 3, label: 'C4' })).toBe('Grow your capital west onto C4')
    expect(request.describeCell({ column: 4, row: 3, label: 'E4' })).toBe('Grow your capital east onto E4')
    expect(request.describeCell({ column: 3, row: 4, label: 'D5' })).toBe('Grow your capital south onto D5')
    expect(send.mock.calls[0]?.slice(1, 3)).toEqual(['agriculture', expect.any(String)])
    expect(send.mock.calls[0]?.[4]).toEqual({ direction: 'east' })
  })

  it.each([['north', 'D3'], ['west', 'C4'], ['south', 'D5']] as const)('the square tapped names the side: %s', async (direction, label) => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(ready())
    withPicker(ready(), (cells) => cells.find((cell) => cell.label === label) ?? null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ direction })
  })

  it('highlights only the legal sides: an enemy army on E4 and a hut in the new north outskirts leave west and south', async () => {
    const view = ready([piece('foe', 'figures/bluearmy', 'figure', 4, 3), piece('hut', 'resources/hut', 'token', 4, 1)])
    const begin = withPicker(view, () => null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    const cells = (begin.mock.calls[0]?.[0] as unknown as { cells: readonly { label: string }[] }).cells
    expect(cells.map((cell) => cell.label).sort()).toEqual(['C4', 'D5'])
  })

  it('sends nothing when the pick is cancelled', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(ready())
    const begin = withPicker(ready(), () => null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(send).not.toHaveBeenCalled()
  })

  it('offers an occupied growth square and then lets the player choose where all displaced figures go', async () => {
    const view = ready([
      piece('army', 'figures/redarmy', 'figure', 4, 3),
      piece('scout', 'figures/redscout', 'figure', 4, 3),
      piece('building', 'buildings/library', 'building', 4, 3),
    ])
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    let picks = 0
    const begin = withPicker(view, (cells) => {
      const label = picks++ === 0 ? 'E4' : 'F3'
      return cells.find((cell) => cell.label === label) ?? null
    })
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(begin).toHaveBeenCalledTimes(2)
    const targets = begin.mock.calls[1]?.[0]?.cells ?? []
    expect(targets.map((cell) => cell.label)).toContain('F3')
    expect(targets.map((cell) => cell.label)).not.toContain('D4')
    expect(send.mock.calls[0]?.[4]).toEqual({ direction: 'east', figureTarget: { column: 5, row: 2 } })
  })

  it('stops asking when no side is left that the figures could make room for', async () => {
    // As below, with an enemy on C4 too: E4 is then the only side
    const around = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4], [2, 3]] as const
    const view = ready([
      piece('scout', 'figures/redscout', 'figure', 4, 3),
      ...around.map(([column, row], index) => piece(`foe-${index}`, 'figures/bluearmy', 'figure', column, row)),
    ])
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    onTestFinished(() => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView') })
    const begin = withPicker(view, (cells) => cells[0] ?? null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(screen.getByText(/No neighbouring outskirts square can hold/)).toBeTruthy())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect((begin.mock.calls[0]?.[0] as unknown as { cells: readonly { label: string }[] }).cells.map((cell) => cell.label)).toEqual(['E4'])
    expect(begin).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
    expect(scrolled).toHaveBeenCalledWith({ block: 'center' })
  })

  it('says why in a toast when the button that asked is gone, as from the tech dialog', async () => {
    const around = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4], [2, 3]] as const
    const view = ready([
      piece('scout', 'figures/redscout', 'figure', 4, 3),
      ...around.map(([column, row], index) => piece(`foe-${index}`, 'figures/bluearmy', 'figure', column, row)),
    ])
    render(<ToastRegion />)
    let close = (): void => {}
    const begin = vi.fn(async (request: { cells: readonly unknown[] }) => {
      // The dialog the button stood in closes as the map pick starts
      close()
      return request.cells[0]
    })
    const picker: MapPicker = { begin: begin as unknown as MapPicker['begin'], cancel: vi.fn() }
    const { unmount } = render(
      <MapPickerContext.Provider value={picker}>
        <StartOfTurnChoices gameId="g1" view={view} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>,
    )
    close = () => unmount()
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(screen.getByText(/No neighbouring outskirts square can hold/)).toBeTruthy())
  })

  it('says so in the pick bar, and asks for a side again, when the figures have nowhere to go', async () => {
    const around = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4]] as const
    const view = ready([
      piece('scout', 'figures/redscout', 'figure', 4, 3),
      ...around.map(([column, row], index) => piece(`foe-${index}`, 'figures/bluearmy', 'figure', column, row)),
    ])
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    let picks = 0
    const begin = withPicker(view, (cells) => picks++ === 0 ? cells.find((cell) => cell.label === 'E4') ?? null : null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    expect((begin.mock.calls[1]?.[0] as unknown as { title: string }).title).toBe('another side. No square can take the figures on E4, so move them by hand first')
    // The side that did not work is not offered again
    expect((begin.mock.calls[1]?.[0] as unknown as { cells: readonly { label: string }[] }).cells.map((cell) => cell.label)).not.toContain('E4')
    expect(send).not.toHaveBeenCalled()
  })

  it('does not grow or destroy anything when figure relocation is cancelled', async () => {
    const view = ready([piece('scout', 'figures/redscout', 'figure', 4, 3)])
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    let picks = 0
    const begin = withPicker(view, (cells) => picks++ === 0 ? cells.find((cell) => cell.label === 'E4') ?? null : null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    expect(send).not.toHaveBeenCalled()
  })

  it.each([true, false])('uses the post-overbuild stacking limit in the picker (remaining Scientist blockaded: %s)', async (blockaded) => {
    const base = ready([
      piece('free-scientist', 'great people/scientist', 'greatperson', 4, 3),
      piece('remaining-scientist', 'great people/scientist', 'greatperson', 2, 2),
      ...(blockaded ? [piece('enemy', 'figures/bluearmy', 'figure', 2, 2)] : []),
      piece('displaced', 'figures/redarmy', 'figure', 4, 3),
      piece('army', 'figures/redarmy', 'figure', 5, 2),
      piece('scout', 'figures/redscout', 'figure', 5, 2),
    ])
    if (base.you === null) throw new Error('no player')
    const view: PlayerView = {
      ...base,
      you: {
        ...base.you,
        stackingLimit: 3,
        stats: { ...base.you.stats, stacking: 2 },
        items: [{
          id: 'pasteur', kind: 'greatperson', sheetName: 'GREAT_PERSON', itemNumber: 1,
          description: null, used: false, hidden: false, ownerId: 'me',
          name: 'Louis Pasteur', type: 'Scientist',
        }],
      },
    }
    let picks = 0
    const begin = withPicker(view, (cells) => picks++ === 0 ? cells.find((cell) => cell.label === 'E4') ?? null : null)
    fireEvent.click(screen.getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    const targets = begin.mock.calls[1]?.[0]?.cells.map((cell) => cell.label) ?? []
    expect(targets).toContain('F4')
    expect(targets.includes('F3')).toBe(!blockaded)
  })

  it('shows the reason and leaves the button off when no side can grow', () => {
    const reason = 'Your capital cannot grow now: North (D3): An enemy figure stands on D3.'
    renderChoices(ready([], { status: 'unavailable', reason }))
    const section = screen.getByRole('region', { name: 'Metropolis' })
    expect((within(section).getByRole('button', { name: 'Grow your capital into a metropolis' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(section).getByText(reason)).toBeTruthy()
  })

  it('says nothing without Agriculture revealed, or once the capital is a metropolis', () => {
    renderChoices(ready([], { revealed: false }))
    expect(screen.queryByRole('region', { name: 'Metropolis' })).toBeNull()
    cleanup()
    renderChoices(ready([], { label: 'Metropolis D4' }))
    expect(screen.queryByRole('region', { name: 'Metropolis' })).toBeNull()
  })
})

describe('A. P. Giannini', () => {
  const choices = [
    {
      assetId: 'buildings/library',
      label: 'Library',
      squares: [
        { cityPieceId: 'c1', cityLabel: 'Capital B3', column: 2, row: 2, label: 'C3' },
        { cityPieceId: 'c2', cityLabel: 'City F6', column: 5, row: 5, label: 'F6' },
      ],
    },
    { assetId: 'buildings/granary', label: 'Granary', squares: [{ cityPieceId: 'c1', cityLabel: 'Capital B3', column: 1, row: 3, label: 'B4' }] },
  ]
  const giannini = (status: string, reason: string, list: readonly unknown[] = choices) =>
    sotWith({ giannini: { status, reason, choices: list } } as unknown as Partial<StartOfTurn>)
  const READY_TEXT = 'Build one building you have unlocked in one of your cities for free (A. P. Giannini).'
  const section = () => screen.getByRole('region', { name: 'A. P. Giannini: a free building' })

  it('has no section without his card, or before a coin was invested', () => {
    renderChoices(viewOf(sotWith()))
    expect(screen.queryByRole('region', { name: 'A. P. Giannini: a free building' })).toBeNull()
    cleanup()
    renderChoices(viewOf(giannini('unavailable', 'Invest a coin while A. P. Giannini is faceup first.', [])))
    expect(screen.queryByRole('region', { name: 'A. P. Giannini: a free building' })).toBeNull()
  })

  const renderWithBoard = (view: PlayerView, board: ReturnType<typeof boardPicker>) =>
    render(
      <MapPickerContext.Provider value={board.picker}>
        <StartOfTurnChoices gameId="g1" view={view} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>,
    )

  it('has no square dropdown: choosing a building highlights its squares on the board and nothing is sent yet', () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const board = boardPicker()
    renderWithBoard(viewOf(giannini('ready', READY_TEXT)), board)
    expect(within(section()).queryByRole('combobox', { name: 'Square' })).toBeNull()
    expect(board.begin).not.toHaveBeenCalled()
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/library' } })
    expect(board.begin).toHaveBeenCalledTimes(1)
    expect(board.begin.mock.calls[0]?.[0].title).toBe('Library')
    expect(board.cells().map((cell) => cell.label)).toEqual(['C3', 'F6'])
    expect(within(section()).getByText('Pick a square for the Library on the map.')).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends the same payload when a plain square is tapped, and clears the form', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const board = boardPicker()
    renderWithBoard(viewOf(giannini('ready', READY_TEXT)), board)
    const building = within(section()).getByRole('combobox', { name: 'Building' }) as HTMLSelectElement
    fireEvent.change(building, { target: { value: 'buildings/library' } })
    await board.pick('F6')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'gianniniBuild', expect.any(String), 6, {
      cityPieceId: 'c2',
      assetId: 'buildings/library',
      column: 5,
      row: 5,
    })
    await waitFor(() => expect(building.value).toBe(''))
  })

  it('reads a replacing square first: its note is shown and the button builds, with the same payload', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const replacing = [
      {
        assetId: 'buildings/market',
        label: 'Market',
        squares: [
          {
            cityPieceId: 'c1',
            cityLabel: 'City B2',
            column: 2,
            row: 1,
            label: 'C2',
            replaces: { assetId: 'buildings/library', label: 'Library', kind: 'building' },
            note: 'Replaces your Library, which is taken off the board and goes back to the supply.',
          },
          { cityPieceId: 'c2', cityLabel: 'City F6', column: 5, row: 5, label: 'F6' },
        ],
      },
    ]
    const board = boardPicker()
    renderWithBoard(viewOf(giannini('ready', READY_TEXT, replacing)), board)
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/market' } })
    // The cells carry the replaces data the board styles and names its buttons by
    expect(board.cells().find((cell) => cell.label === 'C2')).toMatchObject({ replaces: { label: 'Library' } })
    await board.pick('C2')
    expect(send).not.toHaveBeenCalled()
    expect(within(section()).getByText(/Replaces your Library, which is taken off the board and goes back to the supply\./)).toBeTruthy()
    fireEvent.click(within(section()).getByRole('button', { name: 'Build for free' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'gianniniBuild', expect.any(String), 6, {
      cityPieceId: 'c1',
      assetId: 'buildings/market',
      column: 2,
      row: 1,
    })
  })

  it('can pick another square after reading a note, which opens the board pick again', async () => {
    const replacing = [
      { assetId: 'buildings/market', label: 'Market', squares: [{ cityPieceId: 'c1', cityLabel: 'City B2', column: 2, row: 1, label: 'C2', replaces: { assetId: 'buildings/library', label: 'Library', kind: 'building' }, note: 'Replaces your Library.' }] },
    ]
    const board = boardPicker()
    renderWithBoard(viewOf(giannini('ready', READY_TEXT, replacing)), board)
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/market' } })
    await board.pick('C2')
    expect(board.begin).toHaveBeenCalledTimes(1)
    fireEvent.click(within(section()).getByRole('button', { name: 'Pick another square' }))
    expect(board.begin).toHaveBeenCalledTimes(2)
    expect(within(section()).queryByRole('button', { name: 'Build for free' })).toBeNull()
  })

  it('cancel clears the selection and closes the board pick, and so does Escape on the board', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const board = boardPicker()
    renderWithBoard(viewOf(giannini('ready', READY_TEXT)), board)
    const building = within(section()).getByRole('combobox', { name: 'Building' }) as HTMLSelectElement
    fireEvent.change(building, { target: { value: 'buildings/library' } })
    fireEvent.click(within(section()).getByRole('button', { name: 'Cancel' }))
    expect(board.cancel).toHaveBeenCalledTimes(1)
    expect(building.value).toBe('')
    expect(within(section()).queryByRole('button', { name: 'Cancel' })).toBeNull()

    fireEvent.change(building, { target: { value: 'buildings/granary' } })
    expect(board.begin).toHaveBeenCalledTimes(2)
    await board.escape()
    await waitFor(() => expect(building.value).toBe(''))
    expect(send).not.toHaveBeenCalled()
  })

  it('does not reopen the pick when the send did not go through, and offers a button to start it again', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockRejectedValue(new Error('refused'))
    const quietRun: Run = async (action) => {
      try {
        await action()
      } catch {
        // like GameView: the failure is shown elsewhere
      }
    }
    const board = boardPicker()
    render(
      <MapPickerContext.Provider value={board.picker}>
        <StartOfTurnChoices gameId="g1" view={viewOf(giannini('ready', READY_TEXT))} busy={false} readOnly={false} run={quietRun} />
      </MapPickerContext.Provider>,
    )
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/library' } })
    expect(within(section()).queryByRole('button', { name: 'Pick a square on the map' })).toBeNull()
    await board.pick('F6')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(board.begin).toHaveBeenCalledTimes(1)
    // The building stays chosen, with a way back to the map
    expect((within(section()).getByRole('combobox', { name: 'Building' }) as HTMLSelectElement).value).toBe('buildings/library')
    fireEvent.click(within(section()).getByRole('button', { name: 'Pick a square on the map' }))
    expect(board.begin).toHaveBeenCalledTimes(2)
    expect(within(section()).queryByRole('button', { name: 'Pick a square on the map' })).toBeNull()
  })

  it('moves focus to the Build for free button when a replacing square is picked, and forgets a picked square a refresh took away', async () => {
    const market = (squares: readonly unknown[]) => [{ assetId: 'buildings/market', label: 'Market', squares }]
    const c2 = { cityPieceId: 'c1', cityLabel: 'City B2', column: 2, row: 1, label: 'C2', replaces: { assetId: 'buildings/library', label: 'Library', kind: 'building' }, note: 'Replaces your Library.' }
    const f6 = { cityPieceId: 'c2', cityLabel: 'City F6', column: 5, row: 5, label: 'F6' }
    const board = boardPicker()
    const view = (list: readonly unknown[]) => viewOf(giannini('ready', READY_TEXT, market(list)))
    const wrap = (v: PlayerView) => (
      <MapPickerContext.Provider value={board.picker}>
        <StartOfTurnChoices gameId="g1" view={v} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>
    )
    const { rerender } = render(wrap(view([c2, f6])))
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/market' } })
    await board.pick('C2')
    expect(document.activeElement).toBe(within(section()).getByRole('button', { name: 'Build for free' }))

    // The note is the current one
    rerender(wrap(view([{ ...c2, note: 'Replaces your Library (new note).' }, f6])))
    expect(within(section()).getByText(/new note/)).toBeTruthy()

    // The square is taken: nothing stale can be built, and the pick opens again for the squares left
    const before = board.begin.mock.calls.length
    rerender(wrap(view([f6])))
    expect(within(section()).queryByRole('button', { name: 'Build for free' })).toBeNull()
    expect(board.begin.mock.calls.length).toBeGreaterThan(before)
    expect(board.cells().map((cell) => cell.label)).toEqual(['F6'])
  })

  it('opens the pick for the other building when the choice changes, and closes it when a refresh takes the choice away', () => {
    const board = boardPicker()
    const { rerender } = renderWithBoard(viewOf(giannini('ready', READY_TEXT)), board)
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/library' } })
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/granary' } })
    expect(board.begin).toHaveBeenCalledTimes(2)
    expect(board.cells().map((cell) => cell.label)).toEqual(['B4'])

    // The Granary is gone from the engine's list: its squares are no longer highlighted
    const refreshed = giannini('ready', READY_TEXT, [choices[0]])
    rerender(
      <MapPickerContext.Provider value={board.picker}>
        <StartOfTurnChoices gameId="g1" view={viewOf(refreshed)} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>,
    )
    expect(board.cancel).toHaveBeenCalled()
    expect((within(section()).getByRole('combobox', { name: 'Building' }) as HTMLSelectElement).value).toBe('')
  })

  it('stays as a compact disabled row once the free building was built', () => {
    renderChoices(viewOf(giannini('used', 'The free building has already been done this turn.', [])))
    const button = within(section()).getByRole('button', { name: 'Build for free' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(within(section()).getByText('Used')).toBeTruthy()
    expect(within(section()).queryByRole('combobox')).toBeNull()
  })
})

describe('The Great Wall and The Hanging Gardens', () => {
  it('shows nothing without the wonder', () => {
    renderChoices(viewOf(sotWith()))
    expect(screen.queryByRole('region', { name: 'The Great Wall: free City Walls' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'The Hanging Gardens: a free figure' })).toBeNull()
  })

  it('walls the chosen city with one request', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const wall = { status: 'ready', reason: 'ready', cities: [{ pieceId: 'c1', label: 'Capital B3' }, { pieceId: 'c2', label: 'City F6' }] }
    renderChoices(viewOf(sotWith({ greatWall: wall } as unknown as Partial<StartOfTurn>)))
    fireEvent.click(within(screen.getByRole('region', { name: 'The Great Wall: free City Walls' })).getByRole('button', { name: 'Walls in City F6' }))
    await waitFor(() => expect(send).toHaveBeenCalledWith('g1', 'greatWallWalls', expect.any(String), 6, { cityPieceId: 'c2' }))
  })

  it('offers the figures the engine allows on the wonder square', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const gardens = {
      status: 'ready',
      reason: 'ready',
      square: 'C3',
      figures: [
        { kind: 'army', available: true, reason: null },
        { kind: 'scout', available: false, reason: 'None left in the supply.' },
      ],
    }
    renderChoices(viewOf(sotWith({ hangingGardens: gardens } as unknown as Partial<StartOfTurn>)))
    const region = screen.getByRole('region', { name: 'The Hanging Gardens: a free figure' })
    expect((within(region).getByRole('button', { name: 'Scout on C3' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(region).getByRole('button', { name: 'Army on C3' }))
    await waitFor(() => expect(send).toHaveBeenCalledWith('g1', 'hangingGardensFigure', expect.any(String), 6, { figure: 'army' }))
  })

  it('shows a used wonder as a tag', () => {
    const wall = { status: 'used', reason: 'The Great Wall has already been done this turn.', cities: [] }
    renderChoices(viewOf(sotWith({ greatWall: wall } as unknown as Partial<StartOfTurn>)))
    expect(within(screen.getByRole('region', { name: 'The Great Wall: free City Walls' })).getByText('Used')).toBeTruthy()
  })
})

const renderSpanish = (view: PlayerView) =>
  render(<SpanishFreeBuild gameId="g1" view={view} busy={false} readOnly={false} run={run} />)

describe('Spanish free building', () => {
  const choices = [
    { assetId: 'buildings/bank', label: 'Bank', squares: [{ cityPieceId: 'c1', cityLabel: 'Capital B3', column: 2, row: 2, label: 'C3' }] },
    {
      assetId: 'buildings/market',
      label: 'Market',
      squares: [{ cityPieceId: 'c1', cityLabel: 'Capital B3', column: 1, row: 3, label: 'B4', replaces: { kind: 'building', assetId: 'buildings/temple', label: 'Temple' } }],
    },
  ]
  const spanish = (status: string, reason: string, list: readonly unknown[] = choices) =>
    sotWith({ spanish: { status, reason, choices: list } } as unknown as Partial<StartOfTurn>)
  const READY_TEXT = 'Build one basic building in one of your cities for free, unlocked or not (1 of 1 left).'
  const section = () => screen.getByRole('region', { name: 'Spanish: a free building' })

  it('has no section for another civilization or without a credit', () => {
    renderSpanish(viewOf(sotWith()))
    expect(screen.queryByRole('region', { name: 'Spanish: a free building' })).toBeNull()
  })

  it('is not in the Start of Turn choices, which would show it twice beside the picker above the tabs', () => {
    renderChoices(viewOf(spanish('ready', READY_TEXT)))
    expect(screen.queryByRole('region', { name: 'Spanish: a free building' })).toBeNull()
  })

  it('sends the choice to spanishBuild with the same payload as Giannini, from a square tapped on the board', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const board = boardPicker()
    render(
      <MapPickerContext.Provider value={board.picker}>
        <SpanishFreeBuild gameId="g1" view={viewOf(spanish('ready', READY_TEXT))} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>,
    )
    expect(within(section()).queryByRole('combobox', { name: 'Square' })).toBeNull()
    fireEvent.change(within(section()).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/bank' } })
    await board.pick('C3')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'spanishBuild', expect.any(String), 6, {
      cityPieceId: 'c1',
      assetId: 'buildings/bank',
      column: 2,
      row: 2,
    })
  })

  it('shows a missing legal square as unavailable with its reason, not as used', () => {
    const reason = 'No basic building has an empty legal square in the outskirts of your cities. Your free building is kept (1 left).'
    renderSpanish(viewOf(spanish('unavailable', reason, [])))
    const button = within(section()).getByRole('button', { name: 'Build for free' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(within(section()).queryByText('Used')).toBeNull()
    // Said once, in the text: no second copy in a hint beside the button
    expect(screen.getAllByText(reason)).toHaveLength(1)
  })
})

describe('PyramidsGovernmentChoice', () => {
  const view = (pyramidsChoice: readonly string[] | null): PlayerView =>
    ({ rev: 6, you: { playerId: 'me', username: 'Alice', pyramidsChoice }, opponents: [] }) as unknown as PlayerView

  it('offers each government after a blockade has lifted, and nothing otherwise', () => {
    const none = render(<PyramidsGovernmentChoice gameId="g1" view={view(null)} busy={false} readOnly={false} run={run} />)
    expect(none.container.textContent).toBe('')
    cleanup()
    render(<PyramidsGovernmentChoice gameId="g1" view={view(['Republic', 'Monarchy'])} busy={false} readOnly={false} run={run} />)
    expect(screen.getByRole('button', { name: 'Take Republic' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Take Monarchy' })).toBeTruthy()
  })
})

describe('Free building house rule', () => {
  const free = {
    techName: 'Pottery',
    status: 'ready',
    reason: 'Pottery gives you a Granary for free in one of your cities.',
    choices: [
      { assetId: 'buildings/granary', label: 'Granary', squares: [{ cityPieceId: 'c1', cityLabel: 'Capital B3', column: 2, row: 2, label: 'C3' }] },
    ],
  }
  const view = (list: readonly unknown[]) => viewOf(sotWith({ houseFreeBuildings: list } as unknown as Partial<StartOfTurn>))

  it('is absent without the rule', () => {
    render(<HouseFreeBuilds gameId="g1" view={viewOf(sotWith())} busy={false} readOnly={false} run={run} />)
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('has a picker per tech and sends the tapped square to that tech\'s action', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const board = boardPicker()
    render(
      <MapPickerContext.Provider value={board.picker}>
        <HouseFreeBuilds gameId="g1" view={view([free])} busy={false} readOnly={false} run={run} />
      </MapPickerContext.Provider>,
    )
    const section = screen.getByRole('region', { name: 'Pottery: a free building' })
    fireEvent.change(within(section).getByRole('combobox', { name: 'Building' }), { target: { value: 'buildings/granary' } })
    await board.pick('C3')
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith('g1', 'houseFreeBuild:Pottery', expect.any(String), 6, {
        cityPieceId: 'c1',
        assetId: 'buildings/granary',
        column: 2,
        row: 2,
      }),
    )
  })
})
