// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpaquePlayerhand, PublicHandCounts } from '@civ/engine'

import { OpponentHandPanel } from './OpponentHandPanel.js'

beforeEach(() => localStorage.setItem('civ.panel.opponent-hands', 'true'))
afterEach(() => {
  cleanup()
  localStorage.removeItem('civ.panel.opponent-hands')
})

function opponent(playerId: string, username: string, publicHand: PublicHandCounts): OpaquePlayerhand {
  let number = 0
  const handCards = (Object.keys(publicHand) as (keyof PublicHandCounts)[]).flatMap((category) =>
    Array.from({ length: publicHand[category] }, () => {
      number += 1
      return { category, itemNumber: number, ...(category === 'cultureCards' ? { cultureLevel: 2 as const } : {}) }
    }),
  )
  return { playerId, username, publicHand, handCards } as unknown as OpaquePlayerhand
}

describe('OpponentHandPanel', () => {
  it('shows one generic face-down card per item, grouped by player and category', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 2, huts: 1, villages: 0, greatPersons: 1, units: 3 }),
      opponent('two', 'Bob', { cultureCards: 0, huts: 0, villages: 2, greatPersons: 0, units: 1 }),
    ]} />)

    const alice = screen.getByRole('region', { name: "Alice's hand" })
    const bob = screen.getByRole('region', { name: "Bob's hand" })
    expect(within(alice).getAllByRole('listitem')).toHaveLength(7)
    expect(within(alice).getByRole('list', { name: 'Culture cards' }).children).toHaveLength(2)
    expect(within(bob).getAllByRole('listitem')).toHaveLength(3)
    expect(within(bob).getByRole('list', { name: 'Villages' }).children).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /discard|reveal|trade/i })).toBeNull()
    expect(document.querySelector('.opponent-hand img')).toBeNull()
  })

  it('updates from the selected view and never renders private item fields', () => {
    const { rerender } = render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 1, huts: 0, villages: 0, greatPersons: 0, units: 0 }),
    ]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)

    rerender(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 1, villages: 1, greatPersons: 0, units: 0 }),
    ]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('heading', { name: 'Culture cards (1)' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Villages (1)' })).toBeTruthy()
    expect(document.querySelector('.opponent-hand img')).toBeNull()
  })

  it('writes each card\'s item number on it, and the level on a culture card', () => {
    render(<OpponentHandPanel opponents={[opponent('one', 'Alice', { cultureCards: 1, huts: 1, villages: 0, greatPersons: 0, units: 0 })]} />)

    const culture = screen.getByRole('listitem', { name: 'Face-down card, level 2, item number 1' })
    expect(culture.textContent).toBe('Level 2#1')
    expect(screen.getByRole('listitem', { name: 'Face-down card, item number 2' }).textContent).toBe('#2')
  })

  it('shows the level alone when the game sends no item numbers', () => {
    const old = { ...opponent('one', 'Alice', { cultureCards: 1, huts: 0, villages: 0, greatPersons: 0, units: 0 }), handCards: [{ category: 'cultureCards' as const, cultureLevel: 2 as const }] }
    render(<OpponentHandPanel opponents={[old]} />)

    expect(screen.getByRole('listitem', { name: 'Face-down card, level 2' }).textContent).toBe('Level 2')
  })

  it('draws blank cards when the server sends no numbers yet', () => {
    render(<OpponentHandPanel opponents={[{ playerId: 'one', username: 'Alice', publicHand: { cultureCards: 0, huts: 2, villages: 0, greatPersons: 0, units: 0 } } as OpaquePlayerhand]} />)
    expect(screen.getAllByRole('listitem', { name: 'Face-down card' })).toHaveLength(2)
  })

  it('shows the unit types in the Units heading', () => {
    render(<OpponentHandPanel opponents={[
      { ...opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 0, units: 3 }), unitTypes: { infantry: 2, artillery: 0, mounted: 1, aircraft: 0 } },
    ]} />)
    expect(screen.getByRole('heading', { name: 'Units (3): 2 infantry, 1 mounted' })).toBeTruthy()
  })

})
