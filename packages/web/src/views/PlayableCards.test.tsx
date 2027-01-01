// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SQUARE_SIZE,
  createBoard,
  createGame,
  findBoardAsset,
  mapTop,
  toPlayerView,
} from '@civ/engine'
import type { BoardPiece, HordeSquare, HordeTarget, PlayableCard } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { resetPendingRequestIds } from './AssistedActions.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import type { Run } from './GameView.js'
import { MapPickerContext } from './mapPick.js'
import type { MapPicker } from './mapPick.js'
import { PlayCardControl, PlayableCardList, timingLabel } from './PlayableCards.js'

beforeEach(() => {
  resetPendingRequestIds()
})
afterEach(() => {
  cleanup()
  localStorage.removeItem('civ.panel.hand')
  vi.restoreAllMocks()
})

const card = (overrides: Partial<PlayableCard> = {}): PlayableCard => ({
  itemId: 'c1',
  name: 'Counterfeiters',
  kind: 'culture',
  description: 'Start of Turn: Choose another player. That player must discard one coin token of your choice.',
  inEffect: false,
  timings: ['SOT'],
  targets: { kind: 'players', min: 1, max: 1 },
  prompt: 'Which player discards a coin token?',
  resources: [],
  automatic: null,
  passive: false,
  discards: true,
  coinSources: [],
  substituteResources: [],
  status: 'ready',
  reason: 'Can be played in start of turn, which you are in.',
  ...overrides,
})

const BOB = { playerId: 'bob', username: 'Bob' }
const CAROL = { playerId: 'carol', username: 'Carol' }
const DAN = { playerId: 'dan', username: 'Dan' }

function viewWith(cards: readonly PlayableCard[], opponents = [BOB, CAROL]): PlayerView {
  return {
    rev: 8,
    you: { playerId: 'me', username: 'Alice', playableCards: cards },
    opponents,
  } as unknown as PlayerView
}

const run: Run = async (action) => {
  await action()
}

const renderControl = (
  view: PlayerView,
  playable: PlayableCard,
  props: { busy?: boolean; readOnly?: boolean } = {},
) =>
  render(
    <PlayCardControl
      card={playable}
      gameId="g1"
      view={view}
      busy={props.busy ?? false}
      readOnly={props.readOnly ?? false}
      run={run}
    />,
  )

const playButton = (name = 'Counterfeiters', verb = 'Play'): HTMLButtonElement =>
  screen.getByRole('button', { name: `${verb} ${name}` }) as HTMLButtonElement
const playRouteButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: /^Play .+ on this route$/ }) as HTMLButtonElement
const confirmButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: /^Confirm/ }) as HTMLButtonElement

describe('a used Great Person', () => {
  it('shows as in effect with no button', () => {
    render(
      <PlayCardControl
        card={card({ kind: 'greatPerson', discards: false, status: 'used', inEffect: true, reason: 'Used.' })}
        gameId="g1"
        view={viewWith([])}
        busy={false}
        run={vi.fn() as unknown as Run}
      />,
    )
    expect(screen.getByText('In effect')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('the Play button', () => {
  it('is enabled for a card that is ready, and opens a form that names what the game does', () => {
    renderControl(viewWith([card()]), card())
    expect(playButton().disabled).toBe(false)
    expect(screen.queryByRole('form')).toBeNull()
    fireEvent.click(playButton())
    const form = screen.getByRole('form', { name: 'Play Counterfeiters' })
    expect(within(form).getByText(/The game logs this and discards the card\. It does not apply the effect/)).toBeTruthy()
    expect(playButton().getAttribute('aria-expanded')).toBe('true')
  })

  it('is disabled with the reason in its title and behind help when it cannot be played now', () => {
    const waiting = card({ status: 'wrong-phase', reason: 'Played in start of turn. You are in trade.' })
    renderControl(viewWith([waiting]), waiting)
    expect(playButton().disabled).toBe(true)
    expect(playButton().getAttribute('title')).toBe('Played in start of turn. You are in trade.')
    expect(screen.queryByText('Played in start of turn. You are in trade.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Counterfeiters' }))
    expect(within(screen.getByRole('dialog')).getByText('Played in start of turn. You are in trade.')).toBeTruthy()
    fireEvent.click(playButton())
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('is disabled while the page is busy or read only, and for a spectator renders nothing', () => {
    renderControl(viewWith([card()]), card(), { busy: true })
    expect(playButton().disabled).toBe(true)
    cleanup()
    renderControl(viewWith([card()]), card(), { readOnly: true })
    expect(playButton().disabled).toBe(true)
    cleanup()
    const { container } = renderControl({ rev: 1, you: null, opponents: [] } as unknown as PlayerView, card())
    expect(container.textContent).toBe('')
  })

  it('says Use for a Great Person that stays faceup', () => {
    const stays = card({ name: 'William Shakespeare', kind: 'greatPerson', discards: false, targets: { kind: 'none' }, prompt: '' })
    renderControl(viewWith([stays]), stays)
    // The accessible name starts with the visible text, so "click Use" finds it
    expect(playButton('William Shakespeare', 'Use').textContent).toBe('Use')
    fireEvent.click(playButton('William Shakespeare', 'Use'))
    expect(screen.getByRole('button', { name: 'Confirm use' })).toBeTruthy()
    expect(screen.getByText(/turns the card faceup/)).toBeTruthy()
  })
})

describe('passive Great Persons', () => {
  it('says the passive effect is active while the card stays faceup', () => {
    const valmiki = card({
      name: 'Valmiki',
      kind: 'greatPerson',
      timings: ['ANY'],
      targets: { kind: 'none' },
      prompt: '',
      discards: false,
      passive: true,
      automatic: 'your culture hand size is increased by 2 while Valmiki is faceup',
    })
    renderControl(viewWith([valmiki]), valmiki)
    fireEvent.click(playButton('Valmiki', 'Use'))
    expect(screen.getByText(/The passive effect is active while it stays faceup/)).toBeTruthy()
  })
})

describe('choosing who the card names', () => {
  it('asks the card’s own question and cannot be confirmed before a player is chosen', () => {
    renderControl(viewWith([card()]), card())
    fireEvent.click(playButton())
    expect(screen.getByText('Which player discards a coin token?')).toBeTruthy()
    expect(screen.getByText('Choose 1.')).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    expect(confirmButton().disabled).toBe(false)
  })

  it('stops at the most players a card names', () => {
    const depression = card({
      name: 'Depression',
      targets: { kind: 'players', min: 1, max: 2 },
      prompt: 'Which players discard a coin token?',
    })
    renderControl(viewWith([depression], [BOB, CAROL, DAN]), depression)
    fireEvent.click(playButton('Depression'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    expect((screen.getByRole('checkbox', { name: 'Dan' }) as HTMLInputElement).disabled).toBe(true)
    // Taking one off frees the third
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    expect((screen.getByRole('checkbox', { name: 'Dan' }) as HTMLInputElement).disabled).toBe(false)
  })

  it('lets an optional target be left empty', () => {
    const sabotage = card({
      name: 'Sabotage',
      targets: { kind: 'players', min: 0, max: 1 },
      prompt: 'Whose building is destroyed? (optional)',
    })
    renderControl(viewWith([sabotage]), sabotage)
    fireEvent.click(playButton('Sabotage'))
    expect(screen.getByText('Choose one, or nobody.')).toBeTruthy()
    expect(confirmButton().disabled).toBe(false)
  })

  it('chooses the only other player by itself when the card must name one', () => {
    renderControl(viewWith([card()], [BOB]), card())
    fireEvent.click(playButton())
    expect((screen.getByRole('checkbox', { name: 'Bob' }) as HTMLInputElement).checked).toBe(true)
    expect(confirmButton().disabled).toBe(false)
  })

  it('says a card that hits everybody names every other player, and asks nobody', () => {
    const scandal = card({ name: 'Bank Scandal', targets: { kind: 'allOthers' }, prompt: '' })
    renderControl(viewWith([scandal]), scandal)
    fireEvent.click(playButton('Bank Scandal'))
    expect(screen.getByText('This card names every other player.')).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(confirmButton().disabled).toBe(false)
  })

  it('needs a resource for a gift, from the list the card allows', () => {
    const gift = card({
      name: 'A Gift from Afar',
      timings: ['ANY'],
      targets: { kind: 'players', min: 1, max: 1 },
      resources: ['Iron', 'Wheat', 'Spy', 'Silk'],
    })
    renderControl(viewWith([gift]), gift)
    fireEvent.click(playButton('A Gift from Afar'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    expect(confirmButton().disabled).toBe(true)
    const select = screen.getByRole('combobox') as HTMLSelectElement
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose a resource',
      'Iron',
      'Wheat',
      'Spy',
      'Silk',
    ])
    fireEvent.change(select, { target: { value: 'Iron' } })
    expect(confirmButton().disabled).toBe(false)
  })

  it('asks which coin token Mother Teresa gives, and sends its source', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const teresa = card({
      name: 'Mother Teresa',
      timings: ['SOT'],
      targets: { kind: 'players', min: 1, max: 1 },
      prompt: 'Who receives the coin token?',
      coinSources: [
        { key: 'sheet', label: 'Sheet', coins: 2 },
        { key: 'pottery', label: 'Pottery (I)', coins: 1 },
      ],
    })
    renderControl(viewWith([teresa]), teresa)
    fireEvent.click(playButton('Mother Teresa'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    expect(confirmButton().disabled).toBe(true)
    const select = screen.getByRole('combobox') as HTMLSelectElement
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose a coin token',
      'Sheet (2)',
      'Pottery (I) (1)',
    ])
    fireEvent.change(select, { target: { value: 'pottery' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob'], coinSource: 'pottery' })
  })

  it('asks for the agreement of a United Nations owner it names, and sends it as consents', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const event = card({ unitedNations: ['bob'] })
    renderControl(viewWith([event]), event)
    fireEvent.click(playButton())
    // Naming Carol needs nobody's agreement
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    expect(screen.queryByText(/Bob has agreed/)).toBeNull()
    expect(confirmButton().disabled).toBe(false)
    // Naming Bob does, and Confirm waits for it
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    expect(screen.getByText(/Culture events cannot target the owner of the United Nations/)).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /Bob has agreed/ }))
    expect(confirmButton().disabled).toBe(false)
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob'], consents: ['bob'] })
  })

  it('asks which resource Marie Curie substitutes for Uranium, and sends it', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const curie = card({
      name: 'Marie Curie',
      timings: ['ANY'],
      targets: { kind: 'none' },
      prompt: '',
      substituteResources: ['Iron', 'Wheat'],
    })
    renderControl(viewWith([curie]), curie)
    fireEvent.click(playButton('Marie Curie'))
    expect(confirmButton().disabled).toBe(true)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Wheat' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], substitute: 'Wheat' })
  })

  it('asks Albert Einstein which way and how much to turn, and sends it', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const einstein = card({
      name: 'Albert Einstein',
      timings: ['CM'],
      targets: { kind: 'none' },
      prompt: '',
      conversion: { trade: 6, culture: 2 },
    })
    renderControl(viewWith([einstein]), einstein)
    fireEvent.click(playButton('Albert Einstein'))
    expect(confirmButton().disabled).toBe(true)
    const amount = screen.getByRole('spinbutton', { name: 'Amount to turn' })
    fireEvent.change(amount, { target: { value: '7' } })
    expect(confirmButton().disabled).toBe(true)
    fireEvent.change(amount, { target: { value: '4' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], convert: { from: 'trade', amount: 4 } })
  })

  it('asks Jacques Cousteau where the Harbors go, at most three, and sends the squares', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const squares = [
      { cityPieceId: 'p1', cityLabel: 'City at B2', column: 2, row: 0, label: 'C1' },
      { cityPieceId: 'p1', cityLabel: 'City at B2', column: 3, row: 0, label: 'D1' },
      { cityPieceId: 'p1', cityLabel: 'City at B2', column: 4, row: 0, label: 'E1' },
      { cityPieceId: 'p1', cityLabel: 'City at B2', column: 5, row: 0, label: 'F1' },
    ]
    const cousteau = card({ name: 'Jacques Cousteau', timings: ['SOT'], targets: { kind: 'none' }, prompt: '', harbors: squares })
    renderControl(viewWith([cousteau]), cousteau)
    fireEvent.click(playButton('Jacques Cousteau'))
    expect(confirmButton().disabled).toBe(true)
    for (const label of ['C1', 'D1', 'E1']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(`^${label}`) }))
    expect((screen.getByRole('checkbox', { name: /^F1/ }) as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /^E1/ }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({
      itemId: 'c1',
      targets: [],
      harbors: [
        { cityPieceId: 'p1', column: 2, row: 0 },
        { cityPieceId: 'p1', column: 3, row: 0 },
      ],
    })
  })

  it('forgets ticked Harbor squares that a refresh took away', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const square = (column: number, label: string) => ({ cityPieceId: 'p1', cityLabel: 'City at B2', column, row: 0, label })
    const first = card({ name: 'Jacques Cousteau', timings: ['SOT'], targets: { kind: 'none' }, prompt: '', harbors: [square(2, 'C1'), square(3, 'D1'), square(4, 'E1'), square(5, 'F1')] })
    const { rerender } = renderControl(viewWith([first]), first)
    fireEvent.click(playButton('Jacques Cousteau'))
    for (const label of ['C1', 'D1', 'E1']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(`^${label}`) }))

    const later = { ...first, harbors: [square(5, 'F1')] }
    rerender(<PlayCardControl card={later} gameId="g1" view={viewWith([later])} busy={false} readOnly={false} run={run} />)
    expect((screen.getByRole('checkbox', { name: /^F1/ }) as HTMLInputElement).disabled).toBe(false)
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /^F1/ }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], harbors: [{ cityPieceId: 'p1', column: 5, row: 0 }] })
  })

  it('lets Gustavus Adolphus choose a unit deck for each unit of the battle force and sends them', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const gustavus = card({
      name: 'Gustavus Adolphus',
      kind: 'greatPerson',
      timings: ['BATTLE'],
      targets: { kind: 'none' },
      prompt: '',
      discards: true,
      gustavus: { count: 3, sheets: ['INFANTRY', 'MOUNTED', 'ARTILLERY'] },
    })
    renderControl(viewWith([gustavus]), gustavus)
    fireEvent.click(playButton('Gustavus Adolphus'))
    const selects = screen.getAllByRole('combobox') as HTMLSelectElement[]
    expect(selects).toHaveLength(3)
    expect(selects.map((select) => select.value)).toEqual(['INFANTRY', 'INFANTRY', 'INFANTRY'])
    fireEvent.change(selects[1] as HTMLSelectElement, { target: { value: 'MOUNTED' } })
    fireEvent.change(selects[2] as HTMLSelectElement, { target: { value: 'ARTILLERY' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], units: ['INFANTRY', 'MOUNTED', 'ARTILLERY'] })
  })

  it('lets Nationalism build up to two units: a count, a deck for each unit, and sends them', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const nationalism = card({
      name: 'Nationalism',
      kind: 'culture',
      timings: ['BATTLE'],
      targets: { kind: 'none' },
      prompt: '',
      discards: true,
      freeUnits: { max: 2, sheets: ['INFANTRY', 'MOUNTED', 'ARTILLERY'] },
    })
    renderControl(viewWith([nationalism]), nationalism)
    fireEvent.click(playButton('Nationalism'))
    // Two units until the player says fewer, each from the first deck until another is chosen
    expect((screen.getByRole('combobox', { name: /Number of units/ }) as HTMLSelectElement).value).toBe('2')
    const decks = (): HTMLSelectElement[] => screen.getAllByRole('combobox', { name: /^Unit \d/ }) as HTMLSelectElement[]
    expect(decks().map((select) => select.value)).toEqual(['INFANTRY', 'INFANTRY'])
    fireEvent.change(decks()[1] as HTMLSelectElement, { target: { value: 'ARTILLERY' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], units: ['INFANTRY', 'ARTILLERY'] })
  })

  it('lets Patriotism build fewer units, and Duty and Honor has no count to choose', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const base = { kind: 'culture' as const, timings: ['BATTLE' as const], targets: { kind: 'none' as const }, prompt: '', discards: true }
    const patriotism = card({ ...base, name: 'Patriotism', freeUnits: { max: 3, sheets: ['INFANTRY', 'MOUNTED'] } })
    const { unmount } = renderControl(viewWith([patriotism]), patriotism)
    fireEvent.click(playButton('Patriotism'))
    expect(screen.getAllByRole('combobox', { name: /^Unit \d/ })).toHaveLength(3)
    fireEvent.change(screen.getByRole('combobox', { name: /Number of units/ }), { target: { value: '1' } })
    expect(screen.getAllByRole('combobox', { name: /^Unit \d/ })).toHaveLength(1)
    fireEvent.change(screen.getByRole('combobox', { name: /^Unit 1/ }), { target: { value: 'MOUNTED' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], units: ['MOUNTED'] })
    unmount()

    const duty = card({ ...base, name: 'Duty and Honor', freeUnits: { max: 1, sheets: ['INFANTRY', 'MOUNTED'] } })
    renderControl(viewWith([duty]), duty)
    fireEvent.click(playButton('Duty and Honor'))
    expect(screen.queryByRole('combobox', { name: /Number of units/ })).toBeNull()
    expect(screen.getAllByRole('combobox', { name: /^Unit \d/ })).toHaveLength(1)
  })

  it('lets Nikola Tesla choose the tech to place one level lower, and sends its name', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const tesla = card({
      name: 'Nikola Tesla',
      kind: 'greatPerson',
      timings: ['RESEARCH'],
      targets: { kind: 'none' },
      prompt: '',
      discards: true,
      tesla: [
        { name: 'Democracy', level: 2, trade: 11, to: 1 },
        { name: 'Sanitation', level: 3, trade: 16, to: 2 },
      ],
    })
    renderControl(viewWith([tesla]), tesla)
    fireEvent.click(playButton('Nikola Tesla'))
    expect(screen.getByText(/costs the trade of its own level/)).toBeTruthy()
    // Two techs are on offer, so none is chosen until one is picked
    expect((confirmButton() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Sanitation \(level 3, 16 trade\) goes to level 2/ }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], tech: 'Sanitation' })
  })

  it('plays Mark Twain through the log: no action picker on the card itself', () => {
    const twain = card({
      name: 'Mark Twain',
      kind: 'greatPerson',
      timings: ['ANY'],
      discards: true,
    })
    renderControl(viewWith([twain]), twain)
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByLabelText('Action to cancel')).toBeNull()
    expect(screen.getByRole('button', { name: 'Play Mark Twain' })).toBeTruthy()
  })

  it('lets Frida Kahlo discard the ticked culture cards and sends their ids', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const frida = card({
      name: 'Frida Kahlo',
      kind: 'greatPerson',
      timings: ['ANY'],
      targets: { kind: 'none' },
      prompt: '',
      cultureHand: [
        { itemId: 'k1', name: 'Marketplace Fire' },
        { itemId: 'k2', name: 'Plague' },
      ],
    })
    renderControl(viewWith([frida]), frida)
    fireEvent.click(playButton('Frida Kahlo'))
    expect(screen.getByText(/draw back up to your culture hand size/)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Discard Plague/ }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], discard: ['k2'] })
  })

  it('lets Frida Kahlo be played with nothing ticked, sending an empty discard list', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const frida = card({
      name: 'Frida Kahlo',
      kind: 'greatPerson',
      timings: ['ANY'],
      targets: { kind: 'none' },
      prompt: '',
      cultureHand: [{ itemId: 'k1', name: 'Marketplace Fire' }],
    })
    renderControl(viewWith([frida]), frida)
    fireEvent.click(playButton('Frida Kahlo'))
    expect(confirmButton().disabled).toBe(false)
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], discard: [] })
  })

  it('forgets a ticked culture card that left the hand, and shows no boxes for another card', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const first = card({
      name: 'Frida Kahlo',
      kind: 'greatPerson',
      timings: ['ANY'],
      targets: { kind: 'none' },
      prompt: '',
      cultureHand: [
        { itemId: 'k1', name: 'Marketplace Fire' },
        { itemId: 'k2', name: 'Plague' },
      ],
    })
    const { rerender } = renderControl(viewWith([first]), first)
    fireEvent.click(playButton('Frida Kahlo'))
    fireEvent.click(screen.getByRole('checkbox', { name: /Discard Marketplace Fire/ }))
    const later = { ...first, cultureHand: [{ itemId: 'k2', name: 'Plague' }] }
    rerender(<PlayCardControl card={later} gameId="g1" view={viewWith([later])} busy={false} readOnly={false} run={run} />)
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], discard: [] })

    cleanup()
    renderControl(viewWith([card()]), card())
    fireEvent.click(playButton('Counterfeiters'))
    expect(screen.queryByText(/Discard /)).toBeNull()
  })

  it('closes the form on Cancel without sending anything', () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderControl(viewWith([card()]), card())
    fireEvent.click(playButton())
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('form')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('confirming', () => {
  it('sends one request with the card, the players, the revision and a request id, then closes', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    renderControl(viewWith([card()]), card())
    fireEvent.click(playButton())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    fireEvent.click(confirmButton())

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'playCard', expect.any(String), 8, { itemId: 'c1', targets: ['carol'] })
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
  })

  it('sends the resource only for a card that is played as one, and no targets for a card that names none', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const generous = card({
      name: 'A Generous Gift',
      timings: ['ANY'],
      targets: { kind: 'none' },
      prompt: '',
      resources: ['Iron', 'Wheat'],
    })
    renderControl(viewWith([generous]), generous)
    fireEvent.click(playButton('A Generous Gift'))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Wheat' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g1', 'playCard', expect.any(String), 8, {
      itemId: 'c1',
      targets: [],
      resource: 'Wheat',
    })
  })

  it('sends no targets for a card that names every other player', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const scandal = card({ name: 'Bank Scandal', targets: { kind: 'allOthers' }, prompt: '' })
    renderControl(viewWith([scandal]), scandal)
    fireEvent.click(playButton('Bank Scandal'))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [] })
  })

  it('sends one request for a double click', async () => {
    let release: (view: PlayerView) => void = () => undefined
    const send = vi.spyOn(api, 'actionWithArgs').mockImplementation(
      () => new Promise<PlayerView>((resolve) => (release = resolve)),
    )
    renderControl(viewWith([card()]), card())
    fireEvent.click(playButton())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    fireEvent.click(confirmButton())
    fireEvent.click(confirmButton())
    expect(send).toHaveBeenCalledTimes(1)
    release({} as PlayerView)
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
  })

  it('sends the same request id again when the answer was lost, and a new one once the press settled', async () => {
    const send = vi
      .spyOn(api, 'actionWithArgs')
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({} as PlayerView)
    const quiet: Run = async (action) => {
      try {
        await action()
      } catch {
        /* GameView shows it */
      }
    }
    render(<PlayCardControl card={card()} gameId="g1" view={viewWith([card()])} busy={false} run={quiet} />)
    fireEvent.click(playButton())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // The form is still open, so the same button can be pressed again
    await waitFor(() => expect((confirmButton() as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1]?.[2]).toBe(send.mock.calls[0]?.[2])
  })

  it('keeps the form open when the server refuses, so the player can change the choice', async () => {
    vi.spyOn(api, 'actionWithArgs').mockRejectedValue(new Error('refused'))
    const quiet: Run = async (action) => {
      try {
        await action()
      } catch {
        /* GameView shows it */
      }
    }
    render(
      <PlayCardControl card={card()} gameId="g1" view={viewWith([card()])} busy={false} run={quiet} />,
    )
    fireEvent.click(playButton())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(api.actionWithArgs).toHaveBeenCalled())
    expect(screen.getByRole('form', { name: 'Play Counterfeiters' })).toBeTruthy()
  })
})

const testBoard = createBoard()
const testArmy = findBoardAsset('figures/redarmy')
if (testArmy === undefined) throw new Error('missing army asset')
const testFigure: BoardPiece = {
  id: 'army-galileo',
  assetId: testArmy.id,
  path: testArmy.path,
  label: testArmy.label,
  category: 'figure',
  x: Math.round((SQUARE_SIZE - testArmy.width) / 2),
  y: Math.round(mapTop(testBoard) + (SQUARE_SIZE - testArmy.height) / 2),
  width: testArmy.width,
  height: testArmy.height,
  rotation: 0,
  placedBy: 'me',
}
// Tile backs under the squares the tests use, so they count as explored (fog is not walked onto).
const tileBack = findBoardAsset('tiles/tileback')
if (tileBack === undefined) throw new Error('missing tile back asset')
const testTiles: BoardPiece[] = [0, 4].map((slotRow) => ({
  id: `tile-${slotRow}`,
  assetId: tileBack.id,
  path: tileBack.path,
  label: tileBack.label,
  category: 'tile',
  x: 0,
  y: mapTop(testBoard) + slotRow * SQUARE_SIZE,
  width: tileBack.width,
  height: tileBack.height,
  rotation: 0,
  placedBy: 'me',
}))
const testView = {
  rev: 8,
  activeTurn: { turnNumber: 1 },
  board: { ...testBoard, pieces: [testFigure, ...testTiles] },
  communismLocks: [],
  brandenburgZones: [],
  you: {
    playerId: 'me',
    username: 'Alice',
    color: 'Red',
    civilization: null,
    stats: { mvmt: '2' },
    items: [],
    socialPolicies: [],
    techsChosen: [],
    playerTurns: [],
    stackingLimit: 2,
  },
  opponents: [],
} as unknown as PlayerView

describe('Galileo Galilei', () => {
  const galileo = card({
    itemId: 'gp-galileo',
    name: 'Galileo Galilei',
    kind: 'greatPerson',
    description:
      'City Management: You may discard this card to choose a square on the outer edge of the map. Move your figures in that square to any empty square on the outer edge of the map. They cannot move again this turn.',
    timings: ['CM'],
    targets: { kind: 'none' },
    prompt: '',
    automatic:
      'moves every figure in the chosen outer-edge square to another outer-edge square and locks them for the turn',
    discards: true,
    status: 'ready',
    reason: 'Can be played in city management, which you are in.',
  })

  const board = testBoard
  const view = testView

  it('goes straight from the source pick to the edge pick and asks to confirm', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 0, row: 0, label: 'A1' })
      .mockResolvedValueOnce({ column: 0, row: 2, label: 'A3' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={galileo} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )

    fireEvent.click(playButton('Galileo Galilei'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    expect(begin.mock.calls[1]?.[0]).toMatchObject({
      title: 'the Galileo destination square',
    })
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/A1 to A3/))

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({
      itemId: 'gp-galileo',
      from: { column: 0, row: 0 },
      to: { column: 0, row: 2 },
    })
    expect(send.mock.calls[0]?.[4]).not.toHaveProperty('route')
  })

  it('leaves the card unplayed when the Galileo confirmation is cancelled', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 0, row: 0, label: 'A1' })
      .mockResolvedValueOnce({ column: 0, row: 2, label: 'A3' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={galileo} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Galileo Galilei'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))

    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Choose destination square' })).toBeTruthy()
  })

  it('keeps the source button pressable when no figure is on the edge, with a reason', () => {
    const begin = vi.fn()
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }
    const emptyView = {
      ...view,
      board: { ...board, pieces: [] },
    } as unknown as PlayerView
    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={galileo} gameId="g1" view={emptyView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )

    fireEvent.click(playButton('Galileo Galilei'))
    const source = screen.getByRole('button', { name: 'Choose source square' }) as HTMLButtonElement
    expect(source.disabled).toBe(false)
    fireEvent.click(source)
    expect(screen.getByText(/None of your figures is on the map/)).toBeTruthy()
    expect(begin).not.toHaveBeenCalled()
  })

  it('cancels an open board pick when the card form closes', async () => {
    const begin = vi.fn().mockResolvedValue(null)
    const cancel = vi.fn()
    const mapPicker: MapPicker = { begin, cancel }
    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={galileo} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )

    fireEvent.click(playButton('Galileo Galilei'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('form', { name: 'Play Galileo Galilei' })).toBeNull()
  })
})

describe('movement culture cards', () => {
  const board = testBoard
  const figure = testFigure
  const view = testView
  const migrants = card({
    itemId: 'c-migrants',
    name: 'Migrants',
    description:
      'City Management : Switch one of your social policies. / Movement : Move one of your figures up to 2 squares to an empty square.',
    timings: ['CM', 'MOVEMENT'],
    targets: { kind: 'none' },
    prompt: '',
    automatic: 'moves one of your figures up to 2 squares to an empty square',
    mapMove: { kind: 'one', allowance: 2 },
    status: 'ready',
    reason: 'Can be played in movement, which you are in.',
  })

  it('picks one figure and an empty destination and sends both', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 0, row: 0, label: 'A1' })
      .mockResolvedValueOnce({ column: 0, row: 2, label: 'A3' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={migrants} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Migrants'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    await screen.findByText(/^Route: A1 → A2 → A3 \(2 of 2 squares\)$/)
    fireEvent.click(playRouteButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({
      itemId: 'c-migrants',
      from: { column: 0, row: 0 },
      to: { column: 0, row: 2 },
      figureId: 'army-galileo',
      route: [{ column: 0, row: 1 }, { column: 0, row: 2 }],
    })
  })

  describe('the route', () => {
    const roomy = { ...migrants, mapMove: { kind: 'one', allowance: 4 } } as PlayableCard
    const a1 = { column: 0, row: 0, label: 'A1' }
    const a3 = { column: 0, row: 2, label: 'A3' }
    const b1 = { column: 1, row: 0, label: 'B1' }
    const cellsOf = (route: readonly { column: number; row: number }[]) => route.map(({ column, row }) => ({ column, row }))

    /** Opens Migrants, picks A1 and A3 and returns the picker double and the sent requests. */
    const openRoute = async (picks: readonly unknown[] = []) => {
      const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
      const begin = vi.fn().mockResolvedValueOnce(a1).mockResolvedValueOnce(a3)
      for (const pick of picks) begin.mockResolvedValueOnce(pick)
      const showRoute = vi.fn()
      const cancel = vi.fn()
      render(
        <MapPickerContext.Provider value={{ begin, cancel, showRoute }}>
          <PlayCardControl card={roomy} gameId="g1" view={view} busy={false} run={run} />
        </MapPickerContext.Provider>,
      )
      fireEvent.click(playButton('Migrants'))
      fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
      await screen.findByText(/^Route: A1 → A2 → A3 \(2 of 4 squares\)$/)
      return { send, begin, showRoute, cancel }
    }

    it('shows the planned route on the map and asks nothing before Play', async () => {
      const confirm = vi.spyOn(window, 'confirm')
      const { send, showRoute } = await openRoute()
      expect(showRoute).toHaveBeenLastCalledWith({
        route: [{ column: 0, row: 1 }, { column: 0, row: 2 }],
        via: [],
      })
      expect(send).not.toHaveBeenCalled()
      expect(confirm).not.toHaveBeenCalled()
    })

    it('sends the route with a waypoint, and the route preview follows it', async () => {
      const { send, begin, showRoute } = await openRoute([b1])
      fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
      await waitFor(() => expect(begin).toHaveBeenCalledTimes(3))
      const request = begin.mock.calls[2]?.[0] as { cells: { column: number; row: number }[] }
      // The destination and the start are not waypoints; a square that fits the route is
      expect(request.cells).toContainEqual(expect.objectContaining({ column: 1, row: 0 }))
      expect(request.cells).not.toContainEqual(expect.objectContaining({ column: 0, row: 2 }))
      expect(request.cells).not.toContainEqual(expect.objectContaining({ column: 0, row: 0 }))
      await screen.findByText(/^Route: A1 → B1 → .* → A3 \(4 of 4 squares\)$/)
      const preview = showRoute.mock.lastCall?.[0] as { route: { column: number; row: number }[]; via: unknown[] }
      expect(preview.via).toEqual([{ column: 1, row: 0 }])
      expect(preview.route[0]).toEqual({ column: 1, row: 0 })
      expect(preview.route).toHaveLength(4)
      expect(preview.route[3]).toEqual({ column: 0, row: 2 })

      fireEvent.click(playRouteButton())
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      expect(send.mock.calls[0]?.[4]).toMatchObject({ to: { column: 0, row: 2 }, route: cellsOf(preview.route) })
      // Closing the form takes the route off the map
      await waitFor(() => expect(showRoute).toHaveBeenLastCalledWith(null))
    })

    it('Remove last stop ends the route at the last waypoint, and Reset drops the waypoints', async () => {
      const { begin, showRoute } = await openRoute([b1])
      fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
      await screen.findByText(/\(4 of 4 squares\)/)
      fireEvent.click(screen.getByRole('button', { name: 'Remove last stop' }))
      await screen.findByText(/^Route: A1 → B1 \(1 of 4 squares\)$/)
      expect(showRoute).toHaveBeenLastCalledWith({ route: [{ column: 1, row: 0 }], via: [] })
      expect(screen.getByText('B1')).toBeTruthy()
      expect((screen.getByRole('button', { name: 'Remove last stop' }) as HTMLButtonElement).disabled).toBe(true)

      // Add a waypoint again and reset: the plain route to the destination is back
      begin.mockResolvedValueOnce({ column: 0, row: 1, label: 'A2' })
      fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
      await screen.findByText(/^Route: A1 → A2 → B2 → B1 \(3 of 4 squares\)$/)
      fireEvent.click(screen.getByRole('button', { name: 'Reset route' }))
      await screen.findByText(/^Route: A1 → B1 \(1 of 4 squares\)$/)
      expect((screen.getByRole('button', { name: 'Reset route' }) as HTMLButtonElement).disabled).toBe(true)
    })

    it('choosing the destination again restarts the route without waypoints', async () => {
      const { begin } = await openRoute([b1, a3])
      fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
      await screen.findByText(/\(4 of 4 squares\)/)
      fireEvent.click(screen.getByRole('button', { name: 'Choose destination square' }))
      await waitFor(() => expect(begin).toHaveBeenCalledTimes(4))
      await screen.findByText(/^Route: A1 → A2 → A3 \(2 of 4 squares\)$/)
    })

    it('disables Add waypoint, with the reason, when the movement leaves no square to route through', async () => {
      const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
      const begin = vi.fn().mockResolvedValueOnce(a1).mockResolvedValueOnce({ column: 0, row: 1, label: 'A2' })
      const short = { ...migrants, mapMove: { kind: 'one', allowance: 1 } } as PlayableCard
      render(
        <MapPickerContext.Provider value={{ begin, cancel: vi.fn(), showRoute: vi.fn() }}>
          <PlayCardControl card={short} gameId="g1" view={view} busy={false} run={run} />
        </MapPickerContext.Provider>,
      )
      fireEvent.click(playButton('Migrants'))
      fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
      await screen.findByText(/^Route: A1 → A2 \(1 of 1 squares\)$/)
      const add = screen.getByRole('button', { name: 'Add waypoint' }) as HTMLButtonElement
      expect(add.disabled).toBe(true)
      expect(add.title).toMatch(/No square left/)
      expect(send).not.toHaveBeenCalled()
    })

    it('Cancel drops the route, keeps the source and sends nothing', async () => {
      const { send, cancel, showRoute } = await openRoute()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel route' }))
      expect(screen.queryByText(/^Route:/)).toBeNull()
      expect(screen.queryByRole('button', { name: /on this route$/ })).toBeNull()
      expect(screen.getByText('A1')).toBeTruthy()
      expect(screen.getByText('No destination chosen')).toBeTruthy()
      expect(cancel).toHaveBeenCalled()
      expect(showRoute).toHaveBeenLastCalledWith(null)
      expect(send).not.toHaveBeenCalled()
    })

    it('clears the route from the map when the form is closed', async () => {
      const { showRoute } = await openRoute()
      fireEvent.click(playButton('Migrants'))
      expect(showRoute).toHaveBeenLastCalledWith(null)
    })

    it('puts the route in the de-duplication key: a different route is a new request, not a retry', async () => {
      const { send } = await openRoute([b1])
      send.mockRejectedValueOnce(new Error('network'))
      fireEvent.click(playRouteButton())
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      fireEvent.click(await screen.findByRole('button', { name: 'Add waypoint' }))
      await screen.findByText(/\(4 of 4 squares\)/)
      fireEvent.click(playRouteButton())
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
      expect(send.mock.calls[1]?.[2]).not.toBe(send.mock.calls[0]?.[2])
    })
  })

  it('asks which figure to move when the source holds several', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const second = { ...figure, id: 'army-second', x: figure.x + 8 }
    const twoFiguresView = {
      ...view,
      board: { ...board, pieces: [figure, second, ...testTiles] },
    } as unknown as PlayerView
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 0, row: 0, label: 'A1' })
      .mockResolvedValueOnce({ column: 0, row: 2, label: 'A3' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={migrants} gameId="g1" view={twoFiguresView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Migrants'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    fireEvent.change(screen.getByLabelText('Figure'), { target: { value: 'army-second' } })
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    fireEvent.click(await screen.findByRole('button', { name: /^Play Migrants on this route$/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ figureId: 'army-second' })
  })

  it('drops the route made for the figure before when another figure is chosen, so Play never sends the old one', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const second = { ...figure, id: 'army-second', x: figure.x + 8 }
    const twoFiguresView = { ...view, board: { ...board, pieces: [figure, second, ...testTiles] } } as unknown as PlayerView
    // The destination pick of the second figure is cancelled: nothing may be left that plays the first
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 0, row: 0, label: 'A1' })
      .mockResolvedValueOnce({ column: 0, row: 2, label: 'A3' })
      .mockResolvedValueOnce(null)
    render(
      <MapPickerContext.Provider value={{ begin, cancel: vi.fn(), showRoute: vi.fn() }}>
        <PlayCardControl card={migrants} gameId="g1" view={twoFiguresView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Migrants'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    fireEvent.click(await screen.findByRole('button', { name: 'Choose destination square' }))
    await screen.findByRole('button', { name: /^Play Migrants on this route$/ })
    fireEvent.change(screen.getByLabelText('Figure'), { target: { value: 'army-second' } })
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(screen.queryByRole('button', { name: /on this route$/ })).toBeNull())
    expect(send).not.toHaveBeenCalled()
  })

  it('closes a map pick that is still open when the route is played', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const begin = vi.fn().mockResolvedValueOnce({ column: 0, row: 0, label: 'A1' }).mockResolvedValueOnce({ column: 0, row: 2, label: 'A3' })
    const cancel = vi.fn()
    render(
      <MapPickerContext.Provider value={{ begin, cancel, showRoute: vi.fn() }}>
        <PlayCardControl card={migrants} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Migrants'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Play Migrants on this route$/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(cancel).toHaveBeenCalled()
  })

  it('moves every figure of the chosen opponent for a group card', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const blue = findBoardAsset('figures/bluearmy')
    if (blue === undefined) throw new Error('missing blue army')
    const blueFigure: BoardPiece = {
      id: 'blue-army',
      assetId: blue.id,
      path: blue.path,
      label: blue.label,
      category: 'figure',
      x: Math.round(2 * SQUARE_SIZE + (SQUARE_SIZE - blue.width) / 2),
      y: Math.round(mapTop(board) + 2 * SQUARE_SIZE + (SQUARE_SIZE - blue.height) / 2),
      width: blue.width,
      height: blue.height,
      rotation: 0,
      placedBy: 'bob',
    }
    const lost = card({
      itemId: 'c-lost',
      name: 'Lost',
      description:
        'City Management: Choose a square. Move all figures belonging to another player in that square up to three squares as a group (no diagonals or crossing water). Figures cannot be forced to start a battle.',
      timings: ['CM'],
      targets: { kind: 'none' },
      prompt: '',
      automatic: 'moves all figures of another player in a square up to 3 squares to an empty square',
      mapMove: { kind: 'group', allowance: 3 },
      status: 'ready',
      reason: 'Can be played in city management, which you are in.',
    })
    const groupView = {
      ...view,
      board: { ...board, pieces: [blueFigure, ...testTiles] },
      opponents: [
        {
          playerId: 'bob',
          username: 'Bob',
          color: 'Blue',
          civilization: null,
          revealedTechs: [],
          stats: { stacking: 2 },
          stackingLimit: 2,
        },
      ],
    } as unknown as PlayerView
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' })
      .mockResolvedValueOnce({ column: 2, row: 5, label: 'C6' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={lost} gameId="g1" view={groupView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Lost'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    fireEvent.click(await screen.findByRole('button', { name: /^Play Lost on this route$/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({
      itemId: 'c-lost',
      targets: [],
      from: { column: 2, row: 2 },
      to: { column: 2, row: 5 },
      route: [{ column: 2, row: 3 }, { column: 2, row: 4 }, { column: 2, row: 5 }],
    })
  })

  it('drops a group route when a live refresh puts another player’s figures on the source square', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const army = (id: string, placedBy: string): BoardPiece => {
      const asset = findBoardAsset(placedBy === 'bob' ? 'figures/bluearmy' : 'figures/greenarmy')
      if (asset === undefined) throw new Error('missing army')
      return {
        id, assetId: asset.id, path: asset.path, label: asset.label, category: 'figure', width: asset.width, height: asset.height, rotation: 0, placedBy,
        x: Math.round(2 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2), y: Math.round(mapTop(board) + 2 * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
      }
    }
    const lost = card({
      itemId: 'c-lost', name: 'Lost', description: 'City Management: Choose a square.', timings: ['CM'], targets: { kind: 'none' }, prompt: '',
      automatic: 'moves all figures of another player in a square up to 3 squares to an empty square', mapMove: { kind: 'group', allowance: 3 },
      status: 'ready', reason: 'Can be played in city management, which you are in.',
    })
    const opponent = (playerId: string, username: string, color: string) => ({ playerId, username, color, civilization: null, revealedTechs: [], stats: { stacking: 2 }, stackingLimit: 2 })
    const viewWith = (owner: string) => ({
      ...view,
      board: { ...board, pieces: [army('army-1', owner), ...testTiles] },
      opponents: [opponent('bob', 'Bob', 'Blue'), opponent('cy', 'Cy', 'Green')],
    }) as unknown as PlayerView
    const begin = vi.fn().mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' }).mockResolvedValueOnce({ column: 2, row: 5, label: 'C6' })
    const picker: MapPicker = { begin, cancel: vi.fn(), showRoute: vi.fn() }
    const tree = (v: PlayerView) => (
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={lost} gameId="g1" view={v} busy={false} run={run} />
      </MapPickerContext.Provider>
    )
    const { rerender } = render(tree(viewWith('bob')))
    fireEvent.click(playButton('Lost'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await screen.findByRole('button', { name: /^Play Lost on this route$/ })
    // Bob's group is replaced by Cy's on the same square
    rerender(tree(viewWith('cy')))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Play Lost on this route$/ })).toBeNull())
    expect(screen.getByText(/The figures on the source square have changed/)).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    ['Pasteur', false, true, 3],
    ['Russia', true, false, 3],
    ['Russia and Pasteur', true, true, 4],
  ] as const)('offers a path that needs the opponent bonus from %s', async (_label, russian, pasteur, crossingCount) => {
    const state = createGame({
      name: 'Stacking picker', numOfPlayers: 2, seed: 'stacking-picker',
      players: [{ playerId: 'me', username: 'Alice', color: 'Red' }, { ...BOB, color: 'Blue' }],
    })
    const civ = state.items.find((item) => item.kind === 'civ' && item.name === 'Russians')
    const scientist = state.items.find((item) => item.kind === 'greatperson' && item.name === 'Louis Pasteur')
    const masonry = state.techs.find((tech) => tech.name === 'Masonry')
    const blue = findBoardAsset('figures/bluearmy')
    if (civ?.kind !== 'civ' || scientist === undefined || masonry === undefined || blue === undefined) {
      throw new Error('missing stacking fixture')
    }
    const blueAt = (id: string, column: number): BoardPiece => ({
      id, assetId: blue.id, path: blue.path, label: blue.label, category: 'figure',
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - blue.width) / 2),
      y: Math.round(mapTop(state.board) + SQUARE_SIZE + (SQUARE_SIZE - blue.height) / 2),
      width: blue.width, height: blue.height, rotation: 0, placedBy: 'bob',
    })
    const groupView = toPlayerView({
      ...state,
      items: state.items.filter((item) => item.id !== scientist.id && item.id !== civ.id),
      board: {
        ...state.board,
        pieces: [
          ...testTiles,
          blueAt('source', 1),
          ...Array.from({ length: crossingCount }, (_, index) => blueAt(`crossing-${index}`, 2)),
        ],
      },
      players: state.players.map((candidate) => candidate.playerId === 'bob' ? {
        ...candidate,
        civilization: russian ? { ...civ, hidden: false, ownerId: 'bob' } : null,
        items: pasteur ? [{ ...scientist, hidden: false, ownerId: 'bob' }] : [],
        techsChosen: [{ ...masonry, hidden: false }],
      } : candidate),
    }, 'me')
    const disoriented = card({
      name: 'Disoriented', timings: ['CM'], targets: { kind: 'none' }, prompt: '',
      mapMove: { kind: 'group', allowance: 2 },
    })
    const begin = vi.fn()
      .mockResolvedValueOnce({ column: 1, row: 1, label: 'B2' })
      .mockResolvedValueOnce(null)
    render(
      <MapPickerContext.Provider value={{ begin, cancel: vi.fn() }}>
        <PlayCardControl card={disoriented} gameId="g1" view={groupView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Disoriented'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    expect(begin.mock.calls[1]?.[0].cells).toContainEqual(expect.objectContaining({ column: 3, row: 1 }))
  })
})

describe('a group card against the owner of the United Nations', () => {
  it('asks for the agreement once the square is chosen, before the destination, and sends it', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const blue = findBoardAsset('figures/bluearmy')
    if (blue === undefined) throw new Error('missing blue army')
    const blueFigure: BoardPiece = {
      id: 'blue-army', assetId: blue.id, path: blue.path, label: blue.label, category: 'figure',
      x: Math.round(2 * SQUARE_SIZE + (SQUARE_SIZE - blue.width) / 2),
      y: Math.round(mapTop(testBoard) + 2 * SQUARE_SIZE + (SQUARE_SIZE - blue.height) / 2),
      width: blue.width, height: blue.height, rotation: 0, placedBy: 'bob',
    }
    const lost = card({
      itemId: 'c-lost', name: 'Lost', timings: ['CM'], targets: { kind: 'none' }, prompt: '',
      automatic: 'moves all figures of another player in a square up to 3 squares to an empty square',
      mapMove: { kind: 'group', allowance: 3 }, unitedNations: ['bob'],
      status: 'ready', reason: 'Can be played in city management, which you are in.',
    })
    const groupView = {
      ...testView,
      board: { ...testBoard, pieces: [blueFigure, ...testTiles] },
      opponents: [{ playerId: 'bob', username: 'Bob', color: 'Blue', civilization: null, revealedTechs: [], stats: { stacking: 2 }, stackingLimit: 2 }],
    } as unknown as PlayerView
    const begin = vi.fn()
      .mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' })
      .mockResolvedValueOnce({ column: 2, row: 5, label: 'C6' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }
    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={lost} gameId="g1" view={groupView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Lost'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    // The square is picked, and the player is told to ask before any destination is offered or anything is sent
    await screen.findByText(/Bob owns the United Nations/)
    expect(begin).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: /Bob has agreed/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose destination square' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Play Lost on this route$/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ itemId: 'c-lost', from: { column: 2, row: 2 }, to: { column: 2, row: 5 }, consents: ['bob'] })
  })
})

describe('re-picking the source of a group card against a United Nations owner', () => {
  it('sends the move for a square that needs no agreement after one that did', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const piece = (id: string, assetId: string, owner: string, row: number): BoardPiece => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing ${assetId}`)
      return {
        id, assetId: asset.id, path: asset.path, label: asset.label, category: 'figure',
        x: Math.round(2 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
        y: Math.round(mapTop(testBoard) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
        width: asset.width, height: asset.height, rotation: 0, placedBy: owner,
      }
    }
    const lost = card({
      itemId: 'c-lost', name: 'Lost', timings: ['CM'], targets: { kind: 'none' }, prompt: '',
      automatic: 'moves all figures of another player in a square up to 3 squares to an empty square',
      mapMove: { kind: 'group', allowance: 3 }, unitedNations: ['bob'],
      status: 'ready', reason: 'Can be played in city management, which you are in.',
    })
    const groupView = {
      ...testView,
      board: { ...testBoard, pieces: [piece('blue-army', 'figures/bluearmy', 'bob', 2), piece('green-army', 'figures/greenarmy', 'carol', 3), ...testTiles] },
      opponents: [
        { playerId: 'bob', username: 'Bob', color: 'Blue', civilization: null, revealedTechs: [], stats: { stacking: 2 }, stackingLimit: 2 },
        { playerId: 'carol', username: 'Carol', color: 'Green', civilization: null, revealedTechs: [], stats: { stacking: 2 }, stackingLimit: 2 },
      ],
    } as unknown as PlayerView
    const begin = vi.fn()
      .mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' })
      .mockResolvedValueOnce({ column: 2, row: 3, label: 'C4' })
      .mockResolvedValueOnce({ column: 2, row: 6, label: 'C7' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }
    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={lost} gameId="g1" view={groupView} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Lost'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await screen.findByText(/Bob owns the United Nations/)
    // The player will not ask Bob and picks Carol's square instead: nothing needs agreeing, and the move is sent
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Play Lost on this route$/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ itemId: 'c-lost', from: { column: 2, row: 3 }, to: { column: 2, row: 6 } })
    expect(send.mock.calls[0]?.[4]).not.toHaveProperty('consents')
  })
})

describe('Hannibal', () => {
  const hannibal = card({
    itemId: 'gp-hannibal',
    name: 'Hannibal',
    kind: 'greatPerson',
    description:
      'City Management: You may discard this card to choose a square. Move any or all of your figures in that square to any other square on the map containing at least on of your figures. You may not exceed your stacking limit.',
    timings: ['CM'],
    targets: { kind: 'none' },
    prompt: '',
    automatic:
      'moves any or all of your figures from one square to another square with your figures without exceeding your stacking limit',
    mapMove: { kind: 'hannibal', allowance: 0 },
    discards: true,
    status: 'ready',
    reason: 'Can be played in city management, which you are in.',
  })

  it('ignores a Galileo-locked figure in the source', async () => {
    if (testArmy === undefined) throw new Error('missing army')
    const at = (id: string, column: number, row: number): BoardPiece => ({
      id,
      assetId: testArmy.id,
      path: testArmy.path,
      label: testArmy.label,
      category: 'figure',
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - testArmy.width) / 2),
      y: Math.round(mapTop(testBoard) + row * SQUARE_SIZE + (SQUARE_SIZE - testArmy.height) / 2),
      width: testArmy.width,
      height: testArmy.height,
      rotation: 0,
      placedBy: 'me',
    })
    const locked = { ...at('locked', 2, 2), movement: { turn: 1, used: 0, locked: true, reason: 'galileo' as const } }
    const movable = at('movable', 2, 2)
    const destination = at('destination', 2, 4)
    const view = {
      ...testView,
      board: { ...testBoard, pieces: [locked, movable, destination, ...testTiles] },
    } as unknown as PlayerView
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' })
      .mockResolvedValueOnce({ column: 2, row: 4, label: 'C5' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={hannibal} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Hannibal'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ figureIds: ['movable'] })
  })

  it('asks which figures to move when the destination has only some room', async () => {
    if (testArmy === undefined) throw new Error('missing army')
    const at = (id: string, column: number, row: number, xOffset = 0): BoardPiece => ({
      id,
      assetId: testArmy.id,
      path: testArmy.path,
      label: testArmy.label,
      category: 'figure',
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - testArmy.width) / 2) + xOffset,
      y: Math.round(mapTop(testBoard) + row * SQUARE_SIZE + (SQUARE_SIZE - testArmy.height) / 2),
      width: testArmy.width,
      height: testArmy.height,
      rotation: 0,
      placedBy: 'me',
    })
    const sourceA = at('source-a', 2, 2)
    const sourceB = at('source-b', 2, 2, 8)
    const destination = at('destination', 2, 4)
    const view = {
      ...testView,
      board: { ...testBoard, pieces: [sourceA, sourceB, destination, ...testTiles] },
    } as unknown as PlayerView
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' })
      .mockResolvedValueOnce({ column: 2, row: 4, label: 'C5' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={hannibal} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Hannibal'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
    expect(screen.getByText(/Figures to move \(up to 1\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Move selected figures' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/C3 to C5 with Hannibal/))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({
      itemId: 'gp-hannibal',
      from: { column: 2, row: 2 },
      to: { column: 2, row: 4 },
      figureIds: ['source-a'],
    })
    expect(send.mock.calls[0]?.[4]).not.toHaveProperty('route')
  })

  it('lets the player choose fewer figures even when all source figures fit', async () => {
    if (testArmy === undefined) throw new Error('missing army')
    const at = (id: string, column: number, row: number, xOffset = 0): BoardPiece => ({
      id,
      assetId: testArmy.id,
      path: testArmy.path,
      label: testArmy.label,
      category: 'figure',
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - testArmy.width) / 2) + xOffset,
      y: Math.round(mapTop(testBoard) + row * SQUARE_SIZE + (SQUARE_SIZE - testArmy.height) / 2),
      width: testArmy.width,
      height: testArmy.height,
      rotation: 0,
      placedBy: 'me',
    })
    const sourceA = at('source-a', 2, 2)
    const sourceB = at('source-b', 2, 2, 8)
    const destination = at('destination', 2, 4)
    const view = {
      ...testView,
      board: { ...testBoard, pieces: [sourceA, sourceB, destination, ...testTiles] },
      you: { ...testView.you, stackingLimit: 3 },
    } as unknown as PlayerView
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const begin = vi
      .fn()
      .mockResolvedValueOnce({ column: 2, row: 2, label: 'C3' })
      .mockResolvedValueOnce({ column: 2, row: 4, label: 'C5' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }

    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={hannibal} gameId="g1" view={view} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Hannibal'))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))

    expect(screen.getByText(/Figures to move \(up to 2\)/)).toBeTruthy()
    expect(confirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Red army 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move selected figures' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ figureIds: ['source-a'] })
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Move 1 figure from C3 to C5 with Hannibal/))
  })
})

describe('the list of cards in a phase tab', () => {
  const sot = card()
  const anyTime = card({
    itemId: 'c2',
    name: 'Bread and Circuses',
    description: 'Any Time: Cancel a culture event targeting you.',
    timings: ['ANY'],
    reason: 'Can be played at any time.',
  })
  const cm = card({
    itemId: 'c3',
    name: 'We Love the Despot Day!',
    description: 'City Management: Choose one of your cities. It produces 4 extra hammers this turn.',
    timings: ['CM'],
    targets: { kind: 'none' },
    reason: 'Played in city management. You are in start of turn.',
  })
  const list = (phase: 'SOT' | 'TRADE' | 'CM', view = viewWith([cm, sot, anyTime])) =>
    render(<PlayableCardList gameId="g1" view={view} phase={phase} busy={false} readOnly={false} run={run} />)

  it('shows the cards played in the phase and the any-time cards, ready ones first', () => {
    list('SOT')
    const names = within(screen.getByRole('list')).getAllByRole('listitem').map(
      (item) => item.querySelector('.playable-card-name')?.textContent,
    )
    expect(names).toEqual(['Counterfeiters', 'Bread and Circuses'])
    expect(screen.queryByText('We Love the Despot Day!')).toBeNull()
  })

  it('shows the hand card beside a playable card, and only when the card is in the hand', () => {
    const item = { kind: 'cultureI', id: 'c2', name: 'Bread and Circuses', sheetName: 'CULTURE_I', itemNumber: 1, description: null, used: false, hidden: false, ownerId: 'me' }
    const base = viewWith([sot, anyTime])
    list('SOT', { ...base, you: { ...base.you, items: [item] } } as unknown as PlayerView)
    const rows = within(screen.getByRole('list')).getAllByRole('listitem')
    const byName = (name: string) => rows.find((row) => row.querySelector('.playable-card-name')?.textContent === name)
    expect(byName('Bread and Circuses')?.classList.contains('has-card')).toBe(true)
    expect(byName('Bread and Circuses')?.querySelector('.action-card-thumb img')?.getAttribute('alt')).toBe('')
    expect(byName('Bread and Circuses')?.textContent).toContain('Level 1')
    expect(byName('Counterfeiters')?.textContent).not.toContain('Level')
    expect(byName('Counterfeiters')?.classList.contains('has-card')).toBe(false)
    expect(byName('Counterfeiters')?.querySelector('.action-card-thumb')).toBeNull()
  })

  it('lists a card that is ready in any player\'s movement in the other tabs too', () => {
    const defection = card({ itemId: 'c4', name: 'Mass Defection', timings: ['MOVEMENT'], anyPlayersMovement: true })
    list('CM', viewWith([defection]))
    expect(screen.getByText('Mass Defection')).toBeTruthy()
  })

  it('shows where a card is played but not its long text', () => {
    list('SOT')
    expect(screen.queryByText(/^Start of Turn: Choose another player/)).toBeNull()
    expect(screen.getByText('Start of turn')).toBeTruthy()
    expect(screen.getByText('Any time')).toBeTruthy()
  })

  it('lists an any-time card in every tab, and a card of that phase only in its own', () => {
    list('TRADE')
    expect(screen.getByText('Bread and Circuses')).toBeTruthy()
    expect(screen.queryByText('Counterfeiters')).toBeNull()
    cleanup()
    list('CM')
    expect(screen.getByText('We Love the Despot Day!')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Play We Love the Despot Day!' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('lists a ready battle card in every tab, as the engine only makes it ready while a battle is on', () => {
    const leonidas = card({
      itemId: 'c5',
      name: 'Leonidas',
      description: 'Battle: Each time you start a battle with fewer units ...',
      timings: ['BATTLE'],
      targets: { kind: 'none' },
      reason: 'Can be played in the battle you are fighting.',
    })
    list('TRADE', viewWith([leonidas]))
    expect(screen.getByText('Leonidas')).toBeTruthy()
    cleanup()
    list('CM', viewWith([leonidas]))
    expect(screen.getByText('Leonidas')).toBeTruthy()
    cleanup()
    list('CM', viewWith([{ ...leonidas, status: 'wrong-phase', reason: 'Played during a battle.' }]))
    expect(screen.queryByText('Leonidas')).toBeNull()
  })

  it('leaves out a card that cannot be played now', () => {
    const blocked = card({
      itemId: 'c4',
      name: 'Blocked card',
      timings: ['SOT'],
      status: 'unavailable',
      reason: 'Already used.',
    })
    const { container } = list('SOT', viewWith([sot, blocked]))
    expect(container.textContent).not.toContain('Blocked card')
    expect(container.textContent).toContain('Counterfeiters')
  })

  it('renders nothing when no card of the hand can be played in the phase', () => {
    const { container } = list('TRADE', viewWith([sot]))
    expect(container.textContent).toBe('')
  })

  it('tolerates a view without playableCards, and renders nothing for a spectator', () => {
    const old = { rev: 1, you: { playerId: 'me', username: 'Alice' }, opponents: [] } as unknown as PlayerView
    const { container } = list('SOT', old)
    expect(container.textContent).toBe('')
    cleanup()
    const spectator = list('SOT', { rev: 1, you: null, opponents: [] } as unknown as PlayerView)
    expect(spectator.container.textContent).toBe('')
  })

  it('links a card name to the same card in the hand', () => {
    const scrolled: Element[] = []
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    localStorage.setItem('civ.panel.hand', 'false')
    render(
      <>
        <PlayableCardList gameId="g1" view={viewWith([sot])} phase="SOT" busy={false} readOnly={false} run={run} />
        <CollapsiblePanel id="hand" title="Your hand (1)" defaultOpen>
          <p>cards</p>
          <ul>
            <li id="hand-item-c1" tabIndex={-1}>
              Counterfeiters
            </li>
          </ul>
        </CollapsiblePanel>
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Show Counterfeiters in your hand' }))
    // The collapsed hand opens; the card gets the focus and the scroll after the render.
    return waitFor(() => {
      expect(localStorage.getItem('civ.panel.hand')).toBe('true')
      expect(scrolled.map((element) => element.id)).toContain('hand-item-c1')
      expect(document.activeElement?.id).toBe('hand-item-c1')
    }).finally(() => {
      Element.prototype.scrollIntoView = original
      localStorage.removeItem('civ.panel.hand')
    })
  })
})

describe('timingLabel', () => {
  it('reads the timings of a card', () => {
    expect(timingLabel(['SOT'])).toBe('Start of turn')
    expect(timingLabel(['SOT', 'CM'])).toBe('Start of turn or city management')
    expect(timingLabel(['ANY'])).toBe('Any time')
  })
})

describe('the coin discard cards', () => {
  const pottery = { key: 'pottery', label: 'Pottery (I)', coins: 2 }
  const sheet = { key: 'sheet', label: 'Sheet', coins: 3 }
  const counterfeiters = (coinTargets: NonNullable<PlayableCard['coinTargets']>) => card({ coinTargets })

  it('asks the player of the card for the counter when the target holds tokens on several, and sends the pick', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const played = counterfeiters([{ ...BOB, counters: [pottery, sheet] }])
    renderControl(viewWith([played]), played)
    fireEvent.click(playButton())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    // No counter is chosen yet, so the card cannot be confirmed
    expect(confirmButton().disabled).toBe(true)
    expect(screen.getByRole('radio', { name: 'Pottery (I) (2)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Sheet (3)' }))
    // The form keeps to the choice: no explanatory tail about skipped players or printed coins
    expect(screen.queryByText(/never taken|is skipped/)).toBeNull()
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob'], coinPicks: [{ targetId: 'bob', source: 'sheet' }] })
  })

  it('needs no choice for a target with one counter, and does not ask for a target with no coin token', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const depression = card({
      name: 'Depression',
      targets: { kind: 'players', min: 1, max: 2 },
      coinTargets: [{ ...BOB, counters: [pottery] }],
    })
    renderControl(viewWith([depression]), depression)
    fireEvent.click(playButton('Depression'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    expect(screen.getByText('Bob discards a coin from Pottery (I) (2)')).toBeTruthy()
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob', 'carol'], coinPicks: [{ targetId: 'bob', source: 'pottery' }] })
  })

  it('cannot confirm when none of the chosen players holds a coin token', () => {
    const depression = card({ name: 'Depression', targets: { kind: 'players', min: 1, max: 2 }, coinTargets: [{ ...BOB, counters: [pottery] }] })
    renderControl(viewWith([depression]), depression)
    fireEvent.click(playButton('Depression'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Carol' }))
    expect(confirmButton().disabled).toBe(true)
  })

  it('names every other player for Bank Scandal and asks a counter for each who holds several', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const scandal = card({
      name: 'Bank Scandal',
      targets: { kind: 'allOthers' },
      coinTargets: [
        { ...BOB, counters: [pottery, sheet] },
        { ...CAROL, counters: [sheet] },
      ],
    })
    renderControl(viewWith([scandal]), scandal)
    fireEvent.click(playButton('Bank Scandal'))
    expect(confirmButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'Pottery (I) (2)' }))
    fireEvent.click(confirmButton())
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({
      itemId: 'c1',
      targets: [],
      coinPicks: [
        { targetId: 'bob', source: 'pottery' },
        { targetId: 'carol', source: 'sheet' },
      ],
    })
  })
})

describe('the disaster cards', () => {
  const squares = [
    { column: 1, row: 1, label: 'B2' },
    { column: 2, row: 1, label: 'C2' },
  ]
  const drought = card({ name: 'Drought', targets: { kind: 'none' }, prompt: '', squares })

  it('opens the map picker when Play is pressed, then asks in a popup and sends the square on Confirm', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const begin = vi.fn().mockResolvedValue({ column: 2, row: 1, label: 'C2' })
    const mapPicker: MapPicker = { begin, cancel: vi.fn() }
    render(
      <MapPickerContext.Provider value={mapPicker}>
        <PlayCardControl card={drought} gameId="g1" view={viewWith([drought])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Drought'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(begin.mock.calls[0]?.[0]).toMatchObject({ title: 'the Drought token square', cells: squares })
    const dialog = await screen.findByRole('dialog', { name: 'Place the Drought token on C2?' })
    // Nothing is sent by the pick itself
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], disasterSquare: { column: 2, row: 1 } })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('clears the pick when the popup is cancelled, and sends nothing', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const begin = vi.fn().mockResolvedValue({ column: 1, row: 1, label: 'B2' })
    render(
      <MapPickerContext.Provider value={{ begin, cancel: vi.fn() }}>
        <PlayCardControl card={drought} gameId="g1" view={viewWith([drought])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Drought'))
    const dialog = await screen.findByRole('dialog', { name: 'Place the Drought token on B2?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('No square chosen')).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })

  it('cannot be confirmed without a square, and a cancelled pick sends nothing', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const begin = vi.fn().mockResolvedValue(null)
    render(
      <MapPickerContext.Provider value={{ begin, cancel: vi.fn() }}>
        <PlayCardControl card={drought} gameId="g1" view={viewWith([drought])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Drought'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(screen.getByText('No square chosen')).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })
})

describe('Barbarian Encampment', () => {
  const squares = [
    { column: 1, row: 1, label: 'B2' },
    { column: 2, row: 1, label: 'C2' },
  ]
  const encampment = card({ name: 'Barbarian Encampment', targets: { kind: 'none' }, prompt: '', squares })

  it('picks the square on the map, says it puts a village token there, and sends it on Confirm', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const begin = vi.fn().mockResolvedValue({ column: 2, row: 1, label: 'C2' })
    render(
      <MapPickerContext.Provider value={{ begin, cancel: vi.fn() }}>
        <PlayCardControl card={encampment} gameId="g1" view={viewWith([encampment])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )
    fireEvent.click(playButton('Barbarian Encampment'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(begin.mock.calls[0]?.[0]).toMatchObject({ title: 'the Barbarian Encampment token square', cells: squares })
    const dialog = await screen.findByRole('dialog', { name: 'Place the Barbarian Encampment token on C2?' })
    expect(within(dialog).getByText(/puts a village token on C2/)).toBeTruthy()
    expect(within(dialog).queryByText(/disaster/)).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], disasterSquare: { column: 2, row: 1 } })
  })
})

describe('Defection, Mass Defection and Wholesale Defection', () => {
  const figure = (id: string, label: string, ownerId = 'bob', kind: 'figure' | 'greatperson' = 'figure') => ({ id, label, kind, ownerId, ownerName: ownerId === 'bob' ? 'Bob' : 'Carol' })
  const lone = { column: 1, row: 6, label: 'B7', distance: 2, figures: [figure('army-1', 'Red army')] }
  const stack = { column: 3, row: 2, label: 'D3', distance: 3, figures: [figure('army-2', 'Red army'), figure('scout-2', 'Red scout'), figure('army-3', 'Red army')] }
  const defectionCard = (squares: readonly (typeof lone)[], extra: Partial<PlayableCard> = {}, name = 'Defection', kills = 1, greatPerson = false) =>
    card({ name, timings: ['MOVEMENT'], targets: { kind: 'players', min: 0, max: 1 }, prompt: 'Whose figure is killed?', defection: { range: 4, kills, greatPerson, squares }, ...extra })
  const mapWith = (picked: { column: number; row: number; label: string } | null) => {
    const begin = vi.fn().mockResolvedValue(picked)
    return { begin, picker: { begin, cancel: vi.fn() } as MapPicker }
  }
  const renderCard = (played: PlayableCard, picker: MapPicker) =>
    render(
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )

  it('sends Play to the map, highlighting the squares with figures in reach, and asks in a popup', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { begin, picker } = mapWith({ column: 1, row: 6, label: 'B7' })
    renderCard(defectionCard([lone, stack]), picker)
    // Play is the only way: no by-hand button beside it
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
    fireEvent.click(playButton('Defection'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(begin.mock.calls[0]?.[0].cells).toEqual([
      { column: 1, row: 6, label: 'B7' },
      { column: 3, row: 2, label: 'D3' },
    ])
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    expect(within(dialog).getByText(/Bob's Red army will be taken off the board/)).toBeTruthy()
    // A lone figure needs no choice
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob'], defection: { column: 1, row: 6, pieceIds: ['army-1'] } })
  })

  it('says what a strike on a square a figure walked through undoes, and ticks a standing figure first', async () => {
    const passed = { ...figure('army-4', 'Red army'), passed: true as const, undoes: true as const }
    const { begin, picker } = mapWith({ column: 1, row: 6, label: 'B7' })
    renderCard(defectionCard([{ ...lone, figures: [passed] }]), picker)
    fireEvent.click(playButton('Defection'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(begin.mock.calls[0]?.[0].describeCell({ column: 1, row: 6, label: 'B7' })).toBe("Defection on B7: Bob's Red army (walked through)")
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    expect(within(dialog).getByText(/off the board on B7, and everything done since that walk is undone, by every player/)).toBeTruthy()
    cleanup()

    // Still on the square, but its arrival did something: whether that is taken back depends on when the card was drawn
    const arrived = { ...figure('army-5', 'Red army'), undoes: true as const }
    renderCard(defectionCard([{ ...lone, figures: [arrived] }]), mapWith({ column: 1, row: 6, label: 'B7' }).picker)
    fireEvent.click(playButton('Defection'))
    const standing = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    expect(within(standing).getByText(/taken off the board\. If you held the card when it walked there, everything done since that walk is undone too/)).toBeTruthy()
    cleanup()

    renderCard(defectionCard([{ ...lone, figures: [passed, figure('scout-9', 'Red scout')] }]), mapWith({ column: 1, row: 6, label: 'B7' }).picker)
    fireEvent.click(playButton('Defection'))
    const both = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    expect((within(both).getByRole('checkbox', { name: /Red scout/ }) as HTMLInputElement).checked).toBe(true)
    expect(within(both).queryByText(/everything done since/)).toBeNull()
  })

  it('follows the square as the engine lists it now: a figure that has left disables Confirm, one that arrives is listed', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 1, row: 6, label: 'B7' })
    const first = defectionCard([lone])
    const view = (played: PlayableCard) => (
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>
    )
    const { rerender } = render(view(first))
    fireEvent.click(playButton('Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    // Another figure steps onto the square: the list grows
    rerender(view(defectionCard([{ ...lone, figures: [...lone.figures, figure('scout-9', 'Red scout')] }])))
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(2)
    // The army leaves and nothing else stands there: nothing to confirm
    rerender(view(defectionCard([])))
    expect((within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByText(/stands on B7 any more/)).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing when the popup is cancelled, or the map pick is', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 1, row: 6, label: 'B7' })
    renderCard(defectionCard([lone]), picker)
    fireEvent.click(playButton('Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    cleanup()
    const none = mapWith(null)
    renderCard(defectionCard([lone]), none.picker)
    fireEvent.click(playButton('Defection'))
    await waitFor(() => expect(none.begin).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('lets the player choose one figure of a stack for Defection', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 2, label: 'D3' })
    renderCard(defectionCard([stack]), picker)
    fireEvent.click(playButton('Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on D3?' })
    const boxes = within(dialog).getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes).toHaveLength(3)
    // The first is ticked to begin with; ticking another moves the tick, as one figure dies
    expect(boxes.map((box) => box.checked)).toEqual([true, false, false])
    fireEvent.click(boxes[1] as HTMLInputElement)
    expect((within(dialog).getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)).toEqual([false, true, false])
    expect(within(dialog).getByText(/Bob's Red scout will be taken off the board/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ defection: { column: 3, row: 2, pieceIds: ['scout-2'] } })
  })

  it('cannot confirm with nothing ticked', async () => {
    const { picker } = mapWith({ column: 3, row: 2, label: 'D3' })
    renderCard(defectionCard([stack]), picker)
    fireEvent.click(playButton('Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on D3?' })
    fireEvent.click(within(dialog).getAllByRole('checkbox')[0] as HTMLInputElement)
    expect((within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lets Mass Defection tick two figures, and never more', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 2, label: 'D3' })
    renderCard(defectionCard([stack], {}, 'Mass Defection', 2, true), picker)
    fireEvent.click(playButton('Mass Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Mass Defection on D3?' })
    const ticked = () => (within(dialog).getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)
    expect(ticked()).toEqual([true, true, false])
    fireEvent.click(within(dialog).getAllByRole('checkbox')[2] as HTMLInputElement)
    expect(ticked()).toEqual([false, true, true])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ defection: { pieceIds: ['scout-2', 'army-3'] } })
  })

  it('keeps a Great Person alone, and figures of one player together', async () => {
    const mixed = {
      column: 4, row: 4, label: 'E5', distance: 5,
      figures: [figure('army-b', 'Red army'), figure('army-c', 'Blue army', 'carol'), figure('gp-1', 'Builder', 'bob', 'greatperson')],
    }
    const { picker } = mapWith({ column: 4, row: 4, label: 'E5' })
    renderCard(defectionCard([mixed], {}, 'Wholesale Defection', 2, true), picker)
    fireEvent.click(playButton('Wholesale Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Wholesale Defection on E5?' })
    const ticked = () => (within(dialog).getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)
    const box = (index: number) => within(dialog).getAllByRole('checkbox')[index] as HTMLInputElement
    expect(ticked()).toEqual([true, false, false])
    // Carol's figure replaces Bob's: one card names one player
    fireEvent.click(box(1))
    expect(ticked()).toEqual([false, true, false])
    // The Great Person stands alone
    fireEvent.click(box(2))
    expect(ticked()).toEqual([false, false, true])
    fireEvent.click(box(0))
    expect(ticked()).toEqual([true, false, false])
  })

  it('names the owner of the United Nations only once the player says they agreed', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 1, row: 6, label: 'B7' })
    renderCard(defectionCard([lone], { unitedNations: ['bob'] }), picker)
    fireEvent.click(playButton('Defection'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Defection on B7?' })
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Bob owns the United Nations/ }))
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ targets: ['bob'], consents: ['bob'] })
  })

  it('offers no Play by hand, with a figure in reach or without', () => {
    const { picker } = mapWith(null)
    renderCard(defectionCard([lone]), picker)
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
    cleanup()
    renderCard(defectionCard([]), picker)
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
  })

  it('has no map pick on any other card', () => {
    const other = card()
    const { begin, picker } = mapWith(null)
    renderCard(other, picker)
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
    expect(begin).not.toHaveBeenCalled()
  })
})

describe('Sabotage, Catastrophe and Disaster', () => {
  const building = (id: string, label: string, ownerId = 'bob') => ({ id, label, ownerId, ownerName: ownerId === 'bob' ? 'Bob' : 'Carol' })
  const library = { column: 3, row: 1, label: 'D2', distance: 3, buildings: [building('lib-1', 'Library')] }
  const pair = { column: 3, row: 2, label: 'D3', distance: 4, buildings: [building('mkt-1', 'Market'), building('gra-1', 'Granary')] }
  const carols = { column: 8, row: 6, label: 'I7', distance: 9, buildings: [building('tmp-1', 'Temple', 'carol')] }
  const sabotageCard = (squares: readonly (typeof library)[], extra: Partial<PlayableCard> = {}, name = 'Sabotage', destroys = 1) =>
    card({ name, timings: ['SOT'], targets: { kind: 'players', min: 0, max: destroys }, prompt: 'Whose building is destroyed? (optional)', sabotage: { range: 4, destroys, squares }, ...extra })
  const mapWith = (...picks: ({ column: number; row: number; label: string } | null)[]) => {
    const begin = vi.fn()
    for (const picked of picks) begin.mockResolvedValueOnce(picked)
    return { begin, picker: { begin, cancel: vi.fn() } as MapPicker }
  }
  const renderCard = (played: PlayableCard, picker: MapPicker) =>
    render(
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )

  it('keeps Play disabled, opens no form and offers no Play by hand for a card with no building in reach', () => {
    const { begin, picker } = mapWith()
    const reason = 'No building of another player is within 4 squares (no diagonals) of your figures or cities, so Sabotage has nothing to destroy.'
    renderCard(sabotageCard([], { status: 'unavailable', reason }), picker)
    const play = playButton('Sabotage') as HTMLButtonElement
    expect(play.disabled).toBe(true)
    fireEvent.click(play)
    expect(begin).not.toHaveBeenCalled()
    expect(screen.queryByText(/Whose building is destroyed/)).toBeNull()
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
  })

  it('keeps Play disabled and opens no form when there is no map to click on', () => {
    render(<PlayCardControl card={sabotageCard([library, pair])} gameId="g1" view={viewWith([sabotageCard([library, pair])])} busy={false} run={run} />)
    const play = playButton('Sabotage') as HTMLButtonElement
    expect(play.disabled).toBe(true)
    fireEvent.click(play)
    expect(screen.queryByText(/Whose building is destroyed/)).toBeNull()
  })

  it('sends Play to the map, highlighting the squares with buildings in reach, and asks in a popup', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { begin, picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(sabotageCard([library, pair]), picker)
    // Play is the only way: no by-hand button beside it
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
    fireEvent.click(playButton('Sabotage'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(begin.mock.calls[0]?.[0].cells).toEqual([
      { column: 3, row: 1, label: 'D2' },
      { column: 3, row: 2, label: 'D3' },
    ])
    const dialog = await screen.findByRole('dialog', { name: 'Play Sabotage on D2?' })
    expect(within(dialog).getByText(/Bob's Library on D2 will be destroyed and returned to the market/)).toBeTruthy()
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob'], sabotage: { pieceIds: ['lib-1'] } })
  })

  it('lets the player choose one of the buildings of a square, and no more than the card destroys', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 2, label: 'D3' })
    renderCard(sabotageCard([pair]), picker)
    fireEvent.click(playButton('Sabotage'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Sabotage on D3?' })
    const boxes = within(dialog).getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.map((box) => box.checked)).toEqual([true, false])
    fireEvent.click(boxes[1] as HTMLInputElement)
    expect((within(dialog).getAllByRole('checkbox') as HTMLInputElement[]).map((box) => box.checked)).toEqual([false, true])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob'], sabotage: { pieceIds: ['gra-1'] } })
  })

  it('lets Disaster add a second building on another square and names both owners', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { begin, picker } = mapWith({ column: 3, row: 1, label: 'D2' }, { column: 8, row: 6, label: 'I7' })
    renderCard(sabotageCard([library, carols], {}, 'Disaster', 2), picker)
    fireEvent.click(playButton('Disaster'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Disaster on D2?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add a second building' }))
    const both = await screen.findByRole('dialog', { name: 'Play Disaster on D2 and I7?' })
    // The second pick leaves only the squares not chosen yet
    expect(begin.mock.calls[1]?.[0].cells).toEqual([{ column: 8, row: 6, label: 'I7' }])
    expect(within(both).getByText(/Bob's Library on D2 and Carol's Temple on I7 will be destroyed/)).toBeTruthy()
    // Nothing is left to add
    expect(within(both).queryByRole('button', { name: 'Add a second building' })).toBeNull()
    fireEvent.click(within(both).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: ['bob', 'carol'], sabotage: { pieceIds: ['lib-1', 'tmp-1'] } })
  })

  it('keeps the first building when the second pick is dismissed', async () => {
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' }, null)
    renderCard(sabotageCard([library, carols], {}, 'Disaster', 2), picker)
    fireEvent.click(playButton('Disaster'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Disaster on D2?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add a second building' }))
    expect(await screen.findByRole('dialog', { name: 'Play Disaster on D2?' })).toBeTruthy()
  })

  it('needs the consent of the owner of the United Nations', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(sabotageCard([library], { unitedNations: ['bob'] }), picker)
    fireEvent.click(playButton('Sabotage'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Sabotage on D2?' })
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Bob owns the United Nations/ }))
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toMatchObject({ targets: ['bob'], consents: ['bob'] })
  })

  it('follows the squares as the engine lists them now: a destroyed building disables Confirm', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    const view = (played: PlayableCard) => (
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>
    )
    const { rerender } = render(view(sabotageCard([library])))
    fireEvent.click(playButton('Sabotage'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Sabotage on D2?' })
    rerender(view(sabotageCard([])))
    expect((within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByText(/has gone from the square you chose/)).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it('offers no Play by hand, with a building in reach or without', () => {
    const { picker } = mapWith()
    renderCard(sabotageCard([library]), picker)
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
    cleanup()
    renderCard(sabotageCard([]), picker)
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
  })
})

describe('Migrants, Colonists and Immigrants in City Management (the policy switch)', () => {
  const held = [
    { name: 'Rationalism', hidden: true, replacements: ['Patronage', 'Pacifism', 'Military Tradition'] },
    { name: 'Natural Religion', hidden: false, replacements: ['Organized Religion', 'Pacifism', 'Military Tradition'] },
    { name: 'Expansionism', hidden: true, replacements: ['Urban Development'] },
  ]
  const switchCard = (max: number, extra: Partial<PlayableCard> = {}) =>
    card({
      name: max === 1 ? 'Migrants' : max === 2 ? 'Colonists' : 'Immigrants',
      timings: ['CM', 'MOVEMENT'],
      targets: { kind: 'none' },
      prompt: '',
      automatic: `switches up to ${max} of your social policies`,
      policySwitch: { max, held },
      ...extra,
    })
  const open = (played: PlayableCard) => {
    renderControl(viewWith([played]), played)
    fireEvent.click(playButton(played.name))
    return screen.getByRole('dialog', { name: /switch social policies/ })
  }
  const okButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Switch' }) as HTMLButtonElement

  it('opens a dialog with a row per held policy, nothing ticked, and OK disabled', () => {
    const dialog = open(switchCard(2))
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(3)
    expect(within(dialog).getAllByRole('checkbox').every((box) => !(box as HTMLInputElement).checked)).toBe(true)
    expect(within(dialog).getByText('Switch up to 2 of your social policies.')).toBeTruthy()
    expect(okButton(dialog).disabled).toBe(true)
    // A replacement cannot be chosen for a policy that is not ticked
    expect((within(dialog).getByRole('combobox', { name: /Rationalism becomes/ }) as HTMLSelectElement).disabled).toBe(true)
  })

  it('enables OK for one ticked policy and sends it with the default replacement', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const dialog = open(switchCard(2))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Rationalism/ }))
    expect(okButton(dialog).disabled).toBe(false)
    fireEvent.click(okButton(dialog))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], policySwitches: [{ from: 'Rationalism', to: 'Patronage' }] })
  })

  it('sends the replacement chosen for each ticked policy', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const dialog = open(switchCard(2))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Rationalism/ }))
    fireEvent.change(within(dialog).getByRole('combobox', { name: /Rationalism becomes/ }), { target: { value: 'Military Tradition' } })
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Natural Religion/ }))
    fireEvent.click(okButton(dialog))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({
      itemId: 'c1',
      targets: [],
      policySwitches: [
        { from: 'Rationalism', to: 'Military Tradition' },
        { from: 'Natural Religion', to: 'Organized Religion' },
      ],
    })
  })

  it('stops at the most the card switches: the other rows cannot be ticked, and a tick can be taken back', () => {
    const dialog = open(switchCard(1))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Rationalism/ }))
    expect((within(dialog).getByRole('checkbox', { name: /Switch Natural Religion/ }) as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Rationalism/ }))
    expect(okButton(dialog).disabled).toBe(true)
    expect((within(dialog).getByRole('checkbox', { name: /Switch Natural Religion/ }) as HTMLInputElement).disabled).toBe(false)
  })

  it('refuses the same replacement for two policies', () => {
    const dialog = open(switchCard(2))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Rationalism/ }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Switch Natural Religion/ }))
    fireEvent.change(within(dialog).getByRole('combobox', { name: /Natural Religion becomes/ }), { target: { value: 'Pacifism' } })
    fireEvent.change(within(dialog).getByRole('combobox', { name: /Rationalism becomes/ }), { target: { value: 'Pacifism' } })
    expect(okButton(dialog).disabled).toBe(true)
    expect(within(dialog).getByRole('alert').textContent).toContain('different policy')
  })

  it('sends nothing on Cancel and closes on Escape', () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const dialog = open(switchCard(1))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(playButton('Migrants'))
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('moves focus into the dialog and wraps Tab and Shift+Tab inside it', () => {
    const dialog = open(switchCard(1))
    const first = within(dialog).getByRole('checkbox', { name: /Switch Rationalism/ })
    expect(document.activeElement).toBe(first)
    fireEvent.click(first)
    okButton(dialog).focus()
    // OK is the last control: Tab goes round to the first one, and Shift+Tab from there goes back to OK
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(okButton(dialog))
  })

  it('opens no policy dialog for a play that is not the switch (the engine sends policySwitch only in City Management)', () => {
    const moving = switchCard(1, { policySwitch: null })
    renderControl(viewWith([moving]), moving)
    fireEvent.click(playButton('Migrants'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('form', { name: 'Play Migrants' })).toBeTruthy()
  })
})

describe('Roaming Horde', () => {
  const army: HordeTarget = { kind: 'army', ownerId: 'bob', ownerName: 'Bob', label: "Bob's army" }
  const city: HordeTarget = { kind: 'city', ownerId: 'bob', ownerName: 'Bob', label: "Bob's city" }
  const lone: HordeSquare = { column: 3, row: 1, label: 'D2', distance: 3, targets: [army] }
  const shared: HordeSquare = { column: 5, row: 4, label: 'F5', distance: 2, targets: [army, { ...city, ownerId: 'carol', ownerName: 'Carol', label: "Carol's city" }] }
  const hordeCard = (squares: readonly HordeSquare[], extra: Partial<PlayableCard> = {}) =>
    card({
      name: 'Roaming Horde',
      timings: ['MOVEMENT'],
      targets: { kind: 'none' },
      prompt: '',
      automatic: 'attacks the army or city you choose on the map with rank II barbarians',
      horde: { range: 4, squares },
      ...extra,
    })
  const mapWith = (picked: { column: number; row: number; label: string } | null) => {
    const begin = vi.fn().mockResolvedValue(picked)
    return { begin, picker: { begin, cancel: vi.fn() } as MapPicker }
  }
  const renderCard = (played: PlayableCard, picker: MapPicker | null) =>
    render(
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>,
    )

  it('sends Play to the map, highlighting the targets, explains the battle in a popup and sends the choice on Confirm', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { begin, picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(hordeCard([lone, shared]), picker)
    // The map is the only way: there is no by-hand play beside it
    expect(screen.queryByRole('button', { name: /by hand/ })).toBeNull()
    fireEvent.click(playButton('Roaming Horde'))
    await waitFor(() => expect(begin).toHaveBeenCalledTimes(1))
    expect(begin.mock.calls[0]?.[0].cells).toEqual([
      { column: 3, row: 1, label: 'D2' },
      { column: 5, row: 4, label: 'F5' },
    ])
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    expect(within(dialog).getByText(/Rank II barbarians attack Bob's army on D2: you control them, the opponent places first\. Killing the army or razing the city is done by hand after the battle/)).toBeTruthy()
    // One target needs no choice
    expect(within(dialog).queryByRole('radio')).toBeNull()
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // The target is named by the square: the player list is empty
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], horde: { column: 3, row: 1, ownerId: 'bob', kind: 'army' } })
  })

  it('lets the player choose which of two owners on one square is attacked', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 5, row: 4, label: 'F5' })
    renderCard(hordeCard([shared]), picker)
    fireEvent.click(playButton('Roaming Horde'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on F5?' })
    const radios = within(dialog).getAllByRole('radio') as HTMLInputElement[]
    expect(radios.map((radio) => radio.checked)).toEqual([true, false])
    fireEvent.click(radios[1] as HTMLInputElement)
    expect(within(dialog).getByText(/Rank II barbarians attack Carol's city on F5/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], horde: { column: 5, row: 4, ownerId: 'carol', kind: 'city' } })
  })

  it('says the barbarians place first against a walled city', async () => {
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(hordeCard([{ ...lone, targets: [{ ...city, walled: true as const }] }]), picker)
    fireEvent.click(playButton('Roaming Horde'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    expect(within(dialog).getByText(/you place first against the city walls/)).toBeTruthy()
  })

  it('follows the engine\'s list: a target that has gone disables Confirm', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    const view = (played: PlayableCard) => (
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>
    )
    const { rerender } = render(view(hordeCard([lone])))
    fireEvent.click(playButton('Roaming Horde'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    rerender(view(hordeCard([shared])))
    expect((within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).getByText(/stands on D2 any more/)).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing when the popup is cancelled, closed with Escape, or the map pick is', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(hordeCard([lone]), picker)
    fireEvent.click(playButton('Roaming Horde'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(playButton('Roaming Horde'))
    await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    cleanup()
    const none = mapWith(null)
    renderCard(hordeCard([lone]), none.picker)
    fireEvent.click(playButton('Roaming Horde'))
    await waitFor(() => expect(none.begin).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('disables Play with the engine\'s reason when the card cannot be played, and opens no map', () => {
    const { begin, picker } = mapWith(null)
    const reason = 'No army or city of another player is within 4 squares (no diagonals) of a village token or revealed village icon, so Roaming Horde has nothing to attack.'
    renderCard(hordeCard([], { status: 'unavailable', reason }), picker)
    const button = playButton('Roaming Horde')
    expect(button.disabled).toBe(true)
    expect(button.title).toBe(reason)
    fireEvent.click(button)
    expect(begin).not.toHaveBeenCalled()
  })

  it('disables Play in another phase, with the phase as the reason', () => {
    const reason = 'Played in movement. You are in start of turn.'
    renderCard(hordeCard([lone], { status: 'wrong-phase', reason }), mapWith(null).picker)
    expect(playButton('Roaming Horde').disabled).toBe(true)
    expect(playButton('Roaming Horde').title).toBe(reason)
  })

  it('cannot be played where there is no map to click on', () => {
    renderCard(hordeCard([lone]), null)
    expect(playButton('Roaming Horde').disabled).toBe(true)
  })

  it('disables Confirm when the owner that was chosen leaves the square, and does not fall back to another target', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 5, row: 4, label: 'F5' })
    const view = (played: PlayableCard) => (
      <MapPickerContext.Provider value={picker}>
        <PlayCardControl card={played} gameId="g1" view={viewWith([played])} busy={false} run={run} />
      </MapPickerContext.Provider>
    )
    const { rerender } = render(view(hordeCard([shared])))
    fireEvent.click(playButton('Roaming Horde'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on F5?' })
    fireEvent.click((within(dialog).getAllByRole('radio') as HTMLInputElement[])[1] as HTMLInputElement)
    // Carol's city goes: only Bob's army is left on the square
    rerender(view(hordeCard([{ ...shared, targets: [army] }])))
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(within(dialog).getByText(/The target you chose is no longer on F5/)).toBeTruthy()
    expect(send).not.toHaveBeenCalled()
  })

  it('forgets the United Nations agreement when the popup is cancelled', async () => {
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(hordeCard([lone], { unitedNations: ['bob'] }), picker)
    fireEvent.click(playButton('Roaming Horde'))
    let dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Bob owns the United Nations and has agreed/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(playButton('Roaming Horde'))
    dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    expect((within(dialog).getByRole('checkbox', { name: /Bob owns the United Nations and has agreed/ }) as HTMLInputElement).checked).toBe(false)
    expect((within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('needs the agreement of a United Nations owner it attacks, and sends it as consents', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const { picker } = mapWith({ column: 3, row: 1, label: 'D2' })
    renderCard(hordeCard([lone], { unitedNations: ['bob'] }), picker)
    fireEvent.click(playButton('Roaming Horde'))
    const dialog = await screen.findByRole('dialog', { name: 'Play Roaming Horde on D2?' })
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Bob owns the United Nations and has agreed/ }))
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send.mock.calls[0]?.[4]).toEqual({ itemId: 'c1', targets: [], consents: ['bob'], horde: { column: 3, row: 1, ownerId: 'bob', kind: 'army' } })
  })
})

describe('Sir Isaac Newton in the cards you can play', () => {
  it('is placed in a pyramid row, with no Use button', () => {
    const place = vi.spyOn(api, 'placeGreatPersonInPyramid').mockResolvedValue({} as PlayerView)
    const newton = card({ itemId: 'gp-newton', name: 'Sir Isaac Newton', kind: 'greatPerson', timings: ['RESEARCH'], discards: false })
    render(<PlayableCardList gameId="g1" view={viewWith([newton])} phase="RESEARCH" busy={false} readOnly={false} run={run} />)

    expect(screen.queryByRole('button', { name: /^Use/ })).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Pyramid row for Sir Isaac Newton' }), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Place in tech pyramid' }))
    expect(place).toHaveBeenCalledWith('g1', 'gp-newton', 3)
  })
})
