// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { MilitaryVictoryBanner } from './GameView.js'
import { LootPanel, lootHeading, lootNotice } from './LootPanel.js'
import type { Run } from './GameView.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Claim = NonNullable<PlayerView['you']>['lootClaims'][number]

const claim = (over: Partial<Claim> = {}): Claim => ({
  id: 'claim-1',
  winnerId: 'me',
  loserId: 'them',
  winner: 'Alice',
  loser: 'Bob',
  total: 2,
  remaining: 2,
  source: 'battle',
  square: 'D5',
  mongolBonus: false,
  open: true,
  options: [
    { kind: 'trade', cost: 1, max: 3 },
    { kind: 'culture', cost: 1, max: 2 },
    { kind: 'resource', cost: 1, items: ['hut'] },
    { kind: 'coinDiscard', cost: 1, sources: ['pottery', 'sheet'] },
    { kind: 'tech', cost: 2, names: ['Pottery', 'Writing'] },
    { kind: 'cultureCard', cost: 2, levels: ['cultureI', 'cultureIII'] },
    { kind: 'coinSteal', cost: 2, sources: ['sheet'] },
  ],
  taken: [],
  ...over,
})

const viewWith = (mine: readonly Claim[], publicClaims: readonly Partial<Claim>[] = mine, as: 'winner' | 'loser' | 'spectator' = 'winner'): PlayerView =>
  ({
    rev: 4,
    you:
      as === 'spectator'
        ? null
        : { playerId: as === 'winner' ? 'me' : 'them', username: as === 'winner' ? 'Alice' : 'Bob', lootClaims: as === 'winner' ? mine : [] },
    opponents: [{ playerId: as === 'winner' ? 'them' : 'me', username: as === 'winner' ? 'Bob' : 'Alice' }],
    lootClaims: publicClaims.map(({ id, winnerId, loserId, winner, loser, total, remaining, source, square, mongolBonus }) => ({
      id, winnerId, loserId, winner, loser, total, remaining, source, square, mongolBonus,
    })),
  }) as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}

const renderPanel = (view: PlayerView, props: { busy?: boolean; readOnly?: boolean } = {}) =>
  render(<LootPanel gameId="game-1" view={view} busy={props.busy ?? false} readOnly={props.readOnly ?? false} run={run} />)

describe('the loot panel of the winner', () => {
  it('names the loser and how much is left, with the Mongol bonus', () => {
    renderPanel(viewWith([claim({ mongolBonus: true, total: 3, remaining: 2 })]))
    expect(screen.getByText('Loot from Bob: 2 left of 3 (+1 Mongols)')).toBeTruthy()
    expect(lootHeading(claim())).toBe('Loot from Bob: 2 left of 2')
  })

  it('offers exactly the open effects, grouped by what they cost', () => {
    renderPanel(viewWith([claim({ options: [{ kind: 'trade', cost: 1, max: 3 }, { kind: 'tech', cost: 2, names: ['Pottery'] }] })]))
    const one = within(screen.getByRole('group', { name: '1 loot' }))
    const two = within(screen.getByRole('group', { name: '2 loot' }))
    expect(one.getByRole('button', { name: 'Take 3 trade' })).toBeTruthy()
    expect(two.getByRole('button', { name: 'Learn a free tech' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /culture/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /hut|village/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /coin/i })).toBeNull()
  })

  it('has no 1-loot group when the claim offers nothing at that cost', () => {
    renderPanel(viewWith([claim({ options: [{ kind: 'tech', cost: 2, names: ['Pottery'] }] })]))
    expect(screen.queryByRole('group', { name: '1 loot' })).toBeNull()
  })

  it('disables the 2-loot effects when 1 is left', () => {
    renderPanel(viewWith([claim({ remaining: 1 })]))
    expect((screen.getByRole('button', { name: 'Learn a free tech' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Steal a culture card' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Steal a coin' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Take 3 trade' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('starts every amount at the most that may be taken, and says what the loser holds', () => {
    const take = vi.spyOn(api, 'takeLoot').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([claim()]))
    expect((screen.getByLabelText('Amount of trade to take') as HTMLInputElement).value).toBe('3')
    expect((screen.getByLabelText('Amount of culture to take') as HTMLInputElement).value).toBe('2')
    expect(screen.getByText('Bob holds 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Take 3 trade' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'trade', amount: 3 })
  })

  it('follows the most that may be taken until the winner types another amount', () => {
    const view = (max: number) => viewWith([claim({ options: [{ kind: 'trade', cost: 1, max }] })])
    const { rerender } = renderPanel(view(3))
    rerender(<LootPanel gameId="game-1" view={view(2)} busy={false} readOnly={false} run={run} />)
    expect(screen.getByRole('button', { name: 'Take 2 trade' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Amount of trade to take'), { target: { value: '1' } })
    rerender(<LootPanel gameId="game-1" view={view(3)} busy={false} readOnly={false} run={run} />)
    expect(screen.getByRole('button', { name: 'Take 1 trade' })).toBeTruthy()
  })

  it('shows only the public line of another player\'s loot with noticesOnly', () => {
    const view = viewWith([claim()], [claim({ winnerId: 'them', winner: 'Bob', loserId: 'me', loser: 'Alice' })])
    render(<LootPanel gameId="game-1" view={view} busy={false} run={run} noticesOnly />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByLabelText(/Amount of/)).toBeNull()
  })

  it('offers the open resource pieces in the loser\'s area, one button for each kind, and takes the one picked', () => {
    const take = vi.spyOn(api, 'takeLoot').mockResolvedValue({} as PlayerView)
    const pieces = [{ id: 'p1', label: 'Wheat' }, { id: 'p2', label: 'Wheat' }, { id: 'p3', label: 'Incense' }]
    renderPanel(viewWith([claim({ options: [{ kind: 'resourcePiece', cost: 1, pieces }] })]))
    expect(screen.getAllByRole('button', { name: 'Take Wheat' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Take Incense' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'resourcePiece', pieceId: 'p3' })
  })

  it('lets the winner clear the amount and type another without it snapping back', () => {
    renderPanel(viewWith([claim()]))
    const amount = screen.getByLabelText('Amount of trade to take') as HTMLInputElement
    fireEvent.change(amount, { target: { value: '' } })
    expect(amount.value).toBe('')
    fireEvent.change(amount, { target: { value: '2' } })
    expect(amount.value).toBe('2')
    expect(screen.getByRole('button', { name: 'Take 2 trade' })).toBeTruthy()
  })

  it('starts the trade amount at what the winner has room for under the ceiling', () => {
    const view = viewWith([claim()]) as unknown as { you: Record<string, unknown> }
    view.you['tradeEstimate'] = { ceiling: 27 }
    view.you['stats'] = { trade: 26 }
    renderPanel(view as unknown as PlayerView)
    expect((screen.getByLabelText('Amount of trade to take') as HTMLInputElement).value).toBe('1')
    expect(screen.getByRole('button', { name: 'Take 1 trade' })).toBeTruthy()
  })

  it('takes trade with the amount from the stepper, never over what is open', () => {
    const take = vi.spyOn(api, 'takeLoot').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([claim()]))
    const amount = screen.getByLabelText('Amount of trade to take')
    fireEvent.change(amount, { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Take 2 trade' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'trade', amount: 2 })
    fireEvent.change(amount, { target: { value: '9' } })
    fireEvent.click(screen.getByRole('button', { name: 'Take 3 trade' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'trade', amount: 3 })
  })

  it('sends the choice of each kind of effect', () => {
    const take = vi.spyOn(api, 'takeLoot').mockResolvedValue({} as PlayerView)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPanel(viewWith([claim()]))

    fireEvent.click(screen.getByRole('button', { name: 'Take 2 culture' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'culture', amount: 2 })

    fireEvent.click(screen.getByRole('button', { name: 'Take a hut' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'resource', item: 'hut' })

    fireEvent.click(screen.getByRole('button', { name: 'Make Bob discard a coin' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'coinDiscard', source: 'pottery' })
    fireEvent.change(screen.getByLabelText('Coin to discard'), { target: { value: 'sheet' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make Bob discard a coin' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'coinDiscard', source: 'sheet' })

    expect(screen.queryByLabelText('Tech to learn')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Learn a free tech' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'tech' })

    fireEvent.change(screen.getByLabelText('Culture card level'), { target: { value: 'cultureIII' } })
    fireEvent.click(screen.getByRole('button', { name: 'Steal a culture card' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'cultureCard', level: 'cultureIII' })

    fireEvent.click(screen.getByRole('button', { name: 'Steal a coin' }))
    expect(take).toHaveBeenLastCalledWith('game-1', 'claim-1', { kind: 'coinSteal', source: 'sheet' })
  })

  it('asks before a hidden item is taken, and takes nothing when the winner declines', () => {
    const take = vi.spyOn(api, 'takeLoot').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPanel(viewWith([claim()]))
    fireEvent.click(screen.getByRole('button', { name: 'Take a hut' }))
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/A hut is taken at random from Bob\. You see it at once and it cannot be taken back\. Take it\?/))
    fireEvent.click(screen.getByRole('button', { name: 'Steal a culture card' }))
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/A culture card is taken at random from Bob.*cannot be taken back/))
    expect(take).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Take a hut' }))
    expect(take).toHaveBeenCalledWith('game-1', 'claim-1', { kind: 'resource', item: 'hut' })
  })

  it('asks nothing for the other effects', () => {
    const take = vi.spyOn(api, 'takeLoot').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPanel(viewWith([claim()]))
    fireEvent.click(screen.getByRole('button', { name: 'Take 3 trade' }))
    fireEvent.click(screen.getByRole('button', { name: 'Steal a coin' }))
    expect(confirm).not.toHaveBeenCalled()
    expect(take).toHaveBeenCalledTimes(2)
  })

  it('disables Undo last, with a reason, while the last taking is a hidden item', () => {
    const undo = vi.spyOn(api, 'undoLoot').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([claim({ remaining: 1, taken: [{ effect: 'trade', cost: 1, final: false }, { effect: 'resource', cost: 1, final: true }] })]))
    const button = screen.getByRole('button', { name: 'Undo last' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.title).toMatch(/hidden item the winner has seen/)
    fireEvent.click(button)
    expect(undo).not.toHaveBeenCalled()
    cleanup()
    // A hidden item taken first does not stop the undo of a trade after it
    renderPanel(viewWith([claim({ remaining: 1, taken: [{ effect: 'resource', cost: 1, final: true }, { effect: 'trade', cost: 1, final: false }] })]))
    expect((screen.getByRole('button', { name: 'Undo last' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('lists what was taken, with Undo last', () => {
    const undo = vi.spyOn(api, 'undoLoot').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([claim({ remaining: 1, taken: [{ effect: 'trade', cost: 1, final: false }] })]))
    expect(screen.getByText('Taken: Trade')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo last' }))
    expect(undo).toHaveBeenCalledWith('game-1', 'claim-1')
  })

  it('has no Undo last before anything is taken, and Done gives the rest up', () => {
    const dismiss = vi.spyOn(api, 'dismissLoot').mockResolvedValue({} as PlayerView)
    renderPanel(viewWith([claim()]))
    expect(screen.queryByRole('button', { name: 'Undo last' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(dismiss).toHaveBeenCalledWith('game-1', 'claim-1')
  })

  it('keeps used-up loot with its Undo last until Movement is over, and drops it from Research on', () => {
    const used = viewWith([claim({ remaining: 0, open: false, options: [], taken: [{ effect: 'culture', cost: 1, final: false }] })])
    const inPhase = (phase: string | null): PlayerView =>
      ({ ...used, activeTurn: { waitingFor: phase === null ? [] : [{ username: 'Alice', phase }] } }) as unknown as PlayerView
    for (const phase of ['SOT', 'CM', 'MOVEMENT']) {
      renderPanel(inPhase(phase))
      expect(screen.getByRole('button', { name: 'Undo last' })).toBeTruthy()
      cleanup()
    }
    for (const phase of ['RESEARCH', null]) {
      renderPanel(inPhase(phase))
      expect(screen.queryByRole('region', { name: 'Loot' })).toBeNull()
      cleanup()
    }
  })

  it('keeps the Undo of loot taken after the viewer had finished Movement', () => {
    const late = viewWith([claim({ remaining: 0, open: false, options: [], taken: [{ effect: 'culture', cost: 1, final: false, afterMovement: true }] })])
    renderPanel({ ...late, activeTurn: { waitingFor: [{ username: 'Alice', phase: 'RESEARCH' }] } } as unknown as PlayerView)
    expect(screen.getByRole('button', { name: 'Undo last' })).toBeTruthy()
  })

  it('disables every button while busy or read-only', () => {
    renderPanel(viewWith([claim({ taken: [{ effect: 'trade', cost: 1, final: false }] })]), { busy: true })
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    renderPanel(viewWith([claim()]), { readOnly: true })
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('the loot line of everyone else', () => {
  it('tells the loser only who has how much, with no controls', () => {
    const { container } = renderPanel(viewWith([claim({ remaining: 1 })], [claim({ remaining: 1 })], 'loser'))
    expect(screen.getByText('Alice has 2 loot from Bob (1 left)')).toBeTruthy()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(container.textContent).not.toMatch(/Take|Undo|Done/)
  })

  it('shows a spectator the same line', () => {
    renderPanel(viewWith([claim()], [claim()], 'spectator'))
    expect(screen.getByText(lootNotice({ winner: 'Alice', loser: 'Bob', total: 2, remaining: 2 }))).toBeTruthy()
  })

  it('does not repeat the winner\'s own claim as a line, nor show a claim with nothing left', () => {
    renderPanel(viewWith([claim()], [claim()]))
    expect(screen.queryByText(/has 2 loot/)).toBeNull()
    cleanup()
    renderPanel(viewWith([], [claim({ remaining: 0 })], 'loser'))
    expect(screen.queryByText(/has 2 loot/)).toBeNull()
  })
})

describe('with no loot', () => {
  it('renders nothing', () => {
    const { container } = renderPanel(viewWith([], []))
    expect(container.firstChild).toBeNull()
  })

  it('renders nothing for a view that does not carry loot at all', () => {
    const { container } = renderPanel({ rev: 1, you: null, opponents: [] } as unknown as PlayerView)
    expect(container.firstChild).toBeNull()
  })
})

describe('the military victory banner', () => {
  const lastBattle = (militaryVictory?: string) => ({ endedBy: 'me', summary: [], winner: 'attacker', arena: [], savedDeparted: [], ...(militaryVictory === undefined ? {} : { militaryVictory }) })
  const viewOf = (battle: unknown, active = true): PlayerView =>
    ({ active, you: { playerId: 'me', username: 'Alice' }, opponents: [{ playerId: 'them', username: 'Bob' }], lastBattle: battle }) as unknown as PlayerView

  it('names the winner by username and says nobody asks for loot', () => {
    render(<MilitaryVictoryBanner view={viewOf(lastBattle('them'))} />)
    expect(
      screen.getByText('Bob won by a military victory: the capital was taken. There is no loot; end the game from the game menu.'),
    ).toBeTruthy()
  })

  it('asks nobody to end a game that is over', () => {
    render(<MilitaryVictoryBanner view={viewOf(lastBattle('them'), false)} />)
    expect(screen.getByText('Bob won by a military victory: the capital was taken. There is no loot.')).toBeTruthy()
  })

  it('uses the viewer\'s own name for the viewer', () => {
    render(<MilitaryVictoryBanner view={viewOf(lastBattle('me'))} />)
    expect(screen.getByText(/^Alice won by a military victory/)).toBeTruthy()
  })

  it('shows nothing for an ordinary battle or none', () => {
    const { container } = render(<MilitaryVictoryBanner view={viewOf(lastBattle())} />)
    expect(container.firstChild).toBeNull()
    cleanup()
    const none = render(<MilitaryVictoryBanner view={viewOf(null)} />)
    expect(none.container.firstChild).toBeNull()
  })
})
