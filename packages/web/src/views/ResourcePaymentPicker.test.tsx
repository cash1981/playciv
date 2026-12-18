// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AssistedActionKind, PlayerView, ResourcePaymentOption } from '@civ/engine'

import { api } from '../lib/api.js'
import { AssistedActionButton, resetPendingRequestIds } from './AssistedActions.js'
import { paymentIncomplete, paymentKey, resourcePaymentSelection } from './ResourcePaymentPicker.js'
import type { ResourcePayment } from './ResourcePaymentPicker.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetPendingRequestIds()
})

const token = (resource: string, id = resource, kind: 'hut' | 'piece' = 'hut'): ResourcePaymentOption => ({
  choice: { resource, id, kind },
  label: `${resource} (${kind === 'hut' ? 'hand' : 'player area'})`,
})
const gift = (resource: string): ResourcePaymentOption => ({
  choice: { resource, id: 'gift', kind: 'card' },
  label: `A Generous Gift (as ${resource})`,
})
const viewOf = (action: AssistedActionKind, payment: ResourcePayment): PlayerView => ({
  rev: 7,
  you: {
    playerId: 'me',
    availableActions: [{ action, label: action, status: 'ready', reason: 'Ready to use.', payment }],
  },
  opponents: [],
} as unknown as PlayerView)

const run = async (call: () => Promise<unknown>) => { await call() }
const button = (view: PlayerView, action: AssistedActionKind = 'pottery') =>
  <AssistedActionButton action={action} gameId="game" view={view} busy={false} readOnly={false} run={run} />

function choose(index: number, option: ResourcePaymentOption) {
  fireEvent.change(screen.getByLabelText(`Resource ${index}`), { target: { value: paymentKey(option.choice) } })
}

describe('shared resource-payment choices', () => {
  it('offers only projected payments, explicitly plays a Gift instead of a held token, and does not reuse the card', () => {
    const wheat = token('Wheat')
    const silk = token('Silk', 'silk-piece', 'piece')
    const card = gift('Iron')
    const payment = { cost: [null, null], options: [wheat, silk, card, gift('Wheat'), gift('Spy')] }
    const view = viewOf('pottery', payment)
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    render(button(view))
    fireEvent.click(screen.getByRole('button', { name: 'Use pottery' }))

    expect(screen.queryByRole('option', { name: /^Uranium/ })).toBeNull()
    expect(screen.queryByRole('option', { name: /^Iron \(/ })).toBeNull()
    expect(within(screen.getByLabelText('Resource 1')).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['Wheat (hand)', 'Silk (player area)', 'A Generous Gift (as Iron)'])

    choose(1, card)
    expect(screen.getAllByLabelText(/^Resource \d$/).map((select) => (select as HTMLSelectElement).value))
      .toEqual([paymentKey(card.choice), paymentKey(silk.choice)])
    choose(2, wheat)
    expect(screen.getByText('Pay A Generous Gift (as Iron) and Wheat (hand).')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(send.mock.calls[0]?.[4]).toEqual({
      resources: ['Iron', 'Wheat'],
      payments: [card.choice, wheat.choice],
    })
  })

  it('keeps a Spy paid with The Kremlin as a last resort, keyed by both resources, and never reuses either of them', () => {
    const spy = token('Spy', 'spy')
    const pair = (first: string, second: string): ResourcePaymentOption => ({
      choice: { resource: 'Spy', kind: 'kremlin', id: first, second },
      label: `The Kremlin: ${first} and ${second}, instead of a Spy`,
    })
    const ironWheat = pair('iron', 'wheat')
    const ironSilk = pair('iron', 'silk')
    expect(paymentKey(ironWheat.choice)).not.toBe(paymentKey(ironSilk.choice))
    expect(resourcePaymentSelection({ cost: ['Spy'], options: [ironWheat, spy] }).map((option) => option.choice.kind)).toEqual(['hut'])
    expect(resourcePaymentSelection({ cost: ['Spy'], options: [ironWheat] })).toEqual([ironWheat])
    // The two Spy slots cannot share a token, and The Kremlin pays once a turn
    expect(resourcePaymentSelection({ cost: ['Spy', 'Spy'], options: [ironWheat, ironSilk, pair('gold', 'tea')] })).toEqual([])
    expect(resourcePaymentSelection({ cost: ['Spy', 'Spy'], options: [ironWheat, spy] }).map((option) => option.choice.id)).toEqual(['spy', 'iron'])
  })

  it('pays two copies of a resource and one Gift using three distinct sources', () => {
    const payment = { cost: [null, null, null], options: [token('Wheat', 'w1'), token('Wheat', 'w2', 'piece'), gift('Iron'), gift('Silk')] }
    const selected = resourcePaymentSelection(payment)
    expect(selected.map((option) => option.choice.id)).toEqual(['w1', 'w2', 'gift'])
    const switched = resourcePaymentSelection(payment, selected.map((option) => option.choice), { index: 0, key: paymentKey(gift('Iron').choice) })
    expect(switched.map((option) => option.choice.id)).toEqual(['gift', 'w2', 'w1'])
    expect(resourcePaymentSelection({ ...payment, cost: [null, null, null, null] })).toEqual([])
  })

  it('sends a hand village as its own payment kind without counting its icon as another resource', () => {
    const village: ResourcePaymentOption = {
      choice: { kind: 'village', id: 'village-iron', resource: 'Iron' },
      label: 'Iron (village in hand)',
    }
    const wheat = token('Wheat')
    const payment = { cost: [null, null], options: [wheat, village] }
    const view = viewOf('pottery', payment)
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    render(button(view))
    fireEvent.click(screen.getByRole('button', { name: 'Use pottery' }))

    expect(within(screen.getByLabelText('Resource 2')).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['Wheat (hand)', 'Iron (village in hand)'])
    expect(screen.getByText('Pay Wheat (hand) and Iron (village in hand).')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(send.mock.calls[0]?.[4]).toEqual({
      resources: ['Wheat', 'Iron'],
      payments: [wheat.choice, village.choice],
    })
    expect(resourcePaymentSelection({ ...payment, cost: [null, null, null] })).toEqual([])
  })

  it('does not offer a fixed-cost card allocation that leaves another required resource unpaid', () => {
    const payment = { cost: ['Incense', 'Iron', 'Silk', 'Wheat'], options: [token('Incense'), token('Iron'), token('Silk'), gift('Iron'), gift('Wheat')] }
    const view = viewOf('education', payment)
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    render(button(view, 'education'))
    fireEvent.click(screen.getByRole('button', { name: 'Use education' }))
    expect(within(screen.getByLabelText('Resource 2')).queryByRole('option', { name: /Generous Gift/ })).toBeNull()
    expect(within(screen.getByLabelText('Resource 4')).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['A Generous Gift (as Wheat)'])
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(send.mock.calls[0]?.[4]).toEqual({ payments: [
      token('Incense').choice, token('Iron').choice, token('Silk').choice, gift('Wheat').choice,
    ] })
  })

  it('disables a stale explicit payment instead of silently consuming another token or card', () => {
    const wheat = token('Wheat')
    const silk = token('Silk')
    const card = gift('Iron')
    const payment = { cost: [null, null], options: [wheat, silk, card] }
    const before = viewOf('pottery', payment)
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(before)
    const { rerender } = render(button(before))
    fireEvent.click(screen.getByRole('button', { name: 'Use pottery' }))
    choose(1, card)
    rerender(button(viewOf('pottery', { ...payment, options: [wheat, silk] })))

    const pay = screen.getByRole('button', { name: 'OK' }) as HTMLButtonElement
    expect(pay.disabled).toBe(true)
    fireEvent.click(pay)
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('payment is no longer available')
    choose(1, wheat)
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(send.mock.calls[0]?.[4]).toEqual({ resources: ['Wheat', 'Silk'], payments: [wheat.choice, silk.choice] })
  })

  it.each(['currency', 'chivalry', 'metalCasting', 'mathematics', 'ballistics'] as const)(
    '%s uses the shared selector even without a technology-specific target picker',
    (action) => {
      const option = token('Incense')
      const view = viewOf(action, { cost: ['Incense'], options: [option] })
      const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
      const automatic = vi.spyOn(api, 'performAction').mockResolvedValue(view)
      render(button(view, action))
      fireEvent.click(screen.getByRole('button', { name: `Use ${action}` }))
      expect(send).not.toHaveBeenCalled()
      expect(automatic).not.toHaveBeenCalled()
      expect(screen.getByText('Pay Incense (hand).')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'OK' }))
      expect(send.mock.calls[0]?.[4]).toEqual({ payments: [option.choice] })
    },
  )

  it.each(['animalHusbandry', 'construction', 'banking', 'plastics'] as const)(
    '%s sends its city and the explicitly selected culture card together',
    (action) => {
      const card = gift('Wheat')
      const base = viewOf(action, { cost: ['Wheat'], options: [token('Wheat'), card] })
      const view: PlayerView = { ...base, you: { ...base.you!, cities: [{
        pieceId: 'capital', label: 'Capital B2', estimate: 5, outskirts: 5,
        outskirtsDetail: [], modifiers: [], buildingProgram: false, caravan: false,
        boost: 0, withBuildingProgram: null, override: null, effective: 5, notes: [],
        trade: { outskirts: 0, detail: [], notes: [] },
      }] } }
      const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
      render(button(view, action))
      fireEvent.click(screen.getByRole('button', { name: `Use ${action}` }))
      choose(1, card)
      expect(screen.getByText('Boost Capital B2')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'OK' }))
      expect(send.mock.calls[0]?.[4]).toEqual({ cityPieceId: 'capital', payments: [card.choice] })
    },
  )

  it('uses the Curie substitute at most once without counting a physical token twice', () => {
    const wheat = token('Wheat')
    const uranium = { ...wheat, choice: { ...wheat.choice, resource: 'Uranium' }, usesCurie: true }
    const second = { ...uranium, choice: { ...uranium.choice, id: 'second-wheat' } }
    expect(resourcePaymentSelection({ cost: ['Uranium', 'Uranium'], options: [uranium, second] })).toEqual([])
    expect(resourcePaymentSelection({ cost: [null, null], options: [wheat, uranium] })).toEqual([])
  })
})

describe('A Gift from Afar as a resource', () => {
  const bob = { playerId: 'p2', username: 'Bob' }
  const cy = { playerId: 'p3', username: 'Cy' }
  const fromAfar = (resource: string, recipients = [bob, cy]): ResourcePaymentOption => ({
    choice: { resource, id: 'afar', kind: 'card' },
    label: `A Gift from Afar (as ${resource})`,
    giftRecipients: recipients,
  })
  const recipientSelect = (): HTMLSelectElement => screen.getByLabelText('Who gets the coin token of A Gift from Afar') as HTMLSelectElement

  it('never selects a Gift by default while another payment exists, and shows no recipient select for it', () => {
    const wheat = token('Wheat')
    const payment = { cost: ['Wheat'], options: [fromAfar('Wheat'), wheat] }
    expect(resourcePaymentSelection(payment).map((option) => option.choice.id)).toEqual(['Wheat'])
    const view = viewOf('pottery', payment)
    render(button(view))
    fireEvent.click(screen.getByRole('button', { name: 'Use pottery' }))
    expect(screen.queryByLabelText(/Who gets the coin token/)).toBeNull()
  })

  it('prefers a Generous Gift to a Gift from Afar that comes first in the list, and takes Afar only when nothing else can pay', () => {
    const afar = fromAfar('Wheat', [bob])
    const generous = gift('Wheat')
    expect(resourcePaymentSelection({ cost: ['Wheat'], options: [afar, generous] }).map((option) => option.choice.id)).toEqual(['gift'])
    // Two to pay: the Generous Gift and a token cover it, Afar is left out
    const wheat = token('Wheat')
    expect(resourcePaymentSelection({ cost: ['Wheat', 'Wheat'], options: [afar, generous, wheat] }).map((option) => option.choice.id).sort())
      .toEqual(['Wheat', 'gift'])
    // Nothing else pays: Afar is taken, with the only other player preselected as before
    expect(resourcePaymentSelection({ cost: ['Wheat'], options: [afar] }).map((option) => option.choice.id)).toEqual(['afar'])
    // A choice the player made earlier stays
    expect(resourcePaymentSelection({ cost: ['Wheat'], options: [afar, generous] }, [afar.choice]).map((option) => option.choice.id)).toEqual(['afar'])
  })

  it('asks who gets the coin, with a placeholder, and keeps OK disabled until a recipient is chosen', () => {
    const afar = fromAfar('Wheat')
    const view = viewOf('pottery', { cost: ['Wheat'], options: [afar] })
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    render(button(view))
    fireEvent.click(screen.getByRole('button', { name: 'Use pottery' }))

    expect(recipientSelect().value).toBe('')
    expect(within(recipientSelect()).getAllByRole('option').map((option) => option.textContent)).toEqual(['Choose who gets the coin', 'Bob', 'Cy'])
    const ok = screen.getByRole('button', { name: 'OK' }) as HTMLButtonElement
    expect(ok.disabled).toBe(true)
    fireEvent.click(ok)
    expect(send).not.toHaveBeenCalled()

    fireEvent.change(recipientSelect(), { target: { value: 'p3' } })
    expect(recipientSelect().value).toBe('p3')
    expect(ok.disabled).toBe(false)
    fireEvent.click(ok)
    expect(send.mock.calls[0]?.[4]).toEqual({ resources: ['Wheat'], payments: [{ ...afar.choice, giftTo: 'p3' }] })
  })

  it('preselects the only other player, and carries the recipient when the resource select is changed', () => {
    const wheat = token('Wheat')
    const afar = fromAfar('Wheat', [bob])
    const view = viewOf('pottery', { cost: ['Wheat', 'Wheat'], options: [wheat, afar, token('Wheat', 'piece-2', 'piece')] })
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue(view)
    render(button(view))
    fireEvent.click(screen.getByRole('button', { name: 'Use pottery' }))
    choose(2, afar)
    expect(recipientSelect().value).toBe('p2')
    choose(1, token('Wheat', 'piece-2', 'piece'))
    expect(recipientSelect().value).toBe('p2')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(send.mock.calls[0]?.[4]).toEqual({ resources: ['Wheat', 'Wheat'], payments: [token('Wheat', 'piece-2', 'piece').choice, { ...afar.choice, giftTo: 'p2' }] })
  })

  it('keeps the chosen recipient when the Gift moves to another slot, and drops one that is no longer a recipient', () => {
    const wheat = token('Wheat')
    const payment = { cost: [null, null], options: [wheat, fromAfar('Iron')] }
    const afar = fromAfar('Iron')
    const chosen = [{ ...afar.choice, giftTo: 'p3' }, wheat.choice]
    const moved = resourcePaymentSelection(payment, chosen, { index: 1, key: paymentKey(afar.choice) })
    expect(moved.map((option) => option.choice)).toEqual([wheat.choice, { ...afar.choice, giftTo: 'p3' }])
    const gone = resourcePaymentSelection({ cost: [null], options: [fromAfar('Iron', [bob])] }, [{ ...afar.choice, giftTo: 'p3' }])
    expect(gone[0]?.choice.giftTo).toBe('p2')
    const stale = resourcePaymentSelection({ cost: [null], options: [fromAfar('Iron', [bob, cy])] }, [{ ...afar.choice, giftTo: 'p9' }])
    expect(stale[0]?.choice.giftTo).toBeUndefined()
    expect(paymentKey({ ...afar.choice, giftTo: 'p3' })).toBe(paymentKey(afar.choice))
  })

  it('paymentIncomplete is true only for a selected Gift without a recipient', () => {
    const wheat = token('Wheat')
    expect(paymentIncomplete([wheat])).toBe(false)
    expect(paymentIncomplete([fromAfar('Wheat')])).toBe(true)
    expect(paymentIncomplete([{ ...fromAfar('Wheat'), choice: { ...fromAfar('Wheat').choice, giftTo: '' } }])).toBe(true)
    expect(paymentIncomplete([{ ...fromAfar('Wheat'), choice: { ...fromAfar('Wheat').choice, giftTo: 'p2' } }])).toBe(false)
    expect(paymentIncomplete([])).toBe(false)
  })
})
